import type { JsonValue } from "@wanex/protocol"
import { nextOccurrenceAfter } from "@wanex/assistant/schedule/occurrence"
import type {
  ScheduleDefinition,
  ScheduleExecutionState,
  ScheduleRunRecord,
  ScheduleStatus,
} from "@wanex/assistant/schedule"
import type { CoreStore } from "@wanex/storage"
import {
  decodeLocalScheduleDefinitionEntry,
  decodeLocalScheduleOccurrenceEntry,
  decodeLocalSchedulePendingEntry,
} from "./codec.js"
import {
  isLocalScheduleId,
  localScheduleDefinitionKey,
  localScheduleOccurrenceKey,
  localScheduleOccurrencePrefix,
  localSchedulePendingKey,
} from "./identity.js"
import type { LocalScheduleOccurrence } from "./model.js"
import { planLocalScheduleRecurrence } from "./recurrence.js"

const MAX_HISTORY_SCAN = 65
const MAX_ERROR_MESSAGE_LENGTH = 240
const MAX_OUTPUT_PREVIEW_LENGTH = 240
const MAX_SKIP_LOOKAHEAD = 64
const ACTIVE_EXECUTION_STATES = new Set<ScheduleExecutionState>([
  "queued",
  "running",
  "waiting",
  "cancel_requested",
])

export function createLocalScheduleStatusReader(options: {
  readonly storage: CoreStore
  readonly now: () => number
}) {
  return {
    readStatus: async (scheduleId: string): Promise<ScheduleStatus | null> =>
      await readStatus(options.storage, scheduleId, options.now),
    readStatusForDefinition: async (
      definition: ScheduleDefinition,
    ): Promise<ScheduleStatus> =>
      await readStatusForDefinition(options.storage, definition, options.now),
    findNextUnsettledOccurrence: async (
      definition: ScheduleDefinition,
      after: number,
    ): Promise<number | undefined> =>
      await findNextUnsettledOccurrence(options.storage, definition, after),
    listRuns: async (request: {
      readonly scheduleId: string
      readonly limit: number
    }): Promise<readonly ScheduleRunRecord[] | null> =>
      await listRuns(options.storage, request.scheduleId, request.limit),
  }
}

export async function findNextUnsettledOccurrence(
  storage: CoreStore,
  definition: ScheduleDefinition,
  after: number,
  knownOccurrences?: {
    readonly byKey: ReadonlyMap<string, LocalScheduleOccurrence>
    readonly complete: boolean
  },
): Promise<number | undefined> {
  if (!definition.enabled) return undefined
  let cursor = after
  for (let index = 0; index < MAX_SKIP_LOOKAHEAD; index += 1) {
    const candidate = nextOccurrenceAfter(definition.trigger, cursor, definition.endsAt)
    if (candidate === null) return undefined
    const settled = await isScheduledOccurrenceSettled(
      storage,
      definition.scheduleId,
      definition.revision,
      candidate,
      knownOccurrences,
    )
    if (!settled) return candidate
    cursor = candidate
  }
  return undefined
}

async function readStatus(
  storage: CoreStore,
  scheduleId: string,
  now: () => number,
): Promise<ScheduleStatus | null> {
  if (!isLocalScheduleId(scheduleId)) return null
  const definitionEntry = await storage.getConfigEntry(
    localScheduleDefinitionKey(scheduleId),
  )
  if (definitionEntry === null) return null
  const definition = decodeLocalScheduleDefinitionEntry(definitionEntry).definition
  return await readStatusForDefinition(storage, definition, now)
}

