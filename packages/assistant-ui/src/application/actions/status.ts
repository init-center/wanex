import type { CommandInvocationPreview } from "@wanex/assistant/surface"
import type {
  Action,
  OperationStatusViewModel,
  Snapshot,
  WorkbenchSourceResult
} from "../model.js"
import type { DispatchedAction } from "./dispatch.js"
import type { SurfaceEnvelopeLike } from "./model.js"
import { conversationResult, conversationSourceFromDispatched } from "./guards.js"

export function failedOperationStatus(request: {
  readonly action: Action["type"]
  readonly message: string
  readonly updatedAt: number
}): OperationStatusViewModel {
  return {
    kind: "web.operation-status",
    state: "failed",
    action: request.action,
    message: request.message,
    updatedAt: request.updatedAt
  }
}

export function isFailedActionResult(
  value: SurfaceEnvelopeLike
): value is SurfaceEnvelopeLike & {
  readonly ok: false
  readonly error: {
    readonly message: string
  }
} {
  return value.ok === false && value.error !== undefined
}

export function withActionDiagnostic(
  snapshot: Snapshot,
  message: string
): Snapshot {
  const diagnostics = [
    ...snapshot.diagnostics,
    {
      code: "web.action_failed" as const,
      severity: "error" as const,
      message
    }
  ]
  return {
    ...snapshot,
    diagnostics,
    view: {
      ...snapshot.view,
      diagnostics
    }
  }
}

export function operationStatusAfterAction(request: {
  readonly dispatched: DispatchedAction
  readonly now: () => number
}): OperationStatusViewModel {
  const updatedAt = request.now()
  const { dispatched } = request
  if (!dispatched.envelope.ok) {
    return failedOperationStatus({
      action: dispatched.action,
      message: dispatched.envelope.error.message,
      updatedAt
    })
  }
  switch (dispatched.action) {
    case "read-plugin-management":
    case "request-local-plugin-review":
    case "approve-local-plugin-review":
    case "cancel-local-plugin-review":
    case "set-plugin-install-state":
    case "retry-plugin-refresh": {
      const value = dispatched.envelope.value
      if (value.kind === "plugin.management.rejected") {
        return blockedOperationStatus({
          action: dispatched.action,
          message: value.message,
          updatedAt
        })
      }
      return succeededOperationStatus(dispatched.action, updatedAt)
    }
    case "read-schedule":
    case "list-schedule-runs":
    case "run-schedule-now":
    case "skip-schedule-next":
    case "load-more-schedules":
    case "create-schedule":
    case "replace-schedule":
    case "set-schedule-enabled":
    case "remove-schedule": {
      const value = dispatched.envelope.value
      if (
        value.kind === "assistant.schedule.conflict" ||
        value.kind === "assistant.schedule.rejected"
      ) {
        return blockedOperationStatus({
          action: dispatched.action,
          message: value.message,
          updatedAt
        })
      }
      return succeededOperationStatus(dispatched.action, updatedAt)
    }
    case "open-workbench":
      return workbenchOperationStatus({
        action: dispatched.action,
        result: dispatched.envelope.value,
        updatedAt
      })
    case "preview-command":
      return commandPreviewOperationStatus({
        action: dispatched.action,
        preview: dispatched.envelope.value,
        updatedAt
      })
    case "execute-command":
      return dispatched.envelope.value.kind === "rejected"
        ? blockedOperationStatus({
            action: dispatched.action,
            message: dispatched.envelope.value.message,
            updatedAt
          })
        : succeededOperationStatus(dispatched.action, updatedAt)
    default: {
      const conversationSource = conversationSourceFromDispatched(dispatched)
      if (conversationSource !== undefined) {
        if (
          conversationSource.kind === "assistant.conversation-queue.mutated" &&
          conversationSource.status !== "applied"
        ) {
          return blockedOperationStatus({
            action: dispatched.action,
            updatedAt,
            message: `Queued message could not be changed: ${conversationSource.status.replaceAll("_", " ")}`
          })
        }
        if (
          conversationSource.kind === "assistant.conversation-operation.cancel" &&
          conversationSource.status === "target_changed"
        ) {
          return blockedOperationStatus({
            action: dispatched.action,
            updatedAt,
            message: "The response has changed; stop was not applied to the next response"
          })
        }
        const result = conversationResult(conversationSource)
        if (result.kind === "assistant.conversation-operation.rejected") {
          return blockedOperationStatus({
            action: dispatched.action,
            message: result.message,
            updatedAt
          })
        }
      }
      return succeededOperationStatus(dispatched.action, updatedAt)
    }
  }
}

function commandPreviewOperationStatus(request: {
  readonly action: Action["type"]
  readonly preview: CommandInvocationPreview
  readonly updatedAt: number
}): OperationStatusViewModel {
  if (request.preview.kind === "rejected") {
    return blockedOperationStatus({
      action: request.action,
      message: request.preview.message,
      updatedAt: request.updatedAt
    })
  }
  return succeededOperationStatus(request.action, request.updatedAt)
}

function workbenchOperationStatus(request: {
  readonly action: Action["type"]
  readonly result: WorkbenchSourceResult
  readonly updatedAt: number
}): OperationStatusViewModel {
  switch (request.result.kind) {
    case "assistant.workbench.no-session":
      return blockedOperationStatus({
        action: request.action,
        message: request.result.message,
        updatedAt: request.updatedAt
      })
    case "assistant.workbench.failed":
      if (request.result.error.category === "validation") {
        return blockedOperationStatus({
          action: request.action,
          message: request.result.error.message,
          updatedAt: request.updatedAt
        })
      }
      return failedOperationStatus({
        action: request.action,
        message: request.result.error.message,
        updatedAt: request.updatedAt
      })
    default:
      return succeededOperationStatus(request.action, request.updatedAt)
  }
}

function succeededOperationStatus(
  action: Action["type"],
  updatedAt: number
): OperationStatusViewModel {
  return {
    kind: "web.operation-status",
    state: "succeeded",
    action,
    message: `${action} completed`,
    updatedAt
  }
}

function blockedOperationStatus(request: {
  readonly action: Action["type"]
  readonly message: string
  readonly updatedAt: number
}): OperationStatusViewModel {
  return {
    kind: "web.operation-status",
    state: "blocked",
    action: request.action,
    message: request.message,
    updatedAt: request.updatedAt
  }
}
