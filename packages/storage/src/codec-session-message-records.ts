import type { JsonValue, SessionMessageRecord } from "@wanex/protocol"
import { expectOutputPhase } from "./codec-message.js"
import {
  expectMessageRole,
  expectMessageStatus,
  expectProviderState,
  messagePartsFromJson,
  rpcRecord,
  withOptionalFields
} from "./codec-helpers.js"

export function fromRpcSessionMessageRecord(value: JsonValue): SessionMessageRecord {
  const r = rpcRecord(value, "message", "session message")
  const role = expectMessageRole(r.raw.role)
  if (r.raw.output_phase != null && role !== "assistant") {
    throw new Error("output phase requires an assistant message")
  }
  return withOptionalFields(
    {
      id: r.str("id"),
      sessionId: r.str("session_id"),
      sequence: r.num("sequence"),
      turnId: r.str("turn_id"),
      role,
      status: expectMessageStatus(r.raw.status),
      content: messagePartsFromJson(r.raw.content),
      executionBindingDigest: r.str("execution_binding_digest"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      outputPhase: r.optField("output_phase", expectOutputPhase),
      attemptId: r.optStr("attempt_id"),
      inputId: r.optStr("input_id"),
      providerState: r.optArr("provider_state", expectProviderState)
    }
  )
}
