import type { WanexAppConversationOperationReference } from "./types-conversation-operation.js"

export interface WanexAppEvents {
  subscribeConversationEvents(
    listener: WanexAppConversationEventListener
  ): WanexAppConversationEventUnsubscribe
  subscribeGoalEvents(
    listener: WanexAppGoalEventListener
  ): WanexAppGoalEventUnsubscribe
}

export type WanexAppConversationEventListener = (
  event: WanexAppConversationEvent
) => void

export type WanexAppConversationEventUnsubscribe = () => void

export type WanexAppGoalEventListener = (event: WanexAppGoalEvent) => void

export type WanexAppGoalEventUnsubscribe = () => void

export type WanexAppGoalEventCause =
  | "created"
  | "paused"
  | "resumed"
  | "attempt_admitted"
  | "attempt_reviewed"
  | "cancel_requested"
  | "cancelled"
  | "recovery_parked"
  | "limit_reached"

export interface WanexAppGoalEvent {
  readonly kind: "wanex-app.goal.invalidated"
  readonly sequence: number
  readonly at: number
  readonly objectiveId: string
  readonly sessionId: string
  readonly cause: WanexAppGoalEventCause
}

export interface WanexAppConversationAssistantPartDeltaEvent {
  readonly outputPhase?: import("@wanex/protocol").AssistantOutputPhase
  readonly kind: "wanex-app.conversation.assistant-part-delta"
  readonly sequence: number
  readonly at: number
  readonly reference: WanexAppConversationOperationReference
  readonly attemptId: string
  readonly invocationId: string
  readonly partType: "text" | "reasoning"
  readonly partId: string
  readonly text: string
  readonly truncated: boolean
}

export interface WanexAppConversationOperationInvalidatedEvent {
  readonly kind: "wanex-app.conversation.operation-invalidated"
  readonly sequence: number
  readonly at: number
  readonly reference: WanexAppConversationOperationReference
  readonly cause:
    | "execution_settled"
    | "execution_suspended"
    | "execution_progress"
    | "queue_changed"
  readonly reconnect?: { readonly attemptId: string; readonly retryCount: number; readonly maxRetries: number }
  readonly completedInvocationId?: string
}

export type WanexAppConversationEvent =
  | WanexAppConversationAssistantPartDeltaEvent
  | WanexAppConversationOperationInvalidatedEvent