async function readStatusForDefinition(
  storage: CoreStore,
  definition: ScheduleDefinition,
  now: () => number,
): Promise<ScheduleStatus> {
  const scheduleId = definition.scheduleId
  const prefix = localScheduleOccurrencePrefix(scheduleId)
  const [occurrenceEntries, pendingEntry] = await Promise.all([
    storage.listConfigEntries({
      prefix,
      limit: MAX_HISTORY_SCAN,
    }),
    storage.getConfigEntry(localSchedulePendingKey(scheduleId)),
  ])
  const occurrencesByKey = new Map<string, LocalScheduleOccurrence>()
  const occurrences: LocalScheduleOccurrence[] = []
  for (const entry of occurrenceEntries) {
    const decoded = decodeLocalScheduleOccurrenceEntry(entry)
    occurrencesByKey.set(entry.key, decoded)
    occurrences.push(decoded)
  }
  const knownOccurrences = {
    byKey: occurrencesByKey,
    complete: occurrenceEntries.length < MAX_HISTORY_SCAN,
  }
  const latestOutcome = await latestSettledOutcomeFromOccurrences(storage, occurrences)
  if (pendingEntry !== null) {
    const pending = decodeLocalSchedulePendingEntry(pendingEntry)
    if (pending.record.scheduleId !== scheduleId) {
      throw new Error("Schedule pending record has a conflicting schedule id")
    }
    const cachedOccurrence = occurrencesByKey.get(pending.record.occurrenceKey)
    let occurrence: LocalScheduleOccurrence
    if (cachedOccurrence !== undefined) {
      occurrence = cachedOccurrence
    } else {
      const occurrenceEntry = await storage.getConfigEntry(
        pending.record.occurrenceKey,
      )
      if (occurrenceEntry === null) {
        throw new Error("Schedule pending record points to a missing occurrence")
      }
      occurrence = decodeLocalScheduleOccurrenceEntry(occurrenceEntry)
    }
    if (
      occurrence.record.scheduleId !== scheduleId ||
      occurrence.record.delivery.state !== "pending"
    ) {
      throw new Error("Schedule pending record points to a settled occurrence")
    }
    const delivery = occurrence.record.delivery
    const retrying = delivery.lastFailure !== undefined &&
      delivery.nextAttemptAt > safeNow(now)
    return {
      kind: "assistant.schedule-status",
      scheduleId,
      definitionRevision: definition.revision,
      state: retrying ? "retrying" : "running",
      ...(retrying ? { retryAt: delivery.nextAttemptAt } : {}),
      ...(latestOutcome === undefined ? {} : { lastOutcome: latestOutcome }),
    }
  }

  if (!definition.enabled) {
    return {
      kind: "assistant.schedule-status",
      scheduleId,
      definitionRevision: definition.revision,
      state: "disabled",
      ...(latestOutcome === undefined ? {} : { lastOutcome: latestOutcome }),
    }
  }

  if (
    latestOutcome?.kind === "submitted" &&
    latestOutcome.executionState !== undefined &&
    ACTIVE_EXECUTION_STATES.has(latestOutcome.executionState)
  ) {
    return {
      kind: "assistant.schedule-status",
      scheduleId,
      definitionRevision: definition.revision,
      state: "running",
      lastOutcome: latestOutcome,
    }
  }

  const currentNow = safeNow(now)
  const plan = planLocalScheduleRecurrence({
    definition,
    now: currentNow,
  })
  const dueAlreadySettled =
    plan.due !== undefined &&
    (await isScheduledOccurrenceSettled(
      storage,
      scheduleId,
      definition.revision,
      plan.due.occurrenceAt,
      knownOccurrences,
    ))
  if (plan.due !== undefined && !dueAlreadySettled) {
    return {
      kind: "assistant.schedule-status",
      scheduleId,
      definitionRevision: definition.revision,
      state: "running",
      ...(latestOutcome === undefined ? {} : { lastOutcome: latestOutcome }),
    }
  }
  const nextUnsettledAt =
    plan.nextAt === undefined
      ? undefined
      : await findNextUnsettledOccurrence(
          storage,
          definition,
          currentNow,
          knownOccurrences,
        )
  if (nextUnsettledAt !== undefined) {
    return {
      kind: "assistant.schedule-status",
      scheduleId,
      definitionRevision: definition.revision,
      state: "scheduled",
      nextAt: nextUnsettledAt,
      ...(latestOutcome === undefined ? {} : { lastOutcome: latestOutcome }),
    }
  }
  if (latestOutcome === undefined) {
    return {
      kind: "assistant.schedule-status",
      scheduleId,
      definitionRevision: definition.revision,
      state: "running",
    }
  }
  return {
    kind: "assistant.schedule-status",
    scheduleId,
    definitionRevision: definition.revision,
    state: "completed",
    lastOutcome: latestOutcome,
  }
}

async function listRuns(
  storage: CoreStore,
  scheduleId: string,
  limit: number,
): Promise<readonly ScheduleRunRecord[] | null> {
  if (!isLocalScheduleId(scheduleId)) return null
  const definitionEntry = await storage.getConfigEntry(
    localScheduleDefinitionKey(scheduleId),
  )
  if (definitionEntry === null) return null
  const prefix = localScheduleOccurrencePrefix(scheduleId)
  const entries = await storage.listConfigEntries({
    prefix,
    limit: MAX_HISTORY_SCAN,
  })
  const sorted = entries
    .map(decodeLocalScheduleOccurrenceEntry)
    .sort(
      (left, right) =>
        right.record.occurrenceAt - left.record.occurrenceAt ||
        right.record.definitionRevision - left.record.definitionRevision,
    )
    .slice(0, limit)
  return await Promise.all(
    sorted.map((occurrence) => projectRun(storage, occurrence)),
  )
}

