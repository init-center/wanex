import type {
  AdmissionReceipt,
  JsonValue,
  SessionInputRecord,
  SubmitSessionTurnReceipt
} from "@wanex/protocol"

import {
  expectInputType,
  expectSessionInputState,
  messagePartsFromJson,
  rpcRecord,
  withOptionalFields
} from "./codec-helpers.js"
import { fromRpcSchedulerJobRecord } from "./codec-scheduler.js"
import { fromRpcSessionTurnRecord } from "./codec-session-turn-records.js"
import {
  expectRunControlPolicy,
  expectSessionInputIntent,
  expectSessionInputOrigin
} from "./codec-session-values.js"

export function fromRpcAdmissionReceipt(value: JsonValue): AdmissionReceipt {
  const r = rpcRecord(value, "receipt", "admission receipt")
  const durability = r.str("durability")
  const status = r.str("status")
  if (durability !== "local-durable" || status !== "admitted") {
    throw new Error("invalid durable session input admission receipt")
  }
  return { inputId: r.str("input_id"), sessionId: r.str("session_id"), durability, status }
}

export function fromRpcSubmitSessionTurnReceipt(value: JsonValue): SubmitSessionTurnReceipt {
  const r = rpcRecord(value, "submit session turn receipt")
  return {
    admission: r.field("admission", fromRpcAdmissionReceipt, "submit session turn admission"),
    turn: r.field("turn", fromRpcSessionTurnRecord, "submit session turn"),
    job: r.field("job", fromRpcSchedulerJobRecord, "submit session turn job")
  }
}

export function fromRpcSessionInputRecord(value: JsonValue): SessionInputRecord {
  const r = rpcRecord(value, "input", "session input")
  return withOptionalFields(
    {
      id: r.str("id"),
      sessionId: r.str("session_id"),
      principalId: r.str("principal_id"),
      idempotencyKey: r.str("idempotency_key"),
      inputType: expectInputType(r.raw.input_type),
      content: messagePartsFromJson(r.raw.content),
      status: expectSessionInputState(r.raw.status),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      origin: r.optField("origin", expectSessionInputOrigin),
      intent: r.optField("intent", expectSessionInputIntent),
      runControlPolicy: r.optField("run_control_policy", expectRunControlPolicy),
      expectedTurnId: r.optStr("expected_turn_id")
    }
  ) as SessionInputRecord
}
