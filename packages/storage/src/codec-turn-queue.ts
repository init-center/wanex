import type {
  JsonValue,
  MutateSessionTurnQueueReceipt,
  SessionTurnQueueItem,
  SessionTurnQueueSnapshot,
} from "@wanex/protocol"
import { expectNumber, expectString, isRecord } from "./codec-helpers.js"
import { fromRpcSessionInputRecord } from "./codec-session-input-records.js"
import { fromRpcSessionTurnRecord } from "./codec-session-turn-records.js"

export function fromRpcSessionTurnQueueItem(
  value: JsonValue,
): SessionTurnQueueItem {
  if (!isRecord(value)) throw new Error("queue item must be an object")
  const revision = expectNumber(value.revision, "queue revision")
  if (!Number.isSafeInteger(revision) || revision < 1)
    throw new Error("invalid queue revision")
  const input = fromRpcSessionInputRecord(value.input as JsonValue)
  const turn = fromRpcSessionTurnRecord(value.turn as JsonValue)
  if (input.sessionId !== turn.sessionId || input.id !== turn.primaryInputId)
    throw new Error("queue item identity mismatch")
  if (typeof value.mutable !== "boolean")
    throw new Error("invalid queue mutable flag")
  return { input, turn, revision, mutable: value.mutable }
}

export function fromRpcSessionTurnQueueSnapshot(
  value: JsonValue,
): SessionTurnQueueSnapshot {
  if (!isRecord(value) || !Array.isArray(value.items))
    throw new Error("invalid queue snapshot")
  return {
    ...(typeof value.lookup_regeneratable === "boolean" ? { lookupRegeneratable: value.lookup_regeneratable } : {}),
    items: value.items.map(fromRpcSessionTurnQueueItem),
    ...(value.lookup === null
      ? {}
      : { lookup: fromRpcSessionTurnQueueItem(value.lookup as JsonValue) }),
    ...(value.receipt === null
      ? {}
      : { receipt: decodeReceipt(value.receipt as JsonValue) }),
    ...(value.current === null
      ? {}
      : { current: fromRpcSessionTurnRecord(value.current as JsonValue) }),
  }
}

function decodeReceipt(value: JsonValue) {
  if (!isRecord(value)) throw new Error("invalid queue receipt lookup")
  return {
    fingerprint: expectString(value.fingerprint, "queue fingerprint"),
    value: fromRpcMutateSessionTurnQueueReceipt(value.value as JsonValue),
  }
}

export function fromRpcMutateSessionTurnQueueReceipt(
  value: JsonValue,
): MutateSessionTurnQueueReceipt {
  if (!isRecord(value)) throw new Error("queue receipt must be an object")
  const status = expectString(value.status, "queue status")
  if (
    ![
      "applied",
      "not_queued",
      "revision_conflict",
      "target_changed",
      "unsupported_content",
      "steering_pending",
    ].includes(status)
  )
    throw new Error("invalid queue status")
  return {
    status: status as MutateSessionTurnQueueReceipt["status"],
    ...(value.item === null || value.item === undefined
      ? {}
      : { item: fromRpcSessionTurnQueueItem(value.item) }),
  }
}
