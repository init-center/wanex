import type {
  ApplySessionTurnControlReceipt,
  InterruptSessionTurnReceipt,
  JsonValue,
  SessionTurnControlRecord,
  SteerSessionTurnReceipt
} from "@wanex/protocol"

import { messagePartsFromJson, rpcRecord, withOptionalFields } from "./codec-helpers.js"
import {
  expectMetadata,
  expectSessionInputOrigin,
  expectSessionTurnControlApplyEffect,
  expectSessionTurnControlKind,
  expectSessionTurnControlStatus
} from "./codec-session-values.js"

const INTERRUPT_DURABILITIES = ["local-durable"] as const
const INTERRUPT_STATUSES = ["interrupt_requested", "not_running"] as const

export function fromRpcInterruptSessionTurnReceipt(value: JsonValue): InterruptSessionTurnReceipt {
  const r = rpcRecord(value, "interrupt", "interrupt session turn receipt")
  return withOptionalFields(
    {
      sessionId: r.str("session_id"),
      turnId: r.str("turn_id"),
      attemptId: r.str("attempt_id"),
      durability: r.oneOf("durability", "interrupt durability", INTERRUPT_DURABILITIES),
      status: r.oneOf("status", "interrupt status", INTERRUPT_STATUSES)
    },
    { acceptedAt: r.optNum("accepted_at") }
  ) as InterruptSessionTurnReceipt
}

export function fromRpcSteerSessionTurnReceipt(value: JsonValue): SteerSessionTurnReceipt {
  const r = rpcRecord(value, "steer", "steer session turn receipt")
  const durability = r.str("durability")
  const status = r.str("status")
  if (durability !== "local-durable" || status !== "accepted") {
    throw new Error("invalid steer session turn receipt")
  }
  return withOptionalFields(
    {
      sessionId: r.str("session_id"),
      turnId: r.str("turn_id"),
      attemptId: r.str("attempt_id"),
      durability,
      status
    },
    { acceptedAt: r.optNum("accepted_at") }
  ) as SteerSessionTurnReceipt
}

export function fromRpcApplySessionTurnControlReceipt(
  value: JsonValue
): ApplySessionTurnControlReceipt {
  const r = rpcRecord(value, "apply session turn control receipt")
  return {
    control: r.field("control", fromRpcSessionTurnControlRecord, "applied turn control"),
    effect: expectSessionTurnControlApplyEffect(r.raw.effect)
  }
}

export function fromRpcSessionTurnControlRecord(value: JsonValue): SessionTurnControlRecord {
  const r = rpcRecord(value, "turn_control", "session turn control")
  return withOptionalFields(
    {
      id: r.str("id"),
      sessionId: r.str("session_id"),
      turnId: r.str("turn_id"),
      attemptId: r.str("attempt_id"),
      idempotencyKey: r.str("idempotency_key"),
      kind: expectSessionTurnControlKind(r.raw.kind),
      status: expectSessionTurnControlStatus(r.raw.status),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      inputId: r.optStr("input_id"),
      principalId: r.optStr("principal_id"),
      content: r.optField("content", messagePartsFromJson),
      reason: r.optStr("reason"),
      origin: r.optField("origin", expectSessionInputOrigin),
      metadata: r.optField("metadata", (meta) => expectMetadata(meta, "turn_control.metadata")),
      appliedAt: r.optNum("applied_at")
    }
  )
}
