import type { SessionTurnRecord, JsonValue } from "@wanex/protocol"

export type ConversationTermination = "output_limit" | "content_filter" | "empty_response" | "incomplete_response" | "invalid_tool_call" | "provider_connection_lost"

/** Historical terminal evidence is projected, never rewritten or automatically replayed. */
export function conversationTermination(turn: SessionTurnRecord): ConversationTermination | undefined {
  const error = turn.error
  if (turn.state === "failed" && isRecord(error) && error.code === "provider_response_abandoned") return "incomplete_response"
  if (turn.state === "failed" && isRecord(error) &&
      ["output_limit", "content_filter", "empty_response", "incomplete_response", "invalid_tool_call", "provider_connection_lost"].includes(String(error.code))) return error.code as ConversationTermination
  const result = turn.result
  if (turn.state === "succeeded" && isRecord(result)) {
    if (result.finishReason === "length") return "output_limit"
    if (result.finishReason === "content_filter") return "content_filter"
    if (result.finishReason === "other") return "incomplete_response"
  }
  return undefined
}

export function conversationTurnState(turn: SessionTurnRecord): SessionTurnRecord["state"] {
  return conversationTermination(turn) === undefined ? turn.state : "failed"
}

function isRecord(value: JsonValue | undefined): value is Readonly<Record<string, JsonValue>> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
