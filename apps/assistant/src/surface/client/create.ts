import type {
  CancelTrackedConversationOperationResult,
  CommandCatalogReadModel,
  CommandInvocationPreview,
  CommandPortEnvelope,
  CommandPortJsonResult,
  ConversationAttachmentsReadModel,
  DismissSideQueryResult,
  ExecuteCommandResult,
  ExecutionReferenceReadResult,
  HomeReadModel,
  ModelEndpointListReadModel,
  ModelEndpointReadModel,
  OpenWorkbenchResult,
  PrepareConversationAttachmentResult,
  QueueGuidedFollowUpResult,
  MutateQueuedMessageResult,
  ReadSideQueryResult,
  ReadTrackedConversationOperationResult,
  RegenerateTrackedConversationOperationResult,
  RemoveConversationAttachmentResult,
  ResolveTrackedConversationApprovalResult,
  ResolveTrackedConversationRecoveryResult,
  SessionRow,
  SessionSearchHit,
  DeletedArchivedSession,
  ForkSessionResult,
  SessionTranscriptReadResult,
  SettingsReadModel,
  ShellStatus,
  SideQueryReadModel,
  StateSnapshot,
  SteerTrackedConversationOperationResult,
  SubmitConversationOperationResult,
  UsageSummaryReadModel,
} from "../../model.js";
import type {
  DismissPlanGenerationResult,
  ExecutePlanProposalResult,
  PlanGenerationReadModel,
  PlanProposalListReadModel,
  ReadPlanGenerationResult,
  ReadPlanProposalResult,
} from "../../plan/model.js";
import type { GoalReadModel, ReadGoalResult } from "../../goal/model.js";
import type {
  ReadTeamConversationResult,
  TeamConversationListReadModel,
  TeamConversationSummary,
  TeamParticipantReadModel,
  TeamRoundReceipt,
} from "../../team/model.js";
import type {
  CancelLocalPluginReviewResult,
  PluginManagementMutationResult,
  PluginManagementReadResult,
  RequestLocalPluginReviewResult,
} from "../../plugin-management/model.js";
import type {
  ScheduleDefinitionReadResult,
  ScheduleListReadModel,
  ScheduleMutationResult,
  ScheduleRunHistoryReadResult,
  ScheduleRunNowResult,
  ScheduleSkipNextResult,
} from "../../schedule/model.js";
import type {
  WorkspaceChangeDecisionRequest,
  WorkspaceChangeMutationRequest,
  WorkspaceChangeMutationResult,
  WorkspaceChangeReadModel,
  WorkspaceChangeReference,
  WorkspaceChangeSummary,
} from "../../workspace-review.js";
import type { WorkspaceFileSearchReadModel, WorkspaceFoldersReadModel } from "../../workspace-folders.js";
import { SURFACE_COMMANDS, type SurfaceCommand } from "../model.js";
import type { SurfaceClientTransport } from "../client-model.js";
import { createSurfaceClientEventFactory } from "../events.js";
import {
  invalidTransportResponseError,
  isSurfaceDescriptor,
  isSurfaceEvent,
  isSurfaceEventPage,
  normalizeSurfaceClientTransportFailure,
} from "../validation.js";
import type {
  SurfaceClient,
  SurfaceClientCommandEnvelope,
  SurfaceClientRequestOptions,
} from "./contracts.js";
import {
  dispatchTyped,
  invalidDescriptorResult,
  isPrevalidatedSurfaceTransport,
} from "./transport.js";

