import type {
  JsonValue,
  SessionForkChildSummary,
  SessionForkProvenance,
  SessionHistorySnapshot
} from "@wanex/protocol"
import {
  expectBoolean,
  expectNumber,
  expectSessionStatus,
  expectString,
  isRecord,
  optionalString,
  withOptionalFields
} from "./codec-helpers.js"

export function fromRpcSessionHistory(value: JsonValue, sessionId: string): SessionHistorySnapshot {
  if (!isRecord(value) || value.sessionId !== sessionId || !Array.isArray(value.revisions)) {
    throw new Error("invalid session history snapshot")
  }
  const positive = (value: JsonValue | undefined): number => {
    const number = expectNumber(value, "history boundary")
    if (!Number.isSafeInteger(number) || number < 1) throw new Error("invalid history boundary")
    return number
  }
  const parseChildForks = (raw: JsonValue | undefined): readonly SessionForkChildSummary[] | undefined => {
    if (raw === undefined || raw === null) return undefined
    if (!Array.isArray(raw)) throw new Error("invalid session child forks")
    if (raw.length === 0) return undefined
    return raw.map((item) => {
      if (!isRecord(item)) throw new Error("invalid session child fork")
      return withOptionalFields(
        {
          sessionId: expectString(item.sessionId, "child fork sessionId"),
          status: expectSessionStatus(item.status),
          sourceMessageId: expectString(item.sourceMessageId, "child fork sourceMessageId"),
          sourceSequence: positive(item.sourceSequence),
          createdAt: expectNumber(item.createdAt, "child fork createdAt")
        },
        {
          title: optionalString(item.title, "child fork title")
        }
      )
    })
  }
  const parseFork = (raw: JsonValue | undefined): SessionForkProvenance | undefined => {
    if (raw === undefined || raw === null) return undefined
    if (!isRecord(raw)) throw new Error("invalid session fork provenance")
    const sourceStatus = optionalString(raw.sourceSessionStatus, "history fork sourceSessionStatus")
    const siblings = parseChildForks(raw.siblings)
    return withOptionalFields(
      {
        sourceSessionId: expectString(raw.sourceSessionId, "history fork sourceSessionId"),
        sourceDeleted: expectBoolean(raw.sourceDeleted, "history fork sourceDeleted"),
        sourceMessageId: expectString(raw.sourceMessageId, "history fork sourceMessageId"),
        sourceSequence: positive(raw.sourceSequence),
        forkedMessageCount: positive(raw.forkedMessageCount),
        forkedAt: expectNumber(raw.forkedAt, "history fork forkedAt")
      },
      {
        sourceSessionTitle: optionalString(raw.sourceSessionTitle, "history fork sourceSessionTitle"),
        sourceSessionStatus: sourceStatus === undefined ? undefined : expectSessionStatus(sourceStatus),
        siblings
      }
    )
  }
  const fork = parseFork(value.fork)
  const childForks = parseChildForks(value.childForks)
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
    }),
    ...(fork === undefined ? {} : { fork }),
    ...(childForks === undefined ? {} : { childForks })
  }
}
