import {
  firstJobReference,
  projectExecutionActivityFromResult
} from "../execution/projection.js"
import { projectCommandExecutionFromResult } from "../commands/execution/projection.js"
import { projectCommandPreviewFromResult } from "../commands/preview/projection.js"
import {
  idleWorkbench,
  projectWorkbenchFromResult
} from "../workflows/workbench.js"
import {
  idleConversation,
  prependConversationHistory,
  projectConversationFromResult
} from "../conversation/projection.js"
import { projectSideQueryFromResult } from "../workflows/side-query.js"
import { projectPlanFromResult } from "../workflows/plan.js"
import type {
  Action,
  CreateSurfaceOptions,
  CommandExecutionViewModel,
  CommandPreviewViewModel,
  ConversationViewModel,
  ExecutionActivityViewModel,
  PlanViewModel,
  SideQueryViewModel,
  WorkbenchViewModel
} from "../model.js"
import type { DispatchedAction } from "./dispatch.js"
import { conversationSourceFromDispatched } from "./guards.js"

export async function nextExecutionActivityAfterAction(request: {
  readonly client: CreateSurfaceOptions["client"]
  readonly previous: ExecutionActivityViewModel
  readonly dispatched: DispatchedAction
  readonly updatedAt: number
}): Promise<ExecutionActivityViewModel> {
  const { dispatched } = request
  if (dispatched.action === "refresh-execution" && dispatched.envelope.ok) {
    return projectExecutionActivityFromResult(
      dispatched.envelope.value,
      request.updatedAt
    )
  }
  if (
    dispatched.action !== "execute-command" ||
    !dispatched.envelope.ok ||
    dispatched.envelope.value.kind === "rejected"
  ) {
    return request.previous
  }
  const reference = firstJobReference(
    dispatched.envelope.value.summary.references
  )
  if (reference === undefined) {
    return request.previous
  }
  const response = await request.client.readExecutionReference(reference)
  if (!response.ok) {
    return {
      kind: "web.execution-activity",
      state: "unavailable",
      message: response.error.message,
      reference,
      refreshedAt: request.updatedAt
    }
  }
  return projectExecutionActivityFromResult(
    response.value,
    request.updatedAt
  )
}

export function nextCommandExecutionAfterAction(request: {
  readonly previous: CommandExecutionViewModel
  readonly dispatched: DispatchedAction
  readonly updatedAt: number
}): CommandExecutionViewModel {
  if (request.dispatched.action === "execute-command" && request.dispatched.envelope.ok) {
    return projectCommandExecutionFromResult(
      request.dispatched.envelope.value,
      request.updatedAt
    )
  }
  return request.previous
}

export function nextWorkbenchAfterAction(request: {
  readonly previous: WorkbenchViewModel
  readonly action: Action
  readonly dispatched: DispatchedAction
}): WorkbenchViewModel {
  const { dispatched } = request
  if (!dispatched.envelope.ok) return request.previous
  if (dispatched.action === "open-workbench") {
    return projectWorkbenchFromResult(dispatched.envelope.value)
  }
  if (request.action.type === "select-session") {
    return idleWorkbench(request.action.sessionId)
  }
  if (
    dispatched.action === "fork-session" &&
    dispatched.envelope.value.kind === "assistant.session.forked"
  ) {
    return idleWorkbench(dispatched.envelope.value.session.sessionId)
  }
  if (
    request.action.type === "archive-session" &&
    request.previous.sessionId === request.action.input.sessionId
  ) {
    return idleWorkbench(undefined)
  }
  if (dispatched.action === "start-new-conversation") {
    return idleWorkbench(undefined)
  }
  return request.previous
}

export function nextConversationAfterAction(request: {
  readonly previous: ConversationViewModel
  readonly action: Action
  readonly dispatched: DispatchedAction
}): ConversationViewModel {
  const { dispatched } = request
  if (!dispatched.envelope.ok) return request.previous
  if (dispatched.action === "load-earlier-history") {
    return prependConversationHistory(request.previous, dispatched.envelope.value)
  }
  if (
    dispatched.action === "execute-plan-proposal" &&
    dispatched.envelope.value.kind === "assistant.plan-execution.submitted"
  ) {
    return projectConversationFromResult(
      dispatched.envelope.value.operation,
      request.previous
    )
  }
  const conversationSource = conversationSourceFromDispatched(dispatched)
  if (conversationSource !== undefined) {
    return projectConversationFromResult(conversationSource, request.previous)
  }
  if (request.action.type === "select-session") {
    return idleConversation(request.action.sessionId)
  }
  if (
    dispatched.action === "fork-session" &&
    dispatched.envelope.value.kind === "assistant.session.forked"
  ) {
    return idleConversation(dispatched.envelope.value.session.sessionId)
  }
  if (
    request.action.type === "archive-session" &&
    request.previous.sessionId === request.action.input.sessionId
  ) {
    return idleConversation(undefined)
  }
  if (dispatched.action === "start-new-conversation") {
    return idleConversation(undefined)
  }
  return request.previous
}

export function nextPlanAfterAction(request: {
  readonly previous: PlanViewModel
  readonly dispatched: DispatchedAction
}): PlanViewModel {
  const { dispatched } = request
  if (!dispatched.envelope.ok) return request.previous
  switch (dispatched.action) {
    case "start-plan-generation":
    case "cancel-plan-generation":
    case "revise-plan-proposal":
    case "decide-plan-proposal":
    case "execute-plan-proposal":
      return projectPlanFromResult(dispatched.envelope.value, request.previous)
    default:
      return request.previous
  }
}

export function nextSideQueryAfterAction(request: {
  readonly previous: SideQueryViewModel
  readonly dispatched: DispatchedAction
}): SideQueryViewModel {
  const { dispatched } = request
  if (!dispatched.envelope.ok) return request.previous
  switch (dispatched.action) {
    case "start-side-query":
    case "cancel-side-query":
    case "dismiss-side-query":
      return projectSideQueryFromResult(dispatched.envelope.value, request.previous)
    default:
      return request.previous
  }
}

export function nextCommandPreviewAfterAction(request: {
  readonly previous: CommandPreviewViewModel
  readonly dispatched: DispatchedAction
  readonly updatedAt: number
}): CommandPreviewViewModel {
  if (request.dispatched.action === "preview-command" && request.dispatched.envelope.ok) {
    return projectCommandPreviewFromResult({
      preview: request.dispatched.envelope.value,
      updatedAt: request.updatedAt
    })
  }
  return request.previous
}
