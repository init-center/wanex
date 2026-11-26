import { parseComposerPredictionRequest } from "../composer-predictions.js";
import { parseContextCompactionRequest, parseCompactContextRequest, parseCancelContextCompactionRequest } from "../context-compaction.js";
import { record, requiredString, SurfaceValidationError } from "./input/common.js";
import { parseReadGroupFolders, parseLinkGroupFolder } from "../group-folders.js";
import {
  parseReadUsedMemoryRequest,
  parseReadMemoriesRequest,
  parseSaveMemoryRequest,
  parseDecideMemoryRequest,
  parseConfigureMemoryRequest,
} from "../memories.js";
import { parseSaveAssistantRequest } from "../assistants.js";
import { parseSurfaceStopTeamRoundRequest } from "./input/team.js";
import type { Shell } from "../model.js";
import { parseOperationDetailRequest } from "../operation-details.js";
import {
  expectSurfaceNoInput,
  parseSurfaceCommandExecutionRequest,
  parseSurfaceExecutionReferenceRequest,
  parseSurfaceCommandInvocationPreviewRequest,
  parseSurfaceCancelConversationRequest,
  parseSurfaceConversationReadRequest,
  parseSurfaceConversationRegenerateRequest,
  parseSurfaceUserInputAnswer,
  parseSurfaceConversationApprovalRequest,
  parseSurfaceConversationRecoveryRequest,
  parseSurfaceConversationSubmitRequest,
  parseSurfaceQueueGuidedFollowUpRequest,
  parseSurfaceQueueMutation,
  parseSurfaceSteerConversationRequest,
  parseSurfaceSideQueryReference,
  parseSurfaceStartSideQueryRequest,
  parseSurfaceHomeOptions,
  parseSurfaceSearchSessionsRequest,
  parseSurfaceReadUsageSummaryRequest,
  parseSurfaceJsonBody,
  parseSurfaceLayout,
  parseSurfaceMode,
  parseSurfaceOpenWorkbenchRequest,
  parseSurfaceReadSessionTranscriptRequest,
  parseSurfacePrepareConversationAttachmentRequest,
  parseSurfaceReadConversationAttachmentsRequest,
  parseSurfaceRemoveConversationAttachmentRequest,
  parseSurfacePreferencesPatch,
  parseSurfaceModelEndpointSelector,
  parseSurfaceImageUnderstandingEndpoint,
  parseSurfaceAssistantCommandRequest,
  parseSurfaceSessionSelector,
  parseSurfaceRenameSessionRequest,
  parseSurfaceArchiveSessionRequest,
  parseSurfaceRestoreSessionRequest,
  parseSurfaceDeleteArchivedSessionRequest,
  parseSurfaceForkSessionRequest,
  parseSurfaceStartPlanGenerationRequest,
  parseSurfacePlanGenerationReference,
  parseSurfaceSelectPlanProposalRequest,
  parseSurfaceReadPlanProposalRequest,
  parseSurfaceListPlanProposalsRequest,
  parseSurfaceRevisePlanProposalRequest,
  parseSurfaceDecidePlanProposalRequest,
  parseSurfaceExecutePlanProposalRequest,
  parseSurfaceReadGoalRequest,
  parseSurfaceStartGoalRequest,
  parseSurfaceChangeGoalStateRequest,
  parseSurfaceCancelGoalRequest,
  parseSurfaceListTeamConversationsRequest,
  parseSurfaceReadTeamConversationRequest,
  parseSurfaceSelectTeamConversationRequest,
  parseSurfaceCreateTeamConversationRequest,
  parseSurfaceRenameTeamConversationRequest,
  parseSurfaceCloseTeamConversationRequest,
  parseSurfaceAddTeamParticipantRequest,
  parseSurfaceUpdateTeamParticipantRequest,
  parseSurfaceSetTeamCoordinatorRequest,
  parseSurfaceSubmitTeamRoundRequest,
  parseSurfaceApproveLocalPluginReviewRequest,
  parseSurfaceCancelLocalPluginReviewRequest,
  parseSurfaceSetPluginInstallStateRequest,
  parseSurfaceListSchedulesRequest,
  parseSurfaceReadScheduleRequest,
  parseSurfaceListScheduleRunsRequest,
  parseSurfaceRunScheduleNowRequest,
  parseSurfaceSkipScheduleNextRequest,
  parseSurfaceCreateScheduleRequest,
  parseSurfaceReplaceScheduleRequest,
  parseSurfaceSetScheduleEnabledRequest,
  parseSurfaceRemoveScheduleRequest,
  parseWorkspaceChangeReference,
  parseWorkspaceChangeDecision,
  parseWorkspaceChangeMutation,
  parseListWorkspaceFolders,
  parseSearchWorkspaceFiles,
  parseConfigureWorkspacePermissions,
  parseGrantWorkspaceFolder,
  parseRegrantWorkspaceFolder,
  parseSetWorkspaceFolderAccess,
  parseRevokeWorkspaceFolder,
} from "./input.js";
import type { SurfaceCommand, SurfaceCommandRequest } from "./model.js";
import { projectModelEndpoint, projectModelEndpoints } from "../provider/readiness.js";

