import type { ConversationSourceResult } from "../model.js"
import type { DispatchedAction } from "./dispatch.js"

export function conversationSourceFromDispatched(
  dispatched: DispatchedAction
): ConversationSourceResult | undefined {
  if (!dispatched.envelope.ok) return undefined
  switch (dispatched.action) {
    case "read-team-execution":
    case "edit-conversation":
    case "submit-conversation":
    case "queue-guided-follow-up":
    case "mutate-queued-message":
    case "steer-current-response":
    case "refresh-conversation":
    case "cancel-conversation":
    case "continue-conversation":
    case "regenerate-conversation":
    case "resolve-conversation-recovery":
    case "answer-conversation-question":
    case "resolve-conversation-approval":
      return dispatched.envelope.value
    default:
      return undefined
  }
}

export function conversationResult(
  result: ConversationSourceResult
): Exclude<
  ConversationSourceResult,
  {
    readonly kind:
      | "assistant.conversation-operation.cancel"
      | "assistant.conversation-approval.resolved"
      | "assistant.conversation-recovery.resolved"
      | "assistant.conversation-queue.mutated"
  }
> {
  if (result.kind === "assistant.conversation-queue.mutated") return result.conversation
  return result.kind === "assistant.conversation-operation.cancel" ||
    result.kind === "assistant.conversation-approval.resolved" ||
    result.kind === "assistant.conversation-recovery.resolved"
    ? result.operation
    : result
}
