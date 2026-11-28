import type {
  JsonValue,
  ReadTeamConversationPageRequest,
  TeamConversationPage
} from "@wanex/protocol"
import { rpcRecord, withOptionalFields } from "./codec-helpers.js"
import {
  fromRpcTeamConversationRecord,
  fromRpcTeamDeliveryRecord,
  fromRpcTeamMessageRecord,
  fromRpcTeamParticipantRecord,
  fromRpcTeamRoutingDecisionRecord
} from "./codec-team.js"
import { fromRpcTeamDiscussionRoundRecord } from "./codec-team-round.js"
import type { ReadTeamConversationPageWire } from "./generated/storage-rpc.js"

export function toRpcReadTeamConversationPageRequest(
  request: ReadTeamConversationPageRequest
): ReadTeamConversationPageWire {
  return {
    conversation_id: request.conversationId,
    before_created_at: request.beforeCreatedAt ?? null,
    before_message_id: request.beforeMessageId ?? null,
    limit: request.limit ?? null
  }
}

export function fromRpcTeamConversationPage(value: JsonValue): TeamConversationPage {
  const r = rpcRecord(value, "team_conversation_page", "team conversation page")
  return withOptionalFields(
    {
      conversation: fromRpcTeamConversationRecord(r.raw.conversation ?? null),
      participants: r.arr("participants", fromRpcTeamParticipantRecord),
      messages: r.arr("messages", fromRpcTeamMessageRecord),
      routingDecisions: r.arr("routing_decisions", fromRpcTeamRoutingDecisionRecord),
      rounds: r.arr("rounds", fromRpcTeamDiscussionRoundRecord),
      deliveries: r.arr("deliveries", fromRpcTeamDeliveryRecord),
      observedAt: r.num("observed_at")
    },
    {
      nextCursor: r.optField("next_cursor", (cursor) => {
        const c = rpcRecord(cursor, "team_conversation_page.cursor", "team conversation page cursor")
        return { createdAt: c.num("created_at"), messageId: c.str("message_id") }
      })
    }
  )
}
