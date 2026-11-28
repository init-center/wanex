import type {
  JsonValue,
  ListTeamDiscussionRoundsRequest,
  TeamDiscussionRoundRecord,
  TeamDiscussionRoundResult
} from "@wanex/protocol"
import { expectNumber, rpcRecord, withOptionalFields } from "./codec-helpers.js"
import {
  expectTeamConversationMode,
  expectTeamDiscussionRoundOutcome,
  expectTeamDiscussionRoundState
} from "./codec-team-enums.js"
import type { ListTeamDiscussionRoundsWire } from "./generated/storage-rpc.js"

export function toRpcListTeamDiscussionRoundsRequest(
  request: ListTeamDiscussionRoundsRequest
): ListTeamDiscussionRoundsWire {
  return {
    conversation_id: request.conversationId,
    state: request.state ?? null,
    after_created_at: request.afterCreatedAt ?? null,
    after_round_id: request.afterRoundId ?? null,
    limit: request.limit ?? null
  }
}

export function fromRpcTeamDiscussionRoundRecord(value: JsonValue): TeamDiscussionRoundRecord {
  const r = rpcRecord(value, "team_discussion_round", "team discussion round")
  const state = expectTeamDiscussionRoundState(r.raw.state)
  const expectedDeliveryCount = expectNonNegativeInteger(
    r.raw.expected_delivery_count,
    "team_discussion_round.expected_delivery_count"
  )
  const result = r.optField("result", fromRpcTeamDiscussionRoundResult)
  const outcome = r.optField("outcome", expectTeamDiscussionRoundOutcome)
  const closedAt = r.optNum("closed_at")
  if (
    (state === "open" && (result !== undefined || outcome !== undefined || closedAt !== undefined)) ||
    (state === "closed" && (result === undefined || outcome === undefined || closedAt === undefined))
  ) {
    throw new Error("team discussion round terminal fields do not match state")
  }
  if (result !== undefined && result.expected !== expectedDeliveryCount) {
    throw new Error("team discussion round result does not match expected delivery count")
  }
  return withOptionalFields(
    {
      id: r.str("id"),
      conversationId: r.str("conversation_id"),
      sourceMessageId: r.str("source_message_id"),
      routingDecisionId: r.str("routing_decision_id"),
      mode: expectTeamConversationMode(r.raw.mode),
      state,
      expectedDeliveryCount,
      idempotencyKey: r.str("idempotency_key"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    { outcome, result, closedAt }
  )
}

function fromRpcTeamDiscussionRoundResult(value: JsonValue): TeamDiscussionRoundResult {
  const r = rpcRecord(value, "team_discussion_round.result", "team discussion round result")
  const count = (key: string) => expectNonNegativeInteger(r.raw[key], `team_discussion_round.result.${key}`)
  const result = {
    expected: count("expected"),
    responded: count("responded"),
    passed: count("passed"),
    failed: count("failed"),
    cancelled: count("cancelled")
  }
  if (result.responded + result.passed + result.failed + result.cancelled !== result.expected) {
    throw new Error("team discussion round result counts do not sum to expected")
  }
  return result
}

function expectNonNegativeInteger(value: unknown, label: string): number {
  const parsed = expectNumber(value, label)
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`${label} must be a non-negative safe integer`)
  }
  return parsed
}
