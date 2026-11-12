import type {
  ConversationSourceResult,
  ConversationHistorySourceResult,
  ConversationHistoryRow,
  ConversationViewModel
} from "../model.js"
import type {
  SurfaceEvent
} from "@wanex/assistant"
import { appendAssistantPart, checkpointAssistantStream, reconnectAssistantStream, shouldDiscardAssistantStream } from "./stream.js"

const emptyHistoryPage = {
  limit: 100,
  hasMore: false,
  liveRowsTruncated: false
} as const

export function idleConversation(
  selectedSessionId: string | undefined
): ConversationViewModel {
  return {
    kind: "web.conversation",
    state: "idle",
    ...(selectedSessionId === undefined ? {} : { sessionId: selectedSessionId }),
    historyRows: [],
    historyPage: emptyHistoryPage,
    historyExpanded: false,
    canSubmit: true,
    canQueueFollowUp: false,
    canSteer: false,
    canCancel: false,
    canRegenerate: false
  }
}

export function projectConversationFromResult(
  result: ConversationSourceResult,
  previous?: ConversationViewModel
): ConversationViewModel {
  if (result.kind === "assistant.conversation-queue.mutated") {
    return projectConversationFromResult(result.conversation,previous)
  }
  if (result.kind === "assistant.conversation-operation.cancel") {
    return projectConversationFromResult(result.operation, previous)
  }
  if (result.kind === "assistant.conversation-recovery.resolved") {
    return projectConversationFromResult(result.operation, previous)
  }
  if (result.kind === "assistant.conversation-approval.resolved") {
    return projectConversationFromResult(result.operation, previous)
  }
  if (result.kind === "assistant.conversation-operation.found") {
    const operation = result.operation
    const preserveTransient =
      !shouldDiscardAssistantStream(operation.state, operation.error?.code) &&
      previous?.operationId === operation.operationId &&
      (operation.activeAttemptId === undefined ||
        previous?.transientAssistant?.attemptId === operation.activeAttemptId)
    return {
      kind: "web.conversation",
      state: operation.state,
      operationId: operation.operationId,
      sessionId: operation.sessionId,
      operation,
      ...(result.queuedMessages === undefined
        ? {}
        : { queuedMessages: result.queuedMessages }),
      history: previous?.history,
      historyRows: previous?.historyRows ?? [],
      historyPage: previous?.historyPage ?? emptyHistoryPage,
      historyExpanded: previous?.historyExpanded ?? false,
      ...(preserveTransient && previous?.transientAssistant !== undefined
        ? { transientAssistant: previous.transientAssistant }
        : {}),
      canSubmit: operation.capabilities.terminal,
      canQueueFollowUp:
        (result.queuedMessages?.length ?? 0) < 32 &&
        (operation.state === "queued" ||
          operation.state === "running" ||
          operation.state === "waiting" ||
          operation.state === "cancel_requested"),
      canSteer: operation.capabilities.steerable,
      canCancel: operation.capabilities.cancellable,
      canContinue: operation.capabilities.continuable === true,
      canRegenerate: operation.capabilities.regeneratable
    }
  }
  if (result.kind === "assistant.conversation-operation.untracked") {
    if (
      result.sessionId === undefined &&
      previous?.state === "rejected" &&
      previous.sessionId === undefined
    ) {
      return previous
    }
    return {
      kind: "web.conversation",
      state: "untracked",
      ...(result.sessionId === undefined ? {} : { sessionId: result.sessionId }),
      message: result.message,
      history: previous?.history,
      historyRows: previous?.historyRows ?? [],
      historyPage: previous?.historyPage ?? emptyHistoryPage,
      historyExpanded: previous?.historyExpanded ?? false,
      canSubmit: true,
      canQueueFollowUp: false,
      canSteer: false,
      canCancel: false,
      canRegenerate: false
    }
  }
  if (result.kind === "assistant.conversation-operation.missing") {
    return {
      kind: "web.conversation",
      state: "missing",
      operationId: result.operationId,
      sessionId: result.sessionId,
      message: result.message,
      history: previous?.history,
      historyRows: previous?.historyRows ?? [],
      historyPage: previous?.historyPage ?? emptyHistoryPage,
      historyExpanded: previous?.historyExpanded ?? false,
      canSubmit: true,
      canQueueFollowUp: false,
      canSteer: false,
      canCancel: false,
      canRegenerate: false
    }
  }
  return {
    kind: "web.conversation",
    state: "rejected",
    ...(result.sessionId === undefined ? {} : { sessionId: result.sessionId }),
    ...(result.operation === undefined
      ? {}
      : {
          operationId: result.operation.operationId,
          operation: result.operation
        }),
    ...(previous?.queuedMessages === undefined
      ? {}
      : { queuedMessages: previous.queuedMessages }),
    message: result.message,
    history: previous?.history,
    historyRows: previous?.historyRows ?? [],
    historyPage: previous?.historyPage ?? emptyHistoryPage,
    historyExpanded: previous?.historyExpanded ?? false,
    canSubmit:
      result.operation?.capabilities.terminal ??
      result.reason !== "operation_active",
    canQueueFollowUp:
      (previous?.queuedMessages?.length ?? 0) < 32 &&
      (result.operation?.state === "queued" ||
        result.operation?.state === "running" ||
        result.operation?.state === "waiting" ||
        result.operation?.state === "cancel_requested"),
    canSteer: result.operation?.capabilities.steerable ?? false,
    canCancel: result.operation?.capabilities.cancellable ?? false,
    canRegenerate: result.operation?.capabilities.regeneratable ?? false
  }
}

