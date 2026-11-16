import { randomUUID } from "node:crypto"
import { createRuntimeEvent, type ProviderCallAttribution, type ProviderCallRecord, type ProviderTokenCounts, type QueryEventsInput, type RuntimeEvent } from "@wanex/protocol"
import { consumeTextProviderStream } from "./consume.js"
import { providerTokenCounts } from "./usage.js"

export interface ProviderAccountingStore {
  appendEvent(event: RuntimeEvent): Promise<void>
}
type ConsumeOptions = Parameters<typeof consumeTextProviderStream>[0]
const EVENT_TYPE = "provider.call.accounted"

/** One record per physical request; checkpoints contain counts and identities only. */
export async function consumeAccountedTextProviderStream(options: ConsumeOptions & {
  readonly accounting: ProviderCallAttribution & { readonly store: ProviderAccountingStore }
}) {
  const { accounting, ...consume } = options
  const callId = `call_${randomUUID()}`
  const startedAt = Date.now()
  let counts: ProviderTokenCounts = {}
  let sequence = 0
  let occurredAt = startedAt
  const record = async (state: ProviderCallRecord["state"], finishReason?: string) => {
    occurredAt = Math.max(occurredAt, Date.now())
    await accounting.store.appendEvent(createRuntimeEvent({
      id: `evt_${callId}_${sequence++}`, type: EVENT_TYPE, scope: accounting.scope,
      occurredAt,
      payload: {
        callId, purpose: accounting.purpose,
        ...(accounting.operationId === undefined ? {} : { operationId: accounting.operationId }),
        protocolId: consume.provider.protocol.id, providerId: consume.provider.providerId,
        modelId: consume.provider.model.id, state, startedAt,
        ...(state === "started" ? {} : { finishedAt: occurredAt }),
        counts: { ...counts }, ...(finishReason === undefined ? {} : { finishReason }),
        sequence,
      },
    }))
  }
  // A failed start write prevents dispatch. An unfinished record is unknown usage,
  // never zero usage and never permission to replay a paid request.
  await record("started")
  let response: Awaited<ReturnType<typeof consumeTextProviderStream>>
  try {
    response = await consumeTextProviderStream({
      ...consume,
      checkpoint: async event => {
        if (event.type === "usage") {
          counts = providerTokenCounts(event.usage, consume.provider.protocol.id)
          await record("started")
        }
        await consume.checkpoint?.(event)
      },
    })
  } catch (error) {
    // Preserve the provider failure if the accounting store also becomes unavailable.
    // Its previously durable started record still means unknown, never zero usage.
    try { await record("failed") } catch { /* retained as interrupted accounting */ }
    throw error
  }
  counts = providerTokenCounts(response.usage, consume.provider.protocol.id)
  await record("completed", response.finish.reason)
  return { ...response, callId }
}

/** Read all pages; folds repeated usage snapshots instead of summing them. */
export async function readProviderCallRecords(
  store: { queryEvents(query: QueryEventsInput): Promise<RuntimeEvent[]> },
  scope: ProviderCallAttribution["scope"],
): Promise<ProviderCallRecord[]> {
  const records = new Map<string, { sequence: number; record: ProviderCallRecord }>()
  let after: QueryEventsInput["after"]
  for (;;) {
    const events = await store.queryEvents({ type: EVENT_TYPE, scope, limit: 1000, ...(after === undefined ? {} : { after }) })
    for (const event of events) {
      const parsed = parseProviderCallEvent(event)
      if (!parsed) continue
      const previous = records.get(parsed.record.callId)
      if (!previous || parsed.sequence > previous.sequence) records.set(parsed.record.callId, parsed)
    }
    const last = events.at(-1)
    if (events.length < 1000 || !last) break
    after = { occurredAt: last.occurredAt, eventId: last.id }
  }
  return [...records.values()].map(value => value.record)
}

export function parseProviderCallEvent(event: Pick<RuntimeEvent, "type" | "scope" | "payload">): { sequence: number; record: ProviderCallRecord } | undefined {
  const data = event.payload
  if (event.type !== EVENT_TYPE || !isRecord(data)) return undefined
  const { callId, purpose, operationId, protocolId, providerId, modelId, state, startedAt, finishedAt, finishReason, sequence, counts } = data
  if (typeof callId !== "string" || typeof purpose !== "string" || typeof protocolId !== "string" ||
      typeof providerId !== "string" || typeof modelId !== "string" ||
      (state !== "started" && state !== "completed" && state !== "failed") ||
      !validCount(startedAt) || !validCount(sequence) ||
      (finishedAt !== undefined && !validCount(finishedAt)) ||
      (operationId !== undefined && typeof operationId !== "string") ||
      (finishReason !== undefined && typeof finishReason !== "string") ||
      !isRecord(counts)) return undefined
  const safeCounts: Record<string, number> = {}
  for (const key of ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "reasoningTokens"] as const) {
    const value = counts[key]
    if (value !== undefined && !validCount(value)) return undefined
    if (value !== undefined) safeCounts[key] = value
  }
  return { sequence, record: {
    scope: event.scope, callId, purpose, protocolId, providerId, modelId, startedAt,
    state, counts: safeCounts,
    ...(operationId === undefined ? {} : { operationId }),
    ...(finishedAt === undefined ? {} : { finishedAt }),
    ...(finishReason === undefined ? {} : { finishReason }),
  } }
}

function validCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
