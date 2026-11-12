import type {
  ProviderEventObserver,
  ProviderRunEvent
} from "@wanex/runtime/provider"
import type {
  RuntimeHostSessionTurnLifecycleObserver
} from "@wanex/runtime/host"
import type { AgentRuntimeExecutionStageObserver } from "@wanex/runtime/execution"
import type {
  WanexAppConversationEvent,
  WanexAppConversationEventListener,
  WanexAppConversationEventUnsubscribe,
  WanexAppEvents,
  WanexAppGoalEvent,
  WanexAppGoalEventCause,
  WanexAppGoalEventListener,
  WanexAppGoalEventUnsubscribe
} from "./types-events.js"

const MAX_ASSISTANT_DELTA_CHARS = 16_384

export class WanexAppConversationEventHub implements WanexAppEvents {
  private readonly listeners = new Set<WanexAppConversationEventListener>()
  private readonly goalListeners = new Set<WanexAppGoalEventListener>()
  private sequence = 0
  private disposed = false
  private readonly invocationByInput = new Map<string, string>()

  readonly observeProviderEvent: ProviderEventObserver = (event) => {
    if (this.disposed) return
    this.invocationByInput.set(event.inputId, event.invocationId)
    const projected = this.project(event)
    if (projected === undefined || this.disposed) {
      return
    }
    this.emit(projected)
  }

  readonly observeExecutionStage: AgentRuntimeExecutionStageObserver = (event) => {
    if (this.disposed || event.sessionId === undefined || event.inputId === undefined ||
        event.turnId === undefined || event.jobId === undefined) return
    if (event.stage !== "provider_reconnecting" && event.stage !== "turn_attempt_started" && event.stage !== "provider_response_published" && event.stage !== "context_compaction_applied" && event.stage !== "tool_batch_preflight_started" &&
        event.stage !== "tool_execution_begin_completed" &&
        event.stage !== "tool_execution_settled" && event.stage !== "tool_result_persisted") return
    const reconnect = event.stage === "provider_reconnecting" && event.attemptId !== undefined &&
      Number.isSafeInteger(event.retryCount) && Number.isSafeInteger(event.maxRetries) &&
      event.retryCount! > 0 && event.retryCount! <= event.maxRetries! ? {
        attemptId: event.attemptId, retryCount: event.retryCount!, maxRetries: event.maxRetries!
      } : undefined
    if (event.stage === "provider_reconnecting" && reconnect === undefined) return
    const completedInvocationId = event.invocationId ?? this.invocationByInput.get(event.inputId)
    this.sequence += 1
    this.emit({
      kind: "wanex-app.conversation.operation-invalidated", sequence: this.sequence, at: Date.now(),
      reference: { sessionId: event.sessionId, inputId: event.inputId, turnId: event.turnId, jobId: event.jobId },
      cause: "execution_progress",
      ...(reconnect === undefined ? {} : { reconnect }),
      ...(completedInvocationId === undefined ? {} : { completedInvocationId })
    })
  }

  readonly observeQueueChange = (reference: import("./types-conversation-operation.js").WanexAppConversationOperationReference): void => {
    if (this.disposed) return
    this.sequence += 1
    this.emit({kind:"wanex-app.conversation.operation-invalidated",sequence:this.sequence,at:Date.now(),reference,cause:"queue_changed"})
  }

  readonly observeSessionTurnLifecycle: RuntimeHostSessionTurnLifecycleObserver = (
    signal
  ) => {
    if (this.disposed) {
      return
    }
    this.sequence += 1
    this.invocationByInput.delete(signal.reference.inputId)
    this.emit({
      kind: "wanex-app.conversation.operation-invalidated",
      sequence: this.sequence,
      at: Date.now(),
      reference: signal.reference,
      cause: signal.phase === "suspended"
        ? "execution_suspended"
        : "execution_settled"
    })
  }

  readonly observeGoalInvalidation = (signal: {
    readonly objectiveId: string
    readonly sessionId: string
    readonly cause: WanexAppGoalEventCause
  }): void => {
    if (this.disposed) {
      return
    }
    this.sequence += 1
    this.emitGoal({
      kind: "wanex-app.goal.invalidated",
      sequence: this.sequence,
      at: Date.now(),
      ...signal
    })
  }

  private emit(event: WanexAppConversationEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        // Presentation listeners cannot affect provider execution.
      }
    }
  }

  private emitGoal(event: WanexAppGoalEvent): void {
    for (const listener of this.goalListeners) {
      try {
        listener(event)
      } catch {
        // Presentation listeners cannot affect durable Goal coordination.
      }
    }
  }

  subscribeConversationEvents(
    listener: WanexAppConversationEventListener
  ): WanexAppConversationEventUnsubscribe {
    if (this.disposed) {
      return () => {}
    }
    this.listeners.add(listener)
    let subscribed = true
    return () => {
      if (!subscribed) {
        return
      }
      subscribed = false
      this.listeners.delete(listener)
    }
  }

  subscribeGoalEvents(
    listener: WanexAppGoalEventListener
  ): WanexAppGoalEventUnsubscribe {
    if (this.disposed) {
      return () => {}
    }
    this.goalListeners.add(listener)
    let subscribed = true
    return () => {
      if (!subscribed) {
        return
      }
      subscribed = false
      this.goalListeners.delete(listener)
    }
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.listeners.clear()
    this.goalListeners.clear()
    this.invocationByInput.clear()
  }

  private project(
    run: ProviderRunEvent
  ): WanexAppConversationEvent | undefined {
    if ((run.event.type !== "text_delta" && run.event.type !== "reasoning_delta") ||
        run.event.delta.length === 0 ||
        (run.event.type === "reasoning_delta" && run.event.visibility !== "assistant")) {
      return undefined
    }
    const text = truncateText(run.event.delta)
    this.sequence += 1
    return {
      kind: "wanex-app.conversation.assistant-part-delta",
      sequence: this.sequence,
      at: Date.now(),
      reference: {
        sessionId: run.sessionId,
        inputId: run.inputId,
        turnId: run.turnId,
        jobId: run.jobId
      },
      attemptId: run.attemptId,
      invocationId: run.invocationId,
      partType: run.event.type === "reasoning_delta" ? "reasoning" : "text",
      ...(run.event.type !== "text_delta" || run.event.outputPhase === undefined ? {} : { outputPhase: run.event.outputPhase }),
      partId: run.event.partId,
      text: text.value,
      truncated: text.truncated
    }
  }
}

function truncateText(value: string): {
  readonly value: string
  readonly truncated: boolean
} {
  if (value.length <= MAX_ASSISTANT_DELTA_CHARS) {
    return { value, truncated: false }
  }
  return {
    value: value.slice(0, MAX_ASSISTANT_DELTA_CHARS),
    truncated: true
  }
}
