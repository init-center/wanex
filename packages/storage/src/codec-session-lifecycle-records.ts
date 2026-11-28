import type {
  ForkSessionReceipt,
  JsonValue,
  SessionForkChildSummary,
  SessionForkProvenance,
  SessionRecord,
  SessionSearchHit,
  UsageDayBreakdown,
  UsageModelBreakdown,
  UsageSummaryReadModel
} from "@wanex/protocol"

import {
  expectSessionKind,
  expectSessionStatus,
  isRecord,
  rpcRecord,
  withOptionalFields
} from "./codec-helpers.js"

const MATCHED_IN = ["title", "message", "both"] as const
const MESSAGE_ROLES = ["user", "assistant"] as const
const SOURCE_KINDS = ["desktop", "channel"] as const

export function fromRpcSessionRecord(value: JsonValue): SessionRecord {
  const r = rpcRecord(value, "session", "session record")
  return withOptionalFields(
    {
      id: r.str("id"),
      kind: expectSessionKind(r.raw.kind),
      status: expectSessionStatus(r.raw.status),
      revision: r.num("revision"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      title: r.optStr("title"),
      scope: r.optField("scope", (scope) => {
        const s = rpcRecord(scope, "session.scope")
        return { kind: s.str("kind"), id: s.str("id") }
      }),
      archivedAt: r.optNum("archived_at"),
      forkedFromSessionId: r.optStr("forked_from_session_id")
    }
  )
}

export function fromRpcSessionForkProvenance(value: JsonValue): SessionForkProvenance {
  const r = rpcRecord(value, "fork", "session fork provenance")
  const sourceStatus = r.optStr("source_session_status")
  const siblings: readonly SessionForkChildSummary[] | undefined =
    Array.isArray(r.raw.siblings) && r.raw.siblings.length > 0
      ? r.raw.siblings.map((item) => {
          const s = rpcRecord(item, "fork.sibling", "fork sibling")
          return withOptionalFields(
            {
              sessionId: s.str("session_id"),
              status: expectSessionStatus(s.raw.status),
              sourceMessageId: s.str("source_message_id"),
              sourceSequence: s.num("source_sequence"),
              createdAt: s.num("created_at")
            },
            { title: s.optStr("title") }
          )
        })
      : undefined
  return withOptionalFields(
    {
      sourceSessionId: r.str("source_session_id"),
      sourceDeleted: r.bool("source_deleted"),
      sourceMessageId: r.str("source_message_id"),
      sourceSequence: r.num("source_sequence"),
      forkedMessageCount: r.num("forked_message_count"),
      forkedAt: r.num("forked_at")
    },
    {
      sourceSessionTitle: r.optStr("source_session_title"),
      sourceSessionStatus: sourceStatus === undefined ? undefined : expectSessionStatus(sourceStatus),
      siblings
    }
  )
}

export function fromRpcForkSessionReceipt(value: JsonValue): ForkSessionReceipt {
  const r = rpcRecord(value, "fork", "fork session receipt")
  return {
    session: fromRpcSessionRecord(r.raw.session ?? null),
    fork: fromRpcSessionForkProvenance(r.raw.fork ?? null),
    copiedMessageCount: r.num("copied_message_count"),
    repeated: r.bool("repeated")
  }
}

export function fromRpcSessionSearchHit(value: JsonValue): SessionSearchHit {
  const r = rpcRecord(value, "session_search_hit", "session search hit")
  return withOptionalFields(
    {
      sessionId: r.str("session_id"),
      title: r.str("title"),
      status: expectSessionStatus(r.raw.status),
      revision: r.num("revision"),
      updatedAt: r.num("updated_at"),
      matchedIn: r.oneOf("matched_in", "session search hit matched_in", MATCHED_IN)
    },
    {
      snippet: r.optStr("snippet"),
      messageId: r.optStr("message_id"),
      messageRole: r.optOneOf("message_role", "session search hit message_role", MESSAGE_ROLES),
      messageSequence: r.optNum("message_sequence"),
      messageCreatedAt: r.optNum("message_created_at"),
      assistantId: r.optStr("assistant_id"),
      sourceKind: r.optOneOf("source_kind", "session search hit source_kind", SOURCE_KINDS),
      channelId: r.optStr("channel_id"),
      matchCount: r.optNum("match_count")
    }
  )
}

export function fromRpcUsageSummary(value: JsonValue): UsageSummaryReadModel {
  if (
    !isRecord(value) ||
    !isRecord(value.totals) ||
    !Array.isArray(value.by_model) ||
    !Array.isArray(value.by_day)
  ) {
    throw new Error("usage summary must be an object")
  }
  const r = rpcRecord(value, "usage")
  const t = rpcRecord(value.totals, "usage.totals")
  const byModel: UsageModelBreakdown[] = value.by_model.map((row) => {
    const m = rpcRecord(row, "usage.by_model", "usage.by_model item")
    return {
      providerId: m.str("provider_id"),
      modelId: m.str("model_id"),
      requests: m.num("requests"),
      inputTokens: m.num("input_tokens"),
      outputTokens: m.num("output_tokens"),
      totalTokens: m.num("total_tokens"),
      cacheReadTokens: m.num("cache_read_tokens"),
      cacheWriteTokens: m.num("cache_write_tokens"),
      reasoningTokens: m.num("reasoning_tokens")
    }
  })
  const byDay: UsageDayBreakdown[] = value.by_day.map((row) => {
    const d = rpcRecord(row, "usage.by_day", "usage.by_day item")
    return {
      day: d.str("day"),
      requests: d.num("requests"),
      inputTokens: d.num("input_tokens"),
      outputTokens: d.num("output_tokens"),
      totalTokens: d.num("total_tokens")
    }
  })
  return withOptionalFields(
    {
      totals: {
        requests: t.num("requests"),
        sessions: t.num("sessions"),
        inputTokens: t.num("input_tokens"),
        outputTokens: t.num("output_tokens"),
        totalTokens: t.num("total_tokens"),
        cacheReadTokens: t.num("cache_read_tokens"),
        cacheWriteTokens: t.num("cache_write_tokens"),
        reasoningTokens: t.num("reasoning_tokens")
      },
      byModel,
      byDay
    },
    { sinceMs: r.optNum("since_ms"), untilMs: r.optNum("until_ms") }
  )
}
