import type { JsonValue, SessionAccountingSnapshot, SessionAccountingChange } from "@wanex/protocol"
import { isRecord, expectBoolean, expectString } from "./codec-common.js"

function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("invalid accounting revision")
  return value
}

export function fromRpcSessionAccounting(value: JsonValue, sessionId: string): SessionAccountingSnapshot {
  if (!isRecord(value) || value.sessionId !== sessionId) throw new Error("invalid accounting session")
  const current = revision(value.revision)
  const contextRevision = revision(value.contextRevision)
  const resetRevision = revision(value.resetRevision)
  if (contextRevision > current || resetRevision > current) throw new Error("invalid accounting watermarks")
  const saved = value.checkpoint
  const checkpoint = saved == null ? undefined : (() => {
    if (!isRecord(saved) || saved.summary === undefined) throw new Error("invalid accounting checkpoint")
    const seq = revision(saved.revision), context = revision(saved.contextRevision)
    if (seq > current || context > seq || seq < resetRevision) throw new Error("invalid checkpoint watermark")
    return { revision: seq, contextRevision: context, summary: saved.summary, ...(saved.state === undefined ? {} : { state: saved.state }) }
  })()
  const changes = value.changes === undefined ? undefined : (() => {
    if (!Array.isArray(value.changes) || value.changes.length > 256) throw new Error("invalid accounting page")
    let previous = -1
    return value.changes.map((item): SessionAccountingChange => {
      if (!isRecord(item) || !["turn", "invocation", "tool", "call"].includes(String(item.kind)) || item.value === undefined) throw new Error("invalid accounting change")
      const seq = revision(item.revision)
      if (seq <= previous || seq > current) throw new Error("invalid accounting source order")
      previous = seq
      return { kind: item.kind as SessionAccountingChange["kind"], id: expectString(item.id, "accounting source id"), revision: seq, value: item.value }
    })
  })()
  const throughRevision = value.throughRevision === undefined ? undefined : revision(value.throughRevision)
  if (changes !== undefined && (throughRevision === undefined || throughRevision > current || (changes.at(-1)?.revision ?? 0) > throughRevision)) throw new Error("invalid accounting page cursor")
  return {
    sessionId, revision: current, contextRevision, resetRevision,
    hasUsage: expectBoolean(value.hasUsage, "accounting usage presence"),
    ...(checkpoint === undefined ? {} : { checkpoint }),
    ...(changes === undefined ? {} : { changes, throughRevision: throughRevision!, hasMore: expectBoolean(value.hasMore, "accounting next page") }),
  }
}