export function applyConversationHistory(
  conversation: ConversationViewModel,
  result: ConversationHistorySourceResult
): ConversationViewModel {
  if (result.kind === "assistant.session-transcript.no-session") {
    return conversation.sessionId === undefined
      ? {
          ...conversation,
          historyRows: [],
          historyPage: emptyHistoryPage,
          historyExpanded: false
        }
      : conversation
  }
  if (
    conversation.sessionId !== undefined &&
    conversation.sessionId !== result.sessionId
  ) {
    return conversation
  }
  const candidate: ConversationViewModel = {
    ...conversation,
    sessionId: result.sessionId,
    history: result.transcript.history,
    historyRows: result.transcript.rows,
    historyPage: result.transcript.page,
    historyExpanded: false
  }
  return preserveExpandedConversationHistory(conversation, candidate)
}

export function prependConversationHistory(
  conversation: ConversationViewModel,
  result: ConversationHistorySourceResult
): ConversationViewModel {
  if (result.kind === "assistant.session-transcript.no-session") return conversation
  if (
    conversation.sessionId !== undefined &&
    conversation.sessionId !== result.sessionId
  ) return conversation
  if (conversation.history?.revisions.at(-1)?.id !== result.transcript.history?.revisions.at(-1)?.id) {
    return applyConversationHistory(conversation, result)
  }
  const byId = new Map<string, ConversationHistoryRow>()
  for (const row of result.transcript.rows) byId.set(row.id, row)
  for (const row of conversation.historyRows) byId.set(row.id, row)
  return {
    ...conversation,
    sessionId: result.sessionId,
    historyRows: orderedRows(
      [...result.transcript.rows, ...conversation.historyRows],
      byId
    ),
    historyPage: {
      ...result.transcript.page,
      liveRowsTruncated: conversation.historyPage.liveRowsTruncated
    },
    historyExpanded: true
  }
}

export function preserveExpandedConversationHistory(
  current: ConversationViewModel,
  candidate: ConversationViewModel
): ConversationViewModel {
  if (
    current.history?.revisions.at(-1)?.id !== candidate.history?.revisions.at(-1)?.id ||
    !current.historyExpanded ||
    current.sessionId === undefined ||
    candidate.sessionId !== current.sessionId
  ) return candidate
  const stableRows = current.historyRows.filter(
    (row) =>
      row.kind === "message" ||
      (row.status !== "admitted" && row.status !== "control_pending")
  )
  const byId = new Map<string, ConversationHistoryRow>()
  for (const row of stableRows) byId.set(row.id, row)
  for (const row of candidate.historyRows) byId.set(row.id, row)
  return {
    ...candidate,
    historyRows: orderedRows([...stableRows, ...candidate.historyRows], byId),
    historyPage: {
      limit: current.historyPage.limit,
      hasMore: current.historyPage.hasMore,
      ...(current.historyPage.nextCursor === undefined
        ? {}
        : { nextCursor: current.historyPage.nextCursor }),
      liveRowsTruncated: candidate.historyPage.liveRowsTruncated
    },
    historyExpanded: true
  }
}

export function applyConversationEvents(
  conversation: ConversationViewModel,
  events: readonly SurfaceEvent[]
): ConversationViewModel {
  if (
    conversation.operationId === undefined ||
    conversation.operation?.capabilities.terminal === true
  ) {
    return conversation
  }
  let stream = conversation.transientAssistant
  let matched = false
  for (const event of events) {
    const delta = event.conversation
    if (
      delta === undefined ||
      delta.operationId !== conversation.operationId ||
      delta.sessionId !== conversation.sessionId
    ) {
      continue
    }
    if (delta.kind === "assistant.conversation.operation-invalidated") {
      if (delta.reconnect !== undefined) {
        if (conversation.operation?.activeAttemptId !== undefined && delta.reconnect.attemptId !== conversation.operation.activeAttemptId) continue
        stream = reconnectAssistantStream(stream, delta.reconnect, delta.completedInvocationId, event.sequence, delta.at)
      } else stream = checkpointAssistantStream(stream, delta.completedInvocationId, event.sequence, delta.at)
      matched = true
      continue
    }
    if (conversation.operation?.activeAttemptId !== undefined &&
        delta.attemptId !== conversation.operation.activeAttemptId) continue
    matched = true
    stream = appendAssistantPart(stream, { ...delta, sequence: event.sequence })
  }
  if (!matched) {
    return conversation
  }
  return {
    ...conversation,
    ...(stream === undefined ? {} : { transientAssistant: stream })
  }
}

export function normalizeConversationForSelectedSession(
  conversation: ConversationViewModel,
  selectedSessionId: string | undefined
): ConversationViewModel {
  if (selectedSessionId === undefined) {
    return conversation.state === "rejected" && conversation.sessionId === undefined
      ? conversation
      : idleConversation(undefined)
  }
  if (
    conversation.sessionId !== undefined &&
    conversation.sessionId !== selectedSessionId
  ) {
    return idleConversation(selectedSessionId)
  }
  return {
    ...conversation,
    sessionId: conversation.sessionId ?? selectedSessionId
  }
}

function orderedRows(
  source: readonly ConversationHistoryRow[],
  byId: ReadonlyMap<string, ConversationHistoryRow>
): readonly ConversationHistoryRow[] {
  const seen = new Set<string>()
  return source.flatMap((row) => {
    if (seen.has(row.id)) return []
    seen.add(row.id)
    const current = byId.get(row.id)
    return current === undefined ? [] : [current]
  })
}