export function createSurfaceClient(transport: SurfaceClientTransport): SurfaceClient {
  const prevalidated = isPrevalidatedSurfaceTransport(transport);
  const events = createSurfaceClientEventFactory(Date.now);
  const send = <T>(
    command: SurfaceCommand,
    input: unknown,
    options: SurfaceClientRequestOptions | undefined,
  ): Promise<SurfaceClientCommandEnvelope<T>> =>
    dispatchTyped<T>({ transport, events, command, input, options });

  return {
    requestComposerPrediction: input => send(SURFACE_COMMANDS.requestComposerPrediction, input, undefined),
    cancelComposerPrediction: input => send(SURFACE_COMMANDS.cancelComposerPrediction, input, undefined),
    async descriptor() {
      try {
        const descriptor = await transport.descriptor();
        return prevalidated || isSurfaceDescriptor(descriptor)
          ? { ok: true, value: descriptor }
          : invalidDescriptorResult();
      } catch (error) {
        return {
          ok: false,
          error: normalizeSurfaceClientTransportFailure(
            error,
            "surface descriptor transport failed",
          ),
        };
      }
    },
    status: (options) => send<ShellStatus>(SURFACE_COMMANDS.status, undefined, options),
    readHome: (input, options) => send<HomeReadModel>(SURFACE_COMMANDS.readHome, input, options),
    readSettings: (options) =>
      send<SettingsReadModel>(SURFACE_COMMANDS.readSettings, undefined, options),
    selectSession: (input, options) =>
      send<StateSnapshot>(SURFACE_COMMANDS.selectSession, input, options),
    searchSessions: (input, options) =>
      send<readonly SessionSearchHit[]>(SURFACE_COMMANDS.searchSessions, input, options),
    readUsageSummary: (input, options) =>
      send<UsageSummaryReadModel>(SURFACE_COMMANDS.readUsageSummary, input, options),
    renameSession: (input, options) =>
      send<SessionRow>(SURFACE_COMMANDS.renameSession, input, options),
    archiveSession: (input, options) =>
      send<SessionRow>(SURFACE_COMMANDS.archiveSession, input, options),
    deleteArchivedSession: (input, options) =>
      send<DeletedArchivedSession>(SURFACE_COMMANDS.deleteArchivedSession, input, options),
    restoreSession: (input, options) =>
      send<SessionRow>(SURFACE_COMMANDS.restoreSession, input, options),
    forkSession: (input, options) =>
      send<ForkSessionResult>(SURFACE_COMMANDS.forkSession, input, options),
    startNewConversation: (options) =>
      send<StateSnapshot>(SURFACE_COMMANDS.startNewConversation, undefined, options),
    setLayout: (input, options) => send<StateSnapshot>(SURFACE_COMMANDS.setLayout, input, options),
    setMode: (input, options) => send<StateSnapshot>(SURFACE_COMMANDS.setMode, input, options),
    updatePreferences: (input, options) =>
      send<StateSnapshot>(SURFACE_COMMANDS.updatePreferences, input, options),
    listModelEndpoints: (options) =>
      send<ModelEndpointListReadModel>(SURFACE_COMMANDS.listModelEndpoints, undefined, options),
    readAssistantCommands: (options) =>
      send<CommandCatalogReadModel>(SURFACE_COMMANDS.readAssistantCommands, undefined, options),
    setActiveModelEndpoint: (input, options) =>
      send<ModelEndpointReadModel>(SURFACE_COMMANDS.setActiveModelEndpoint, input, options),
    setImageUnderstandingEndpoint: (input, options) =>
      send<ModelEndpointListReadModel>(
        SURFACE_COMMANDS.setImageUnderstandingEndpoint,
        input,
        options,
      ),
    dispatchAssistantCommand: (input, options) =>
      send<CommandPortEnvelope>(SURFACE_COMMANDS.dispatchAssistantCommand, input, options),
    dispatchAssistantCommandJson: (input, options) =>
      send<CommandPortJsonResult>(SURFACE_COMMANDS.dispatchAssistantCommandJson, input, options),
    previewAssistantCommandInvocation: (input, options) =>
      send<CommandInvocationPreview>(
        SURFACE_COMMANDS.previewAssistantCommandInvocation,
        input,
        options,
      ),
    executeAssistantCommand: (input, options) =>
      send<ExecuteCommandResult>(SURFACE_COMMANDS.executeAssistantCommand, input, options),
    readExecutionReference: (input, options) =>
      send<ExecutionReferenceReadResult>(SURFACE_COMMANDS.readExecutionReference, input, options),
    listSchedules: (input, options) =>
      send<ScheduleListReadModel>(SURFACE_COMMANDS.listSchedules, input, options),
    readSchedule: (input, options) =>
      send<ScheduleDefinitionReadResult>(SURFACE_COMMANDS.readSchedule, input, options),
    listScheduleRuns: (input, options) =>
      send<ScheduleRunHistoryReadResult>(SURFACE_COMMANDS.listScheduleRuns, input, options),
    runScheduleNow: (input, options) =>
      send<ScheduleRunNowResult>(SURFACE_COMMANDS.runScheduleNow, input, options),
    skipScheduleNext: (input, options) =>
      send<ScheduleSkipNextResult>(SURFACE_COMMANDS.skipScheduleNext, input, options),
    createSchedule: (input, options) =>
      send<ScheduleMutationResult>(SURFACE_COMMANDS.createSchedule, input, options),
    replaceSchedule: (input, options) =>
      send<ScheduleMutationResult>(SURFACE_COMMANDS.replaceSchedule, input, options),
    setScheduleEnabled: (input, options) =>
      send<ScheduleMutationResult>(SURFACE_COMMANDS.setScheduleEnabled, input, options),
    removeSchedule: (input, options) =>
      send<ScheduleMutationResult>(SURFACE_COMMANDS.removeSchedule, input, options),
    openWorkbench: (input, options) =>
      send<OpenWorkbenchResult>(SURFACE_COMMANDS.openWorkbench, input, options),
    readSessionTranscript: (input, options) =>
      send<SessionTranscriptReadResult>(SURFACE_COMMANDS.readSessionTranscript, input, options),
    prepareConversationAttachment: (input, options) =>
      send<PrepareConversationAttachmentResult>(
        SURFACE_COMMANDS.prepareConversationAttachment,
        input,
        options,
      ),
    readConversationAttachments: (input, options) =>
      send<ConversationAttachmentsReadModel>(
        SURFACE_COMMANDS.readConversationAttachments,
        input,
        options,
      ),
    removeConversationAttachment: (input, options) =>
      send<RemoveConversationAttachmentResult>(
        SURFACE_COMMANDS.removeConversationAttachment,
        input,
        options,
      ),
    readContextCompaction: (input, options) => send<import("../../context-compaction.js").ContextCompactionResult>(SURFACE_COMMANDS.readContextCompaction, input, options),
    compactContext: (input, options) => send<import("../../context-compaction.js").ContextCompactionResult>(SURFACE_COMMANDS.compactContext, input, options),
    cancelContextCompaction: (input, options) => send<import("../../context-compaction.js").ContextCompactionResult>(SURFACE_COMMANDS.cancelContextCompaction, input, options),
    submitConversationOperation: (input, options) =>
      send<SubmitConversationOperationResult>(
        SURFACE_COMMANDS.submitConversationOperation,
        input,
        options,
      ),
    queueGuidedFollowUp: (input, options) =>
      send<QueueGuidedFollowUpResult>(SURFACE_COMMANDS.queueGuidedFollowUp, input, options),
    mutateQueuedMessage: (input, options) =>
      send<MutateQueuedMessageResult>(SURFACE_COMMANDS.mutateQueuedMessage, input, options),
    steerTrackedConversationOperation: (input, options) =>
      send<SteerTrackedConversationOperationResult>(
        SURFACE_COMMANDS.steerTrackedConversationOperation,
        input,
        options,
      ),
    startSideQuery: (input, options) =>
      send<SideQueryReadModel>(SURFACE_COMMANDS.startSideQuery, input, options),
    readSideQuery: (input, options) =>
      send<ReadSideQueryResult>(SURFACE_COMMANDS.readSideQuery, input, options),
    cancelSideQuery: (input, options) =>
      send<SideQueryReadModel>(SURFACE_COMMANDS.cancelSideQuery, input, options),
    dismissSideQuery: (input, options) =>
      send<DismissSideQueryResult>(SURFACE_COMMANDS.dismissSideQuery, input, options),
    startPlanGeneration: (input, options) =>
      send<PlanGenerationReadModel>(SURFACE_COMMANDS.startPlanGeneration, input, options),
    readPlanGeneration: (input, options) =>
      send<ReadPlanGenerationResult>(SURFACE_COMMANDS.readPlanGeneration, input, options),
    cancelPlanGeneration: (input, options) =>
      send<PlanGenerationReadModel>(SURFACE_COMMANDS.cancelPlanGeneration, input, options),
    dismissPlanGeneration: (input, options) =>
      send<DismissPlanGenerationResult>(SURFACE_COMMANDS.dismissPlanGeneration, input, options),
    selectPlanProposal: (input, options) =>
      send<StateSnapshot>(SURFACE_COMMANDS.selectPlanProposal, input, options),
    clearPlanProposalSelection: (options) =>
      send<StateSnapshot>(SURFACE_COMMANDS.clearPlanProposalSelection, undefined, options),
    readPlanProposal: (input, options) =>
      send<ReadPlanProposalResult>(SURFACE_COMMANDS.readPlanProposal, input, options),
    listPlanProposals: (input, options) =>
      send<PlanProposalListReadModel>(SURFACE_COMMANDS.listPlanProposals, input, options),
    revisePlanProposal: (input, options) =>
      send<ReadPlanProposalResult>(SURFACE_COMMANDS.revisePlanProposal, input, options),
    decidePlanProposal: (input, options) =>
      send<ReadPlanProposalResult>(SURFACE_COMMANDS.decidePlanProposal, input, options),
    executePlanProposal: (input, options) =>
      send<ExecutePlanProposalResult>(SURFACE_COMMANDS.executePlanProposal, input, options),
    readGoal: (input, options) => send<ReadGoalResult>(SURFACE_COMMANDS.readGoal, input, options),
    startGoal: (input, options) => send<GoalReadModel>(SURFACE_COMMANDS.startGoal, input, options),
    pauseGoal: (input, options) => send<GoalReadModel>(SURFACE_COMMANDS.pauseGoal, input, options),
    resumeGoal: (input, options) =>
      send<GoalReadModel>(SURFACE_COMMANDS.resumeGoal, input, options),
    cancelGoal: (input, options) =>
      send<GoalReadModel>(SURFACE_COMMANDS.cancelGoal, input, options),
    readTrackedConversationOperation: (input, options) =>
      send<ReadTrackedConversationOperationResult>(
        SURFACE_COMMANDS.readTrackedConversationOperation,
        input,
        options,
      ),
    cancelTrackedConversationOperation: (input, options) =>
      send<CancelTrackedConversationOperationResult>(
        SURFACE_COMMANDS.cancelTrackedConversationOperation,
        input,
        options,
      ),
    regenerateTrackedConversationOperation: (input, options) =>
      send<RegenerateTrackedConversationOperationResult>(
        SURFACE_COMMANDS.regenerateTrackedConversationOperation,
        input,
        options,
      ),
    continueTrackedConversationOperation: (input, options) =>
      send<RegenerateTrackedConversationOperationResult>(
        SURFACE_COMMANDS.continueTrackedConversationOperation,
        input,
        options,
      ),
    resolveTrackedConversationRecovery: (input, options) =>
      send<ResolveTrackedConversationRecoveryResult>(
        SURFACE_COMMANDS.resolveTrackedConversationRecovery,
        input,
        options,
      ),
    answerConversationUserInput: (input, options) => send<ReadTrackedConversationOperationResult>(SURFACE_COMMANDS.answerConversationUserInput, input, options),
    resolveTrackedConversationApproval: (input, options) =>
      send<ResolveTrackedConversationApprovalResult>(
        SURFACE_COMMANDS.resolveTrackedConversationApproval,
        input,
        options,
      ),
    listTeamConversations: (input, options) =>
      send<TeamConversationListReadModel>(SURFACE_COMMANDS.listTeamConversations, input, options),
    readTeamConversation: (input, options) =>
      send<ReadTeamConversationResult>(SURFACE_COMMANDS.readTeamConversation, input, options),
    selectTeamConversation: (input, options) =>
      send<TeamConversationSummary>(SURFACE_COMMANDS.selectTeamConversation, input, options),
    readGroupFolders: (input, options) =>
      send<import("../../group-folders.js").GroupFolderPage>(SURFACE_COMMANDS.readGroupFolders, input, options),
    pickGroupFolder: (options) =>
      send<import("../../group-folders.js").PickGroupFolderResult>(
        SURFACE_COMMANDS.pickGroupFolder,
        undefined,
        options,
      ),
    linkGroupFolder: (input, options) =>
      send<import("../../group-folders.js").LinkGroupFolderResult>(
        SURFACE_COMMANDS.linkGroupFolder,
        input,
        options,
      ),
    readUsedMemory: (input, options) =>
      send<import("../../memories.js").UsedMemory>(SURFACE_COMMANDS.readUsedMemory, input, options),
    readMemories: (input, options) =>
      send<import("../../memories.js").MemoryPage>(SURFACE_COMMANDS.readMemories, input, options),
    saveMemory: (input, options) =>
      send<import("../../memories.js").MemoryMutationResult>(
        SURFACE_COMMANDS.saveMemory,
        input,
        options,
      ),
    decideMemory: (input, options) =>
      send<import("../../memories.js").MemoryMutationResult>(
        SURFACE_COMMANDS.decideMemory,
        input,
        options,
      ),
    configureMemory: (input, options) =>
      send<import("../../memories.js").MemoryMutationResult>(
        SURFACE_COMMANDS.configureMemory,
        input,
        options,
      ),
    listAssistants: (options) =>
      send<import("../../assistants.js").AssistantLibrary>(
        SURFACE_COMMANDS.listAssistants,
        undefined,
        options,
      ),
    saveAssistant: (input, options) =>
      send<import("../../assistants.js").SaveAssistantResult>(
        SURFACE_COMMANDS.saveAssistant,
        input,
        options,
      ),
    createTeamConversation: (input, options) =>
      send<TeamConversationSummary>(SURFACE_COMMANDS.createTeamConversation, input, options),
    renameTeamConversation: (input, options) =>
      send<TeamConversationSummary>(SURFACE_COMMANDS.renameTeamConversation, input, options),
    closeTeamConversation: (input, options) =>
      send<TeamConversationSummary>(SURFACE_COMMANDS.closeTeamConversation, input, options),
    addTeamParticipant: (input, options) =>
      send<TeamParticipantReadModel>(SURFACE_COMMANDS.addTeamParticipant, input, options),
    updateTeamParticipant: (input, options) =>
      send<TeamParticipantReadModel>(SURFACE_COMMANDS.updateTeamParticipant, input, options),
    setTeamCoordinator: (input, options) =>
      send<TeamConversationSummary>(SURFACE_COMMANDS.setTeamCoordinator, input, options),
    stopTeamRound: (input, options) =>
      send<TeamConversationSummary>(SURFACE_COMMANDS.stopTeamRound, input, options),
    submitTeamRound: (input, options) =>
      send<TeamRoundReceipt>(SURFACE_COMMANDS.submitTeamRound, input, options),
    readPluginManagement: (options) =>
      send<PluginManagementReadResult>(SURFACE_COMMANDS.readPluginManagement, undefined, options),
    requestLocalPluginReview: (options) =>
      send<RequestLocalPluginReviewResult>(
        SURFACE_COMMANDS.requestLocalPluginReview,
        undefined,
        options,
      ),
    approveLocalPluginReview: (input, options) =>
      send<PluginManagementMutationResult>(
        SURFACE_COMMANDS.approveLocalPluginReview,
        input,
        options,
      ),
    cancelLocalPluginReview: (input, options) =>
      send<CancelLocalPluginReviewResult>(SURFACE_COMMANDS.cancelLocalPluginReview, input, options),
    setPluginInstallState: (input, options) =>
      send<PluginManagementMutationResult>(SURFACE_COMMANDS.setPluginInstallState, input, options),
    retryPluginRefresh: (options) =>
      send<PluginManagementMutationResult>(SURFACE_COMMANDS.retryPluginRefresh, undefined, options),
    readOperationDetail: (input, options) =>
      send<import("../../operation-details.js").OperationDetailReadModel>(
        SURFACE_COMMANDS.readOperationDetail,
        input,
        options,
      ),
    readChildTaskDetail: (input, options) =>
      send<import("../../conversation/tasks.js").ReadChildTaskDetailResult>(
        SURFACE_COMMANDS.readChildTaskDetail,
        input,
        options,
      ),
    cancelChildTask: (input, options) =>
      send<import("../../conversation/tasks.js").CancelChildTaskResult>(
        SURFACE_COMMANDS.cancelChildTask,
        input,
        options,
      ),
    readWorkspaceChange: (input, options) =>
      send<WorkspaceChangeReadModel>(SURFACE_COMMANDS.readWorkspaceChange, input, options),
    decideWorkspaceChange: (input, options) =>
      send<WorkspaceChangeSummary>(SURFACE_COMMANDS.decideWorkspaceChange, input, options),
    applyWorkspaceChange: (input, options) =>
      send<WorkspaceChangeMutationResult>(SURFACE_COMMANDS.applyWorkspaceChange, input, options),
    undoWorkspaceChange: (input, options) =>
      send<WorkspaceChangeMutationResult>(SURFACE_COMMANDS.undoWorkspaceChange, input, options),
    reapplyWorkspaceChange: (input, options) =>
      send<WorkspaceChangeMutationResult>(SURFACE_COMMANDS.reapplyWorkspaceChange, input, options),
    listWorkspaceFolders: (input, options) =>
      send<WorkspaceFoldersReadModel>(SURFACE_COMMANDS.listWorkspaceFolders, input, options),
    searchWorkspaceFiles: (input, options) =>
      send<WorkspaceFileSearchReadModel>(SURFACE_COMMANDS.searchWorkspaceFiles, input, options),
    configureWorkspacePermissions: (input, options) =>
      send<WorkspaceFoldersReadModel>(
        SURFACE_COMMANDS.configureWorkspacePermissions,
        input,
        options,
      ),
    grantWorkspaceFolder: (input, options) =>
      send<WorkspaceFoldersReadModel>(SURFACE_COMMANDS.grantWorkspaceFolder, input, options),
    regrantWorkspaceFolder: (input, options) =>
      send<WorkspaceFoldersReadModel>(SURFACE_COMMANDS.regrantWorkspaceFolder, input, options),
    setWorkspaceFolderAccess: (input, options) =>
      send<WorkspaceFoldersReadModel>(SURFACE_COMMANDS.setWorkspaceFolderAccess, input, options),
    revokeWorkspaceFolder: (input, options) =>
      send<WorkspaceFoldersReadModel>(SURFACE_COMMANDS.revokeWorkspaceFolder, input, options),
    async readSurfaceEvents(request) {
      try {
        const page = await transport.readSurfaceEvents(request);
        return prevalidated || isSurfaceEventPage(page)
          ? { ok: true, ...page }
          : { ok: false, error: invalidTransportResponseError() };
      } catch (error) {
        return {
          ok: false,
          error: normalizeSurfaceClientTransportFailure(error, "surface event transport failed"),
        };
      }
    },
    subscribeSurfaceEvents(listener) {
      try {
        return transport.subscribeSurfaceEvents((event) => {
          if (!prevalidated && !isSurfaceEvent(event)) return;
          try {
            listener(event);
          } catch {
            // A listener cannot affect the shared event transport.
          }
        });
      } catch {
        return () => {};
      }
    },
  };
}