export async function runSurfaceCommand(
  app: Shell,
  request: SurfaceCommandRequest,
): Promise<unknown> {
  switch (request.command as SurfaceCommand) {
    case "readContextCompaction": return app.contextCompaction.read(parseContextCompactionRequest(request.input));
    case "cancelContextCompaction": return app.contextCompaction.cancel(parseCancelContextCompactionRequest(request.input));
    case "compactContext": return app.contextCompaction.compact(parseCompactContextRequest(request.input));
    case "requestComposerPrediction": return app.requestComposerPrediction(parseComposerPredictionRequest(request.input));
    case "cancelComposerPrediction": {
      const input = record(request.input, "cancel composer prediction");
      if (Object.keys(input).length !== 1 || typeof input.requestId !== "string" || input.requestId.length > 256) throw new SurfaceValidationError("Invalid prediction cancellation");
      return app.cancelComposerPrediction({ requestId: requiredString(input, "requestId") });
    }
    case "status":
      expectSurfaceNoInput(request.input, "status");
      return app.status();
    case "readHome":
      return await app.readHome(parseSurfaceHomeOptions(request.input));
    case "readSettings":
      expectSurfaceNoInput(request.input, "readSettings");
      return app.readSettings();
    case "selectSession":
      return app.selectSession(parseSurfaceSessionSelector(request.input));
    case "searchSessions":
      return await app.searchSessions(parseSurfaceSearchSessionsRequest(request.input));
    case "readUsageSummary":
      return await app.readUsageSummary(parseSurfaceReadUsageSummaryRequest(request.input));
    case "renameSession":
      return await app.renameSession(parseSurfaceRenameSessionRequest(request.input));
    case "archiveSession":
      return await app.archiveSession(parseSurfaceArchiveSessionRequest(request.input));
    case "deleteArchivedSession":
      return await app.deleteArchivedSession(parseSurfaceDeleteArchivedSessionRequest(request.input));
    case "restoreSession":
      return await app.restoreSession(parseSurfaceRestoreSessionRequest(request.input));
    case "forkSession":
      return await app.forkSession(parseSurfaceForkSessionRequest(request.input));
    case "startNewConversation":
      expectSurfaceNoInput(request.input, "startNewConversation");
      return await app.startNewConversation();
    case "setLayout":
      return app.setLayout({
        layout: parseSurfaceLayout(request.input),
      });
    case "setMode":
      return app.setMode({
        mode: parseSurfaceMode(request.input),
      });
    case "updatePreferences":
      return app.updatePreferences(parseSurfacePreferencesPatch(request.input));
    case "listModelEndpoints":
      expectSurfaceNoInput(request.input, "listModelEndpoints");
      return projectModelEndpoints(await app.modelEndpoints.listModelEndpoints());
    case "readAssistantCommands":
      expectSurfaceNoInput(request.input, "readAssistantCommands");
      return app.readAssistantCommands();
    case "setActiveModelEndpoint":
      return projectModelEndpoint(
        await app.modelEndpoints.setActiveModelEndpoint(
          parseSurfaceModelEndpointSelector(request.input),
        ),
      );
    case "setImageUnderstandingEndpoint":
      return projectModelEndpoints(
        await app.modelEndpoints.setImageUnderstandingEndpoint(
          parseSurfaceImageUnderstandingEndpoint(request.input),
        ),
      );
    case "dispatchAssistantCommand":
      return await app.dispatchAssistantCommand(parseSurfaceAssistantCommandRequest(request.input));
    case "dispatchAssistantCommandJson":
      return await app.dispatchAssistantCommandJson(parseSurfaceJsonBody(request.input));
    case "previewAssistantCommandInvocation":
      return await app.previewAssistantCommandInvocation(
        parseSurfaceCommandInvocationPreviewRequest(request.input),
      );
    case "executeAssistantCommand":
      return await app.executeAssistantCommand(parseSurfaceCommandExecutionRequest(request.input));
    case "readExecutionReference":
      return await app.readExecutionReference(parseSurfaceExecutionReferenceRequest(request.input));
    case "listSchedules":
      return await app.schedules.listDefinitions(parseSurfaceListSchedulesRequest(request.input));
    case "readSchedule":
      return await app.schedules.readDefinition(parseSurfaceReadScheduleRequest(request.input));
    case "listScheduleRuns":
      return await app.schedules.listRuns(parseSurfaceListScheduleRunsRequest(request.input));
    case "runScheduleNow":
      return await app.schedules.runNow(parseSurfaceRunScheduleNowRequest(request.input));
    case "skipScheduleNext":
      return await app.schedules.skipNext(parseSurfaceSkipScheduleNextRequest(request.input));
    case "createSchedule":
      return await app.schedules.createDefinition(parseSurfaceCreateScheduleRequest(request.input));
    case "replaceSchedule":
      return await app.schedules.replaceDefinition(
        parseSurfaceReplaceScheduleRequest(request.input),
      );
    case "setScheduleEnabled":
      return await app.schedules.setEnabled(parseSurfaceSetScheduleEnabledRequest(request.input));
    case "removeSchedule":
      return await app.schedules.removeDefinition(parseSurfaceRemoveScheduleRequest(request.input));
    case "openWorkbench":
      return await app.openWorkbench(parseSurfaceOpenWorkbenchRequest(request.input));
    case "readSessionTranscript":
      return await app.readSessionTranscript(
        parseSurfaceReadSessionTranscriptRequest(request.input),
      );
    case "prepareConversationAttachment":
      return await app.prepareConversationAttachment(
        parseSurfacePrepareConversationAttachmentRequest(request.input),
      );
    case "readConversationAttachments":
      return app.readConversationAttachments(
        parseSurfaceReadConversationAttachmentsRequest(request.input),
      );
    case "removeConversationAttachment":
      return await app.removeConversationAttachment(
        parseSurfaceRemoveConversationAttachmentRequest(request.input),
      );
    case "submitConversationOperation":
      return await app.submitConversationOperation(
        parseSurfaceConversationSubmitRequest(request.input),
      );
    case "queueGuidedFollowUp":
      return await app.queueGuidedFollowUp(
        parseSurfaceQueueGuidedFollowUpRequest(request.input, request.requestId),
      );
    case "mutateQueuedMessage":
      return app.mutateQueuedMessage(parseSurfaceQueueMutation(request.input, request.requestId));
    case "steerTrackedConversationOperation": {
      return await app.steerTrackedConversationOperation(
        parseSurfaceSteerConversationRequest(request.input, request.requestId),
      );
    }
    case "startSideQuery":
      return await app.startSideQuery(parseSurfaceStartSideQueryRequest(request.input));
    case "readSideQuery":
      return app.readSideQuery(parseSurfaceSideQueryReference(request.input, "readSideQuery"));
    case "cancelSideQuery":
      return await app.cancelSideQuery(
        parseSurfaceSideQueryReference(request.input, "cancelSideQuery"),
      );
    case "dismissSideQuery":
      return await app.dismissSideQuery(
        parseSurfaceSideQueryReference(request.input, "dismissSideQuery"),
      );
    case "startPlanGeneration":
      return await app.startPlanGeneration(parseSurfaceStartPlanGenerationRequest(request.input));
    case "readPlanGeneration":
      return app.readPlanGeneration(
        parseSurfacePlanGenerationReference(request.input, "readPlanGeneration"),
      );
    case "cancelPlanGeneration":
      return await app.cancelPlanGeneration(
        parseSurfacePlanGenerationReference(request.input, "cancelPlanGeneration"),
      );
    case "dismissPlanGeneration":
      return await app.dismissPlanGeneration(
        parseSurfacePlanGenerationReference(request.input, "dismissPlanGeneration"),
      );
    case "selectPlanProposal":
      return await app.selectPlanProposal(parseSurfaceSelectPlanProposalRequest(request.input));
    case "clearPlanProposalSelection":
      expectSurfaceNoInput(request.input, "clearPlanProposalSelection");
      return await app.clearPlanProposalSelection();
    case "readPlanProposal":
      return await app.readPlanProposal(parseSurfaceReadPlanProposalRequest(request.input));
    case "listPlanProposals":
      return await app.listPlanProposals(parseSurfaceListPlanProposalsRequest(request.input));
    case "revisePlanProposal":
      return await app.revisePlanProposal(parseSurfaceRevisePlanProposalRequest(request.input));
    case "decidePlanProposal":
      return await app.decidePlanProposal(parseSurfaceDecidePlanProposalRequest(request.input));
    case "executePlanProposal":
      return await app.executePlanProposal(parseSurfaceExecutePlanProposalRequest(request.input));
    case "readGoal":
      return await app.readGoal(parseSurfaceReadGoalRequest(request.input));
    case "startGoal":
      return await app.startGoal(parseSurfaceStartGoalRequest(request.input));
    case "pauseGoal":
      return await app.pauseGoal(parseSurfaceChangeGoalStateRequest(request.input, "pauseGoal"));
    case "resumeGoal":
      return await app.resumeGoal(parseSurfaceChangeGoalStateRequest(request.input, "resumeGoal"));
    case "cancelGoal":
      return await app.cancelGoal(parseSurfaceCancelGoalRequest(request.input));
    case "readTrackedConversationOperation":
      return await app.readTrackedConversationOperation(
        parseSurfaceConversationReadRequest(request.input),
      );
    case "cancelTrackedConversationOperation":
      return await app.cancelTrackedConversationOperation(
        parseSurfaceCancelConversationRequest(request.input),
      );
    case "regenerateTrackedConversationOperation":
      return await app.regenerateTrackedConversationOperation(
        parseSurfaceConversationRegenerateRequest(request.input, request.requestId),
      );
    case "continueTrackedConversationOperation":
      return await app.continueTrackedConversationOperation(
        parseSurfaceConversationRegenerateRequest(request.input, request.requestId),
      );
    case "resolveTrackedConversationRecovery":
      return await app.resolveTrackedConversationRecovery(
        parseSurfaceConversationRecoveryRequest(request.input),
      );
    case "answerConversationUserInput": return await app.answerConversationUserInput(parseSurfaceUserInputAnswer(request.input));
    case "resolveTrackedConversationApproval":
      return await app.resolveTrackedConversationApproval(
        parseSurfaceConversationApprovalRequest(request.input),
      );
    case "listTeamConversations":
      return await app.teamConversations.listConversations(
        parseSurfaceListTeamConversationsRequest(request.input),
      );
    case "readTeamConversation":
      return await app.teamConversations.readConversation(
        parseSurfaceReadTeamConversationRequest(request.input),
      );
    case "selectTeamConversation":
      return await app.teamConversations.selectConversation(
        parseSurfaceSelectTeamConversationRequest(request.input),
      );
    case "readGroupFolders":
      return app.groupFolders.read(parseReadGroupFolders(request.input));
    case "pickGroupFolder":
      expectSurfaceNoInput(request.input, "pickGroupFolder");
      return app.groupFolders.pick();
    case "linkGroupFolder":
      return app.groupFolders.link(parseLinkGroupFolder(request.input));
    case "readUsedMemory":
      return await app.memory.used(parseReadUsedMemoryRequest(request.input));
    case "readMemories":
      return await app.memory.read(parseReadMemoriesRequest(request.input));
    case "saveMemory":
      return await app.memory.save(parseSaveMemoryRequest(request.input));
    case "decideMemory":
      return await app.memory.decide(parseDecideMemoryRequest(request.input));
    case "configureMemory":
      return await app.memory.configure(parseConfigureMemoryRequest(request.input));
    case "listAssistants":
      expectSurfaceNoInput(request.input, "listAssistants");
      return await app.assistants.list();
    case "saveAssistant":
      return await app.assistants.save(parseSaveAssistantRequest(request.input));
    case "createTeamConversation":
      return await app.teamConversations.createConversation(
        parseSurfaceCreateTeamConversationRequest(request.input),
      );
    case "renameTeamConversation":
      return await app.teamConversations.renameConversation(
        parseSurfaceRenameTeamConversationRequest(request.input),
      );
    case "closeTeamConversation":
      return await app.teamConversations.closeConversation(
        parseSurfaceCloseTeamConversationRequest(request.input),
      );
    case "addTeamParticipant":
      return await app.teamConversations.addParticipant(
        parseSurfaceAddTeamParticipantRequest(request.input),
      );
    case "updateTeamParticipant":
      return await app.teamConversations.updateParticipant(
        parseSurfaceUpdateTeamParticipantRequest(request.input),
      );
    case "setTeamCoordinator":
      return await app.teamConversations.setCoordinator(
        parseSurfaceSetTeamCoordinatorRequest(request.input),
      );
    case "stopTeamRound":
      return await app.teamConversations.stopRound(parseSurfaceStopTeamRoundRequest(request.input));
    case "submitTeamRound":
      return await app.teamConversations.submitRound(
        parseSurfaceSubmitTeamRoundRequest(request.input),
      );
    case "readPluginManagement":
      expectSurfaceNoInput(request.input, "readPluginManagement");
      return await app.pluginManagement.read();
    case "requestLocalPluginReview":
      expectSurfaceNoInput(request.input, "requestLocalPluginReview");
      return await app.pluginManagement.requestLocalReview();
    case "approveLocalPluginReview":
      return await app.pluginManagement.approveLocalReview(
        parseSurfaceApproveLocalPluginReviewRequest(request.input),
      );
    case "cancelLocalPluginReview":
      return await app.pluginManagement.cancelLocalReview(
        parseSurfaceCancelLocalPluginReviewRequest(request.input),
      );
    case "setPluginInstallState":
      return await app.pluginManagement.setInstallState(
        parseSurfaceSetPluginInstallStateRequest(request.input),
      );
    case "retryPluginRefresh":
      expectSurfaceNoInput(request.input, "retryPluginRefresh");
      return await app.pluginManagement.retryRefresh();
    case "readOperationDetail":
      if (app.operationDetails === undefined) throw new Error("operation details are unavailable");
      return await app.operationDetails.readDetail(parseOperationDetailRequest(request.input));
    case "readChildTaskDetail":
      return await app.readChildTaskDetail(parseReadChildTaskDetailInput(request.input));
    case "cancelChildTask":
      return await app.cancelChildTask(parseCancelChildTaskInput(request.input));
    case "readWorkspaceChange":
      if (app.workspaceReview === undefined) throw new Error("workspace review is unavailable");
      return await app.workspaceReview.readChange(parseWorkspaceChangeReference(request.input));
    case "decideWorkspaceChange":
      if (app.workspaceReview === undefined) throw new Error("workspace review is unavailable");
      return await app.workspaceReview.decideChange(parseWorkspaceChangeDecision(request.input));
    case "applyWorkspaceChange":
      if (app.workspaceReview === undefined) throw new Error("workspace review is unavailable");
      return await app.workspaceReview.applyChange(parseWorkspaceChangeMutation(request.input));
    case "undoWorkspaceChange":
      if (app.workspaceReview === undefined) throw new Error("workspace review is unavailable");
      return await app.workspaceReview.undoChange(parseWorkspaceChangeMutation(request.input));
    case "reapplyWorkspaceChange":
      if (app.workspaceReview === undefined) throw new Error("workspace review is unavailable");
      return await app.workspaceReview.reapplyChange(parseWorkspaceChangeMutation(request.input));
    case "listWorkspaceFolders":
      return await app.workspaceFolders.listWorkspaceFolders(
        parseListWorkspaceFolders(request.input),
      );
    case "searchWorkspaceFiles":
      return await app.workspaceFolders.searchWorkspaceFiles(
        parseSearchWorkspaceFiles(request.input),
      );
    case "configureWorkspacePermissions":
      return await app.workspaceFolders.configureWorkspacePermissions(
        parseConfigureWorkspacePermissions(request.input),
      );
    case "grantWorkspaceFolder":
      return await app.workspaceFolders.grantWorkspaceFolder(
        parseGrantWorkspaceFolder(request.input),
      );
    case "regrantWorkspaceFolder":
      return await app.workspaceFolders.regrantWorkspaceFolder(
        parseRegrantWorkspaceFolder(request.input),
      );
    case "setWorkspaceFolderAccess":
      return await app.workspaceFolders.setWorkspaceFolderAccess(
        parseSetWorkspaceFolderAccess(request.input),
      );
    case "revokeWorkspaceFolder":
      return await app.workspaceFolders.revokeWorkspaceFolder(
        parseRevokeWorkspaceFolder(request.input),
      );
  }
}


