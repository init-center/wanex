import { dispatchTypedAction, type DispatchedAction } from "./actions/dispatch.js"
import { operationStatusAfterAction } from "./actions/status.js"
import {
  nextCommandExecutionAfterAction,
  nextCommandPreviewAfterAction,
  nextConversationAfterAction,
  nextExecutionActivityAfterAction,
  nextPlanAfterAction,
  nextSideQueryAfterAction,
  nextWorkbenchAfterAction
} from "./actions/transition.js"
import type {
  CreateSurfaceOptions,
  Action,
  ActionDispatchOptions,
  CommandPreviewViewModel,
  CommandExecutionViewModel,
  ConversationViewModel,
  ExecutionActivityViewModel,
  OperationStatusViewModel,
  PlanViewModel,
  SideQueryViewModel,
  WorkbenchViewModel
} from "./model.js"

export type { DispatchedAction } from "./actions/dispatch.js"
export type { SurfaceEnvelopeLike } from "./actions/model.js"
export {
  failedOperationStatus,
  isFailedActionResult,
  withActionDiagnostic
} from "./actions/status.js"

export interface SurfaceActionTransition {
  readonly dispatched: DispatchedAction
  readonly operationStatus: OperationStatusViewModel
  readonly commandPreview: CommandPreviewViewModel
  readonly commandExecution: CommandExecutionViewModel
  readonly executionActivity: ExecutionActivityViewModel
  readonly conversation: ConversationViewModel
  readonly sideQuery: SideQueryViewModel
  readonly plan: PlanViewModel
  readonly workbench: WorkbenchViewModel
}

export function idleOperationStatus(): OperationStatusViewModel {
  return {
    kind: "web.operation-status",
    state: "idle",
    message: "No operation yet"
  }
}

export async function runSurfaceAction(request: {
  readonly options: CreateSurfaceOptions
  readonly action: Action
  readonly actionOptions?: ActionDispatchOptions
  readonly now: () => number
  readonly commandPreview: CommandPreviewViewModel
  readonly commandExecution: CommandExecutionViewModel
  readonly executionActivity: ExecutionActivityViewModel
  readonly conversation: ConversationViewModel
  readonly sideQuery: SideQueryViewModel
  readonly plan: PlanViewModel
  readonly workbench: WorkbenchViewModel
}): Promise<SurfaceActionTransition> {
  const dispatched = await dispatchTypedAction(
    request.options,
    request.action,
    request.actionOptions
  )
  const operationStatus = operationStatusAfterAction({
    dispatched,
    now: request.now
  })
  const executionActivity = await nextExecutionActivityAfterAction({
    client: request.options.client,
    previous: request.executionActivity,
    dispatched,
    updatedAt: operationStatus.updatedAt ?? request.now()
  })
  return {
    dispatched,
    operationStatus,
    conversation: nextConversationAfterAction({
      previous: request.conversation,
      action: request.action,
      dispatched
    }),
    sideQuery: nextSideQueryAfterAction({
      previous: request.sideQuery,
      dispatched
    }),
    plan: nextPlanAfterAction({
      previous: request.plan,
      dispatched
    }),
    workbench: nextWorkbenchAfterAction({
      previous: request.workbench,
      action: request.action,
      dispatched
    }),
    commandPreview: nextCommandPreviewAfterAction({
      previous: request.commandPreview,
      dispatched,
      updatedAt: operationStatus.updatedAt ?? request.now()
    }),
    commandExecution: nextCommandExecutionAfterAction({
      previous: request.commandExecution,
      dispatched,
      updatedAt: operationStatus.updatedAt ?? request.now()
    }),
    executionActivity
  }
}