async function projectRun(
  storage: CoreStore,
  occurrence: LocalScheduleOccurrence,
): Promise<ScheduleRunRecord> {
  const delivery = occurrence.record.delivery
  const triggerKind = occurrence.record.triggerKind ?? "scheduled"
  if (delivery.state === "pending") {
    return {
      occurrenceAt: occurrence.record.occurrenceAt,
      definitionRevision: occurrence.record.definitionRevision,
      triggerKind,
      state: "pending",
    }
  }
  if (delivery.state === "skipped") {
    return {
      occurrenceAt: occurrence.record.occurrenceAt,
      definitionRevision: occurrence.record.definitionRevision,
      triggerKind,
      state: "skipped",
      settledAt: delivery.settledAt,
      reason: delivery.reason,
    }
  }
  const [turnEvidence, outputPreview] = await Promise.all([
    readTurnExecutionEvidence(storage, delivery.turnId),
    readTurnOutputPreview(storage, delivery.sessionId, delivery.turnId),
  ])
  return {
    occurrenceAt: occurrence.record.occurrenceAt,
    definitionRevision: occurrence.record.definitionRevision,
    triggerKind,
    state: "submitted",
    settledAt: delivery.settledAt,
    sessionId: delivery.sessionId,
    turnId: delivery.turnId,
    ...turnEvidence,
    ...(outputPreview === undefined ? {} : { outputPreview }),
  }
}

async function isScheduledOccurrenceSettled(
  storage: CoreStore,
  scheduleId: string,
  definitionRevision: number,
  occurrenceAt: number,
  knownOccurrences?: {
    readonly byKey: ReadonlyMap<string, LocalScheduleOccurrence>
    readonly complete: boolean
  },
): Promise<boolean> {
  const key = localScheduleOccurrenceKey({
    scheduleId,
    definitionRevision,
    occurrenceAt,
  })
  if (knownOccurrences !== undefined) {
    const cached = knownOccurrences.byKey.get(key)
    if (cached !== undefined) return cached.record.delivery.state !== "pending"
    if (knownOccurrences.complete) return false
  }
  const entry = await storage.getConfigEntry(key)
  if (entry === null) return false
  return decodeLocalScheduleOccurrenceEntry(entry).record.delivery.state !== "pending"
}

async function latestSettledOutcomeFromOccurrences(
  storage: CoreStore,
  occurrences: readonly LocalScheduleOccurrence[],
): Promise<ScheduleStatus["lastOutcome"]> {
  const latest = occurrences
    .filter((occurrence) => occurrence.record.delivery.state !== "pending")
    .sort(
      (left, right) =>
        right.record.occurrenceAt - left.record.occurrenceAt ||
        right.record.definitionRevision - left.record.definitionRevision,
    )[0]
  if (latest === undefined) return undefined
  const delivery = latest.record.delivery
  if (delivery.state === "submitted") {
    const turnEvidence = await readTurnExecutionEvidence(storage, delivery.turnId)
    return {
      kind: "submitted",
      occurrenceAt: latest.record.occurrenceAt,
      settledAt: delivery.settledAt,
      sessionId: delivery.sessionId,
      turnId: delivery.turnId,
      ...turnEvidence,
    }
  }
  if (delivery.state !== "skipped") return undefined
  return {
    kind: "skipped",
    occurrenceAt: latest.record.occurrenceAt,
    settledAt: delivery.settledAt,
    reason: delivery.reason,
  }
}

async function readTurnExecutionEvidence(
  storage: CoreStore,
  turnId: string,
): Promise<{
  readonly executionState?: ScheduleExecutionState
  readonly finishedAt?: number
  readonly errorMessage?: string
}> {
  const turn = await storage.getSessionTurn(turnId)
  if (turn === null) return {}
  const errorMessage = extractTurnError(turn.error)
  return {
    executionState: turn.state,
    ...(turn.finishedAt === undefined ? {} : { finishedAt: turn.finishedAt }),
    ...(errorMessage === undefined ? {} : { errorMessage }),
  }
}

async function readTurnOutputPreview(
  storage: CoreStore,
  sessionId: string,
  turnId: string,
): Promise<string | undefined> {
  try {
    const messages = await storage.listSessionMessages({
      sessionId,
      turnIds: [turnId],
      limit: 16,
    })
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]!
      if (message.role !== "assistant") continue
      const text = message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join(" ")
        .replace(/\s+/gu, " ")
        .trim()
      if (text.length === 0) continue
      return text.length <= MAX_OUTPUT_PREVIEW_LENGTH
        ? text
        : `${text.slice(0, MAX_OUTPUT_PREVIEW_LENGTH - 1).trimEnd()}…`
    }
    return undefined
  } catch {
    return undefined
  }
}

function extractTurnError(error: JsonValue | undefined): string | undefined {
  if (error === undefined || error === null) return undefined
  let raw: string | undefined
  if (typeof error === "string") {
    raw = error
  } else if (typeof error === "object" && !Array.isArray(error)) {
    const record = error as Record<string, JsonValue>
    if (typeof record.message === "string") raw = record.message
    else if (typeof record.code === "string") raw = record.code
  }
  if (raw === undefined) return undefined
  const normalized = raw.replace(/\s+/gu, " ").trim()
  if (normalized.length === 0) return undefined
  return normalized.length <= MAX_ERROR_MESSAGE_LENGTH
    ? normalized
    : `${normalized.slice(0, MAX_ERROR_MESSAGE_LENGTH - 1)}…`
}

function safeNow(now: () => number): number {
  const value = now()
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("Schedule status clock must be a non-negative safe integer")
  }
  return value
}