function parseReadChildTaskDetailInput(
  input: unknown,
): import("../conversation/tasks.js").ReadChildTaskDetailRequest {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new SurfaceValidationError("readChildTaskDetail input must be an object");
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "sessionId" && key !== "taskId") {
      throw new SurfaceValidationError(`unexpected field in readChildTaskDetail: ${key}`);
    }
  }
  if (typeof record.sessionId !== "string" || !record.sessionId.trim() || record.sessionId.length > 256) {
    throw new SurfaceValidationError("readChildTaskDetail.sessionId must be a non-empty string");
  }
  if (typeof record.taskId !== "string" || !/^[a-f0-9]{1,128}$/iu.test(record.taskId)) {
    throw new SurfaceValidationError("readChildTaskDetail.taskId must be a valid task id");
  }
  return { sessionId: record.sessionId.trim(), taskId: record.taskId };
}

function parseCancelChildTaskInput(
  input: unknown,
): import("../conversation/tasks.js").CancelChildTaskRequest {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new SurfaceValidationError("cancelChildTask input must be an object");
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "sessionId" && key !== "taskId" && key !== "reason") {
      throw new SurfaceValidationError(`unexpected field in cancelChildTask: ${key}`);
    }
  }
  if (typeof record.sessionId !== "string" || !record.sessionId.trim() || record.sessionId.length > 256) {
    throw new SurfaceValidationError("cancelChildTask.sessionId must be a non-empty string");
  }
  if (typeof record.taskId !== "string" || !/^[a-f0-9]{1,128}$/iu.test(record.taskId)) {
    throw new SurfaceValidationError("cancelChildTask.taskId must be a valid task id");
  }
  if (record.reason !== undefined && (typeof record.reason !== "string" || record.reason.length > 500)) {
    throw new SurfaceValidationError("cancelChildTask.reason must be a string up to 500 chars");
  }
  return {
    sessionId: record.sessionId.trim(),
    taskId: record.taskId,
    ...(record.reason === undefined ? {} : { reason: record.reason }),
  };
}
