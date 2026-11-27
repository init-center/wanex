import type { DispatchedAction } from "../actions/dispatch.js"
import type { WorkspaceChangeActionOutput } from "../model/view.js"

export function projectWorkspaceChangeActionOutput(
  dispatched: DispatchedAction,
): WorkspaceChangeActionOutput | undefined {
  if (!dispatched.envelope.ok) return undefined
  switch (dispatched.action) {
    case "read-workspace-change":
    case "decide-workspace-change":
      return {
        kind: "web.workspace-change-action",
        action: dispatched.action,
        result: dispatched.envelope.value,
      }
    case "apply-workspace-change":
    case "undo-workspace-change":
    case "reapply-workspace-change":
      return {
        kind: "web.workspace-change-action",
        action: dispatched.action,
        result: dispatched.envelope.value,
      }
    default:
      return undefined
  }
}
