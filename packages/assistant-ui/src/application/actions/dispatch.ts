import type { CreateSurfaceOptions, Action, ActionDispatchOptions } from "../model.js"
import type { SurfaceEnvelopeLike } from "./model.js"

export async function dispatchTypedAction(
  options: CreateSurfaceOptions,
  action: Action,
  actionOptions: ActionDispatchOptions | undefined
) {
  const requestOptions = actionOptions?.requestId === undefined
    ? undefined
    : { requestId: actionOptions.requestId }
  switch (action.type) {
    case "read-context-compaction":
      return { action: action.type, envelope: await options.client.readContextCompaction(action.input, requestOptions) } as const
    case "compact-context":
      return { action: action.type, envelope: await options.client.compactContext(action.input, requestOptions) } as const
    case "cancel-context-compaction":
      return { action: action.type, envelope: await options.client.cancelContextCompaction(action.input, requestOptions) } as const
    case "read-team-execution":
      return { action: action.type, envelope: await options.client.readTrackedConversationOperation(action.input, requestOptions) } as const
    case "read-group-folders":
      return { action: action.type, envelope: await options.client.readGroupFolders(action.input, requestOptions) } as const
    case "pick-group-folder":
      return { action: action.type, envelope: await options.client.pickGroupFolder(requestOptions) } as const
    case "link-group-folder":
      return { action: action.type, envelope: await options.client.linkGroupFolder(action.input, requestOptions) } as const
    case "read-used-memory":
      return { action: action.type, envelope: await options.client.readUsedMemory(action.input, requestOptions) } as const
    case "read-memories":
      return { action: action.type, envelope: await options.client.readMemories(action.input, requestOptions) } as const
    case "save-memory":
      return { action: action.type, envelope: await options.client.saveMemory(action.input, requestOptions) } as const
    case "decide-memory":
      return { action: action.type, envelope: await options.client.decideMemory(action.input, requestOptions) } as const
    case "configure-memory":
      return { action: action.type, envelope: await options.client.configureMemory(action.input, requestOptions) } as const
    case "list-assistants":
      return { action: action.type, envelope: await options.client.listAssistants(requestOptions) } as const
    case "save-assistant":
      return { action: action.type, envelope: await options.client.saveAssistant(action.input, requestOptions) } as const
    case "read-operation-detail":
      return { action: action.type, envelope: await options.client.readOperationDetail(action.input, requestOptions) } as const
    case "read-child-task-detail":
      return { action: action.type, envelope: await options.client.readChildTaskDetail(action.input, requestOptions) } as const
    case "cancel-child-task":
      return { action: action.type, envelope: await options.client.cancelChildTask(action.input, requestOptions) } as const
    case "refresh":
      return { action: action.type, envelope: await options.client.status(requestOptions) } as const
    case "start-new-conversation":
      return { action: action.type, envelope: await options.client.startNewConversation(requestOptions) } as const
    case "select-session":
      return { action: action.type, envelope: await options.client.selectSession({ sessionId: action.sessionId }, requestOptions) } as const
    case "rename-session":
      return { action: action.type, envelope: await options.client.renameSession(action.input, requestOptions) } as const
    case "archive-session":
      return { action: action.type, envelope: await options.client.archiveSession(action.input, requestOptions) } as const
    case "delete-archived-session":
      return { action: action.type, envelope: await options.client.deleteArchivedSession(action.input, requestOptions) } as const
    case "restore-session":
      return { action: action.type, envelope: await options.client.restoreSession(action.input, requestOptions) } as const
    case "fork-session":
      return { action: action.type, envelope: await options.client.forkSession(action.input, requestOptions) } as const
    case "set-layout":
      return { action: action.type, envelope: await options.client.setLayout(action.input, requestOptions) } as const
    case "set-mode":
      return { action: action.type, envelope: await options.client.setMode(action.input, requestOptions) } as const
    case "update-preferences":
      return { action: action.type, envelope: await options.client.updatePreferences(action.input, requestOptions) } as const
    case "set-active-model-endpoint":
      return { action: action.type, envelope: await options.client.setActiveModelEndpoint(action.input, requestOptions) } as const
    case "set-image-understanding-endpoint":
      return { action: action.type, envelope: await options.client.setImageUnderstandingEndpoint(action.input, requestOptions) } as const
    case "preview-command":
      return { action: action.type, envelope: await options.client.previewAssistantCommandInvocation(action.input, requestOptions) } as const
    case "execute-command":
      return { action: action.type, envelope: await options.client.executeAssistantCommand(action.input, requestOptions) } as const
    case "read-schedule":
      return { action: action.type, envelope: await options.client.readSchedule(action.input, requestOptions) } as const
    case "list-schedule-runs":
      return { action: action.type, envelope: await options.client.listScheduleRuns(action.input, requestOptions) } as const
    case "run-schedule-now":
      return { action: action.type, envelope: await options.client.runScheduleNow(action.input, requestOptions) } as const
    case "skip-schedule-next":
      return { action: action.type, envelope: await options.client.skipScheduleNext(action.input, requestOptions) } as const
    case "load-more-schedules":
      return { action: action.type, envelope: await options.client.listSchedules(action.input, requestOptions) } as const
    case "create-schedule":
      return { action: action.type, envelope: await options.client.createSchedule(action.input, requestOptions) } as const
    case "replace-schedule":
      return { action: action.type, envelope: await options.client.replaceSchedule(action.input, requestOptions) } as const
    case "set-schedule-enabled":
      return { action: action.type, envelope: await options.client.setScheduleEnabled(action.input, requestOptions) } as const
    case "remove-schedule":
      return { action: action.type, envelope: await options.client.removeSchedule(action.input, requestOptions) } as const
    case "refresh-execution":
      return { action: action.type, envelope: await options.client.readExecutionReference(action.input, requestOptions) } as const
    case "open-workbench":
      return { action: action.type, envelope: await options.client.openWorkbench(action.input, requestOptions) } as const
    case "edit-conversation":
      if (action.input.edit === undefined || action.input.sessionId === undefined || action.input.idempotencyKey === undefined) {
        throw new Error("Editing a question requires source, session and request identities")
      }
      return { action: action.type, envelope: await options.client.submitConversationOperation(action.input, requestOptions) } as const
    case "submit-conversation":
      return { action: action.type, envelope: await options.client.submitConversationOperation(action.input, requestOptions) } as const
    case "queue-guided-follow-up":
      return {
        action: action.type,
        envelope: requestOptions === undefined
          ? ({ ok: false, error: { message: "Queue actions require a request identity" } } as const)
          : await options.client.queueGuidedFollowUp(action.input, requestOptions)
      } as const
    case "mutate-queued-message":
      return {
        action: action.type,
        envelope: requestOptions === undefined
          ? ({ ok: false, error: { message: "Queue actions require a request identity" } } as const)
          : await options.client.mutateQueuedMessage(action.input, requestOptions)
      } as const
    case "steer-current-response":
      return {
        action: action.type,
        envelope: requestOptions === undefined
          ? ({ ok: false, error: { message: "Guide current requires a trusted request identity" } } as const)
          : await options.client.steerTrackedConversationOperation(action.input, requestOptions)
      } as const
    case "start-side-query":
      return { action: action.type, envelope: await options.client.startSideQuery(action.input, requestOptions) } as const
    case "cancel-side-query":
      return { action: action.type, envelope: await options.client.cancelSideQuery(action.input, requestOptions) } as const
    case "dismiss-side-query":
      return { action: action.type, envelope: await options.client.dismissSideQuery(action.input, requestOptions) } as const
    case "start-plan-generation":
      return { action: action.type, envelope: await options.client.startPlanGeneration(action.input, requestOptions) } as const
    case "cancel-plan-generation":
      return { action: action.type, envelope: await options.client.cancelPlanGeneration(action.input, requestOptions) } as const
    case "dismiss-plan-generation":
      return { action: action.type, envelope: await options.client.dismissPlanGeneration(action.input, requestOptions) } as const
    case "revise-plan-proposal":
      return { action: action.type, envelope: await options.client.revisePlanProposal(action.input, requestOptions) } as const
    case "decide-plan-proposal":
      return { action: action.type, envelope: await options.client.decidePlanProposal(action.input, requestOptions) } as const
    case "execute-plan-proposal":
      return { action: action.type, envelope: await options.client.executePlanProposal(action.input, requestOptions) } as const
    case "start-goal":
      return { action: action.type, envelope: await options.client.startGoal(action.input, requestOptions) } as const
    case "pause-goal":
      return { action: action.type, envelope: await options.client.pauseGoal(action.input, requestOptions) } as const
    case "resume-goal":
      return { action: action.type, envelope: await options.client.resumeGoal(action.input, requestOptions) } as const
    case "cancel-goal":
      return { action: action.type, envelope: await options.client.cancelGoal(action.input, requestOptions) } as const
    case "remove-conversation-attachment":
      return { action: action.type, envelope: await options.client.removeConversationAttachment(action.input, requestOptions) } as const
    case "grant-workspace-folder":
      return { action: action.type, envelope: await options.client.grantWorkspaceFolder(action.input, requestOptions) } as const
    case "configure-workspace-permissions":
      return { action: action.type, envelope: await options.client.configureWorkspacePermissions(action.input, requestOptions) } as const
    case "regrant-workspace-folder":
      return { action: action.type, envelope: await options.client.regrantWorkspaceFolder(action.input, requestOptions) } as const
    case "set-workspace-folder-access":
      return { action: action.type, envelope: await options.client.setWorkspaceFolderAccess(action.input, requestOptions) } as const
    case "revoke-workspace-folder":
      return { action: action.type, envelope: await options.client.revokeWorkspaceFolder(action.input, requestOptions) } as const
    case "read-workspace-change":
      return { action: action.type, envelope: await options.client.readWorkspaceChange(action.input, requestOptions) } as const
    case "decide-workspace-change":
      return { action: action.type, envelope: await options.client.decideWorkspaceChange(action.input, requestOptions) } as const
    case "apply-workspace-change":
      return { action: action.type, envelope: await options.client.applyWorkspaceChange(action.input, requestOptions) } as const
    case "undo-workspace-change":
      return { action: action.type, envelope: await options.client.undoWorkspaceChange(action.input, requestOptions) } as const
    case "reapply-workspace-change":
      return { action: action.type, envelope: await options.client.reapplyWorkspaceChange(action.input, requestOptions) } as const
    case "refresh-conversation":
      return { action: action.type, envelope: await options.client.readTrackedConversationOperation(action.input, requestOptions) } as const
    case "read-replaced-history":
      return { action: action.type, envelope: await options.client.readSessionTranscript({ ...action.input, includeSuperseded: true }, requestOptions) } as const
    case "load-earlier-history":
      return { action: action.type, envelope: await options.client.readSessionTranscript(action.input, requestOptions) } as const
    case "cancel-conversation":
      return { action: action.type, envelope: await options.client.cancelTrackedConversationOperation(action.input, requestOptions) } as const
    case "continue-conversation":
      if (requestOptions === undefined) throw new Error("Continuation requires a request identity")
      return { action: action.type, envelope: await options.client.continueTrackedConversationOperation(action.input, requestOptions) } as const
    case "regenerate-conversation":
      if (requestOptions === undefined) throw new Error("Response retry requires a request identity")
      return { action: action.type, envelope: await options.client.regenerateTrackedConversationOperation(action.input, requestOptions) } as const
    case "resolve-conversation-recovery":
      return { action: action.type, envelope: await options.client.resolveTrackedConversationRecovery(action.input, requestOptions) } as const
    case "answer-conversation-question":
      return { action: action.type, envelope: await options.client.answerConversationUserInput(action.input, requestOptions) } as const
    case "resolve-conversation-approval":
      return { action: action.type, envelope: await options.client.resolveTrackedConversationApproval(action.input, requestOptions) } as const
    case "create-team-conversation":
      return { action: action.type, envelope: await options.client.createTeamConversation(action.input, requestOptions) } as const
    case "rename-team-conversation":
      return { action: action.type, envelope: await options.client.renameTeamConversation(action.input, requestOptions) } as const
    case "select-team-conversation":
      return { action: action.type, envelope: await options.client.selectTeamConversation({ conversationId: action.conversationId }, requestOptions) } as const
    case "close-team-conversation":
      return { action: action.type, envelope: await options.client.closeTeamConversation(action.input, requestOptions) } as const
    case "add-team-participant":
      return { action: action.type, envelope: await options.client.addTeamParticipant(action.input, requestOptions) } as const
    case "update-team-participant":
      return { action: action.type, envelope: await options.client.updateTeamParticipant(action.input, requestOptions) } as const
    case "set-team-coordinator":
      return { action: action.type, envelope: await options.client.setTeamCoordinator(action.input, requestOptions) } as const
    case "stop-team-round":
      return { action: action.type, envelope: await options.client.stopTeamRound(action.input, requestOptions) } as const
    case "submit-team-round":
      return { action: action.type, envelope: await options.client.submitTeamRound(action.input, requestOptions) } as const
    case "load-earlier-team-history":
      return { action: action.type, envelope: await options.client.readTeamConversation(action.input, requestOptions) } as const
    case "read-plugin-management":
      return { action: action.type, envelope: await options.client.readPluginManagement(requestOptions) } as const
    case "request-local-plugin-review":
      return { action: action.type, envelope: await options.client.requestLocalPluginReview(requestOptions) } as const
    case "approve-local-plugin-review":
      return { action: action.type, envelope: await options.client.approveLocalPluginReview(action.input, requestOptions) } as const
    case "cancel-local-plugin-review":
      return { action: action.type, envelope: await options.client.cancelLocalPluginReview(action.input, requestOptions) } as const
    case "set-plugin-install-state":
      return { action: action.type, envelope: await options.client.setPluginInstallState(action.input, requestOptions) } as const
    case "retry-plugin-refresh":
      return { action: action.type, envelope: await options.client.retryPluginRefresh(requestOptions) } as const
  }
}

export type DispatchedAction = Awaited<ReturnType<typeof dispatchTypedAction>>

export async function dispatchAction(
  options: CreateSurfaceOptions,
  action: Action,
  actionOptions: ActionDispatchOptions | undefined
): Promise<SurfaceEnvelopeLike> {
  return (await dispatchTypedAction(options, action, actionOptions)).envelope
}
