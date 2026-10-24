import type { JsonValue, SessionHistorySnapshot } from "@wanex/protocol"
import { isRecord, expectString, expectNumber } from "./codec-helpers.js"

export function fromRpcSessionHistory(value: JsonValue, sessionId: string): SessionHistorySnapshot {
  if (!isRecord(value) || value.sessionId !== sessionId || !Array.isArray(value.revisions)) {
    throw new Error("invalid session history snapshot")
  }
  const positive = (value: JsonValue | undefined): number => {
    const number = expectNumber(value, "history boundary")
    if (!Number.isSafeInteger(number) || number < 1) throw new Error("invalid history boundary")
    return number
  }
  return {
    sessionId,
    ...(value.headMessageId == null ? {} : { headMessageId: expectString(value.headMessageId, "history head") }),
    ...(value.latestTurnId == null ? {} : { latestTurnId: expectString(value.latestTurnId, "latest turn") }),
    revisions: value.revisions.map(item => {
      if (!isRecord(item)) throw new Error("invalid history revision")
      const revision = {
        id: expectString(item.id, "revision id"),
        sourceMessageId: expectString(item.sourceMessageId, "source message"),
        replacementTurnId: expectString(item.replacementTurnId, "replacement turn"),
        fromSequence: positive(item.fromSequence), throughSequence: positive(item.throughSequence),
        fromTurnCreatedAt: positive(item.fromTurnCreatedAt), throughTurnCreatedAt: positive(item.throughTurnCreatedAt)
      }
      if (revision.throughSequence < revision.fromSequence || revision.throughTurnCreatedAt < revision.fromTurnCreatedAt) throw new Error("invalid history range")
      return revision
    })
  }
}
