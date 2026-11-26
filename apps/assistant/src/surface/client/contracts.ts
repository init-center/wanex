import type { BackendCommandPortRequest } from "@wanex/assistant/backend";
import type { OperationDetailRequest, OperationDetailReadModel } from "../../operation-details.js";
import type {
  ArchiveSessionRequest,
  AttachmentDraft,
  CancelSideQueryRequest,
  CancelTrackedConversationOperationRequest,
  CancelTrackedConversationOperationResult,
  CommandCatalogReadModel,
  CommandInvocationPreview,
  CommandPortEnvelope,
  CommandPortJsonResult,
  ConversationAssistantPartDeltaEvent,
  ConversationAttachmentsReadModel,
  ConversationOperationReadModel,
  DismissSideQueryRequest,
  DismissSideQueryResult,
  ExecuteCommandRequest,
  ExecuteCommandResult,
  ExecutionReferenceReadResult,
  HomeOptions,
  HomeReadModel,
  ModelEndpointListReadModel,
  ModelEndpointReadModel,
  OpenWorkbenchRequest,
  OpenWorkbenchResult,
  QueuedMessageReadModel,
  PrepareConversationAttachmentRequest,
  PrepareConversationAttachmentResult,
  PreviewCommandInvocationRequest,
  QueueGuidedFollowUpRequest,
  QueueGuidedFollowUpResult,
  MutateQueuedMessageRequest,
  MutateQueuedMessageResult,
  ReadConversationAttachmentsRequest,
  ReadExecutionReferenceRequest,
  ReadSessionTranscriptRequest,
  ReadUsageSummaryRequest,
  ReadSideQueryRequest,
  ReadSideQueryResult,
  ReadTrackedConversationOperationRequest,
  ReadTrackedConversationOperationResult,
  RegenerateTrackedConversationOperationRequest,
  RegenerateTrackedConversationOperationResult,
  RemoveConversationAttachmentRequest,
  RemoveConversationAttachmentResult,
  RenameSessionRequest,
  ResolveTrackedConversationApprovalRequest,
  ResolveTrackedConversationApprovalResult,
  ResolveTrackedConversationRecoveryRequest,
  ResolveTrackedConversationRecoveryResult,
  RestoreSessionRequest,
  DeleteArchivedSessionRequest,
  DeletedArchivedSession,
  ForkSessionRequest,
  ForkSessionResult,
  SearchSessionsRequest,
  SelectSessionRequest,
  SessionRow,
  SessionSearchHit,
  SessionTranscriptReadResult,
  SetLayoutRequest,
  SetModeRequest,
  SettingsReadModel,
  ShellStatus,
  SideQueryReadModel,
  StartSideQueryRequest,
  StateSnapshot,
  SteerTrackedConversationOperationRequest,
  SteerTrackedConversationOperationResult,
  SubmitConversationOperationRequest,
  SubmitConversationOperationResult,
  UpdatePreferencesRequest,
  UsageSummaryReadModel,
  WorkspaceChangeDecisionRequest,
  WorkspaceChangeMutationRequest,
  WorkspaceChangeMutationResult,
  WorkspaceChangeReadModel,
  WorkspaceChangeReference,
  WorkspaceChangeSummary,
} from "../../model.js";
import type {
  GrantWorkspaceFolderRequest,
  ListWorkspaceFoldersRequest,
  SearchWorkspaceFilesRequest,
  RegrantWorkspaceFolderRequest,
  SetWorkspaceFolderAccessRequest,
  RevokeWorkspaceFolderRequest,
  WorkspaceFoldersReadModel,
  WorkspaceFileSearchReadModel,
} from "../../workspace-folders.js";
import type { ConfigureWorkspacePermissionsRequest } from "../../workspace-permissions.js";
import type {
  DecidePlanProposalRequest,
  DismissPlanGenerationResult,
  ExecutePlanProposalRequest,
  ExecutePlanProposalResult,
  ListPlanProposalsRequest,
  PlanGenerationReadModel,
  PlanGenerationReference,
  PlanProposalListReadModel,
  ReadPlanGenerationResult,
  ReadPlanProposalRequest,
  ReadPlanProposalResult,
  RevisePlanProposalRequest,
  SelectPlanProposalRequest,
  StartPlanGenerationRequest,
} from "../../plan/model.js";
import type {
  CancelGoalRequest,
  ChangeGoalStateRequest,
  GoalReadModel,
  ReadGoalRequest,
  ReadGoalResult,
  StartGoalRequest,
} from "../../goal/model.js";
import type {
  ReadTeamConversationResult,
  TeamConversationListReadModel,
  TeamConversationSummary,
  TeamParticipantReadModel,
  TeamRoundReceipt,
} from "../../team/model.js";
import type {
  AddTeamParticipantRequest,
  CloseTeamConversationRequest,
  CreateTeamConversationRequest,
  ListTeamConversationsRequest,
  SetTeamCoordinatorRequest,
  SubmitTeamRoundRequest,
  UpdateTeamParticipantRequest,
} from "../../team/port.js";
import type {
  ApproveLocalPluginReviewRequest,
  CancelLocalPluginReviewRequest,
  CancelLocalPluginReviewResult,
  PluginManagementMutationResult,
  PluginManagementReadResult,
  RequestLocalPluginReviewResult,
  SetPluginInstallStateRequest,
} from "../../plugin-management/model.js";
import type {
  CreateScheduleDefinitionRequest,
  ListScheduleDefinitionsRequest,
  ListScheduleRunsRequest,
  ReadScheduleDefinitionRequest,
  RemoveScheduleDefinitionRequest,
  ReplaceScheduleDefinitionRequest,
  RunScheduleNowRequest,
  SkipScheduleNextRequest,
  ScheduleDefinitionReadResult,
  ScheduleListReadModel,
  ScheduleMutationResult,
  ScheduleRunHistoryReadResult,
  ScheduleRunNowResult,
  ScheduleSkipNextResult,
  SetScheduleEnabledRequest,
} from "../../schedule/model.js";
import type {
  ReadSurfaceEventsRequest,
  SurfaceCommand,
  SurfaceDescriptor,
  SurfaceError,
  SurfaceEvent,
  SurfaceEventListener,
  SurfaceEventPage,
  SurfaceEventUnsubscribe,
} from "../model.js";

export interface SurfaceClient {
  requestComposerPrediction(input: import("../../composer-predictions.js").ComposerPredictionRequest): Promise<SurfaceClientCommandEnvelope<import("../../composer-predictions.js").ComposerPredictionResult>>;
  cancelComposerPrediction(input: { readonly requestId: string }): Promise<SurfaceClientCommandEnvelope<{ readonly kind: "assistant.composer-prediction.canceled" }>>;
  descriptor(): Promise<SurfaceClientDescriptorResult>;
  status(options?: SurfaceClientRequestOptions): Promise<SurfaceClientCommandEnvelope<ShellStatus>>;
  readHome(
    input?: HomeOptions,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<HomeReadModel>>;
  readSettings(
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<SettingsReadModel>>;
  selectSession(
    input: SelectSessionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<StateSnapshot>>;
  searchSessions(
    input: SearchSessionsRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<readonly SessionSearchHit[]>>;
  readUsageSummary(
    input?: ReadUsageSummaryRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<UsageSummaryReadModel>>;
  renameSession(
    input: RenameSessionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<SessionRow>>;
  archiveSession(
    input: ArchiveSessionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<SessionRow>>;
  deleteArchivedSession(
    input: DeleteArchivedSessionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<DeletedArchivedSession>>;
  restoreSession(
    input: RestoreSessionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<SessionRow>>;
  forkSession(
    input: ForkSessionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ForkSessionResult>>;
  startNewConversation(
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<StateSnapshot>>;
  setLayout(
    input: SetLayoutRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<StateSnapshot>>;
  setMode(
    input: SetModeRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<StateSnapshot>>;
  updatePreferences(
    input: UpdatePreferencesRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<StateSnapshot>>;
  listModelEndpoints(
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ModelEndpointListReadModel>>;
  readAssistantCommands(
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<CommandCatalogReadModel>>;
  setActiveModelEndpoint(
    input: {
      readonly endpointId: string;
      readonly reasoning?: { readonly optionId: string | null; readonly expectedDigest: string };
    },
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ModelEndpointReadModel>>;
  setImageUnderstandingEndpoint(
    input: { readonly endpointId: string | null },
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ModelEndpointListReadModel>>;
  dispatchAssistantCommand(
    input: BackendCommandPortRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<CommandPortEnvelope>>;
  dispatchAssistantCommandJson(
    body: string,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<CommandPortJsonResult>>;
  previewAssistantCommandInvocation(
    input: PreviewCommandInvocationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<CommandInvocationPreview>>;
  executeAssistantCommand(
    input: ExecuteCommandRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ExecuteCommandResult>>;
  readExecutionReference(
    input: ReadExecutionReferenceRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ExecutionReferenceReadResult>>;
  listSchedules(
    input?: ListScheduleDefinitionsRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ScheduleListReadModel>>;
  readSchedule(
    input: ReadScheduleDefinitionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ScheduleDefinitionReadResult>>;
  listScheduleRuns(
    input: ListScheduleRunsRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ScheduleRunHistoryReadResult>>;
  runScheduleNow(
    input: RunScheduleNowRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ScheduleRunNowResult>>;
  skipScheduleNext(
    input: SkipScheduleNextRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ScheduleSkipNextResult>>;
  createSchedule(
    input: CreateScheduleDefinitionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ScheduleMutationResult>>;
  replaceSchedule(
    input: ReplaceScheduleDefinitionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ScheduleMutationResult>>;
  setScheduleEnabled(
    input: SetScheduleEnabledRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ScheduleMutationResult>>;
  removeSchedule(
    input: RemoveScheduleDefinitionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ScheduleMutationResult>>;
  openWorkbench(
    input?: OpenWorkbenchRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<OpenWorkbenchResult>>;
  readSessionTranscript(
    input?: ReadSessionTranscriptRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<SessionTranscriptReadResult>>;
  prepareConversationAttachment(
    input: PrepareConversationAttachmentRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<PrepareConversationAttachmentResult>>;
  readConversationAttachments(
    input?: ReadConversationAttachmentsRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ConversationAttachmentsReadModel>>;
  removeConversationAttachment(
    input: RemoveConversationAttachmentRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<RemoveConversationAttachmentResult>>;
  readContextCompaction(input: import("../../context-compaction.js").ContextCompactionRequest, options?: SurfaceClientRequestOptions): Promise<SurfaceClientCommandEnvelope<import("../../context-compaction.js").ContextCompactionResult>>;
  compactContext(input: import("../../context-compaction.js").CompactContextRequest, options?: SurfaceClientRequestOptions): Promise<SurfaceClientCommandEnvelope<import("../../context-compaction.js").ContextCompactionResult>>;
  cancelContextCompaction(input: import("../../context-compaction.js").CancelContextCompactionRequest, options?: SurfaceClientRequestOptions): Promise<SurfaceClientCommandEnvelope<import("../../context-compaction.js").ContextCompactionResult>>;
  submitConversationOperation(
    input: SubmitConversationOperationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<SubmitConversationOperationResult>>;
  queueGuidedFollowUp(
    input: Omit<QueueGuidedFollowUpRequest, "requestId">,
    options: SurfaceClientRequiredRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<QueueGuidedFollowUpResult>>;
  mutateQueuedMessage(
    input: Omit<MutateQueuedMessageRequest, "requestId">,
    options: SurfaceClientRequiredRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<MutateQueuedMessageResult>>;
  steerTrackedConversationOperation(
    input: Omit<SteerTrackedConversationOperationRequest, "requestId">,
    options: SurfaceClientRequiredRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<SteerTrackedConversationOperationResult>>;
  startSideQuery(
    input: StartSideQueryRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<SideQueryReadModel>>;
  readSideQuery(
    input: ReadSideQueryRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ReadSideQueryResult>>;
  cancelSideQuery(
    input: CancelSideQueryRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<SideQueryReadModel>>;
  dismissSideQuery(
    input: DismissSideQueryRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<DismissSideQueryResult>>;
  startPlanGeneration(
    input: StartPlanGenerationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<PlanGenerationReadModel>>;
  readPlanGeneration(
    input: PlanGenerationReference,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ReadPlanGenerationResult>>;
  cancelPlanGeneration(
    input: PlanGenerationReference,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<PlanGenerationReadModel>>;
  dismissPlanGeneration(
    input: PlanGenerationReference,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<DismissPlanGenerationResult>>;
  selectPlanProposal(
    input: SelectPlanProposalRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<StateSnapshot>>;
  clearPlanProposalSelection(
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<StateSnapshot>>;
  readPlanProposal(
    input?: ReadPlanProposalRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ReadPlanProposalResult>>;
  listPlanProposals(
    input?: ListPlanProposalsRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<PlanProposalListReadModel>>;
  revisePlanProposal(
    input: RevisePlanProposalRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ReadPlanProposalResult>>;
  decidePlanProposal(
    input: DecidePlanProposalRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ReadPlanProposalResult>>;
  executePlanProposal(
    input: ExecutePlanProposalRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ExecutePlanProposalResult>>;
  readGoal(
    input?: ReadGoalRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ReadGoalResult>>;
  startGoal(
    input: StartGoalRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<GoalReadModel>>;
  pauseGoal(
    input: ChangeGoalStateRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<GoalReadModel>>;
  resumeGoal(
    input: ChangeGoalStateRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<GoalReadModel>>;
  cancelGoal(
    input: CancelGoalRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<GoalReadModel>>;
  readTrackedConversationOperation(
    input?: ReadTrackedConversationOperationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ReadTrackedConversationOperationResult>>;
  cancelTrackedConversationOperation(
    input: CancelTrackedConversationOperationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<CancelTrackedConversationOperationResult>>;
  regenerateTrackedConversationOperation(
    input: Omit<RegenerateTrackedConversationOperationRequest, "requestId">,
    options: SurfaceClientRequestOptions & { readonly requestId: string },
  ): Promise<SurfaceClientCommandEnvelope<RegenerateTrackedConversationOperationResult>>;
  continueTrackedConversationOperation(
    input: Omit<RegenerateTrackedConversationOperationRequest, "requestId">,
    options: SurfaceClientRequestOptions & { readonly requestId: string },
  ): Promise<SurfaceClientCommandEnvelope<RegenerateTrackedConversationOperationResult>>;
  resolveTrackedConversationRecovery(
    input: ResolveTrackedConversationRecoveryRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ResolveTrackedConversationRecoveryResult>>;
  answerConversationUserInput(
    input: import("../../conversation/model.js").AnswerConversationUserInputRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ReadTrackedConversationOperationResult>>;
  resolveTrackedConversationApproval(
    input: ResolveTrackedConversationApprovalRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ResolveTrackedConversationApprovalResult>>;
  listTeamConversations(
    input?: ListTeamConversationsRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<TeamConversationListReadModel>>;
  readTeamConversation(
    input?: { readonly conversationId?: string; readonly cursor?: string; readonly limit?: number },
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<ReadTeamConversationResult>>;
  selectTeamConversation(
    input: { readonly conversationId: string },
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<TeamConversationSummary>>;
  readGroupFolders(
    input: import("../../group-folders.js").ReadGroupFoldersRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../group-folders.js").GroupFolderPage>>;
  pickGroupFolder(
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../group-folders.js").PickGroupFolderResult>>;
  linkGroupFolder(
    input: import("../../group-folders.js").LinkGroupFolderRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../group-folders.js").LinkGroupFolderResult>>;
  readUsedMemory(
    input: import("../../memories.js").ReadUsedMemoryRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../memories.js").UsedMemory>>;
  readMemories(
    input: import("../../memories.js").ReadMemoriesRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../memories.js").MemoryPage>>;
  saveMemory(
    input: import("../../memories.js").SaveMemoryRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../memories.js").MemoryMutationResult>>;
  decideMemory(
    input: import("../../memories.js").DecideMemoryRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../memories.js").MemoryMutationResult>>;
  configureMemory(
    input: import("../../memories.js").ConfigureMemoryRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../memories.js").MemoryMutationResult>>;
  listAssistants(
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../assistants.js").AssistantLibrary>>;
  saveAssistant(
    input: import("../../assistants.js").SaveAssistantRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../assistants.js").SaveAssistantResult>>;
  createTeamConversation(
    input: CreateTeamConversationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<TeamConversationSummary>>;
  renameTeamConversation(
    input: import("../../team/port.js").RenameTeamConversationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<TeamConversationSummary>>;
  closeTeamConversation(
    input: CloseTeamConversationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<TeamConversationSummary>>;
  addTeamParticipant(
    input: AddTeamParticipantRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<TeamParticipantReadModel>>;
  updateTeamParticipant(
    input: UpdateTeamParticipantRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<TeamParticipantReadModel>>;
  setTeamCoordinator(
    input: SetTeamCoordinatorRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<TeamConversationSummary>>;
  stopTeamRound(
    input: import("../../team/port.js").StopTeamRoundRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<TeamConversationSummary>>;
  submitTeamRound(
    input: SubmitTeamRoundRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<TeamRoundReceipt>>;
  readPluginManagement(
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<PluginManagementReadResult>>;
  requestLocalPluginReview(
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<RequestLocalPluginReviewResult>>;
  approveLocalPluginReview(
    input: ApproveLocalPluginReviewRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<PluginManagementMutationResult>>;
  cancelLocalPluginReview(
    input: CancelLocalPluginReviewRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<CancelLocalPluginReviewResult>>;
  setPluginInstallState(
    input: SetPluginInstallStateRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<PluginManagementMutationResult>>;
  retryPluginRefresh(
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<PluginManagementMutationResult>>;
  readOperationDetail(
    input: OperationDetailRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<OperationDetailReadModel>>;
  readChildTaskDetail(
    input: import("../../conversation/tasks.js").ReadChildTaskDetailRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../conversation/tasks.js").ReadChildTaskDetailResult>>;
  cancelChildTask(
    input: import("../../conversation/tasks.js").CancelChildTaskRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<import("../../conversation/tasks.js").CancelChildTaskResult>>;
  readWorkspaceChange(
    input: WorkspaceChangeReference,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceChangeReadModel>>;
  decideWorkspaceChange(
    input: WorkspaceChangeDecisionRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceChangeSummary>>;
  applyWorkspaceChange(
    input: WorkspaceChangeMutationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceChangeMutationResult>>;
  undoWorkspaceChange(
    input: WorkspaceChangeMutationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceChangeMutationResult>>;
  reapplyWorkspaceChange(
    input: WorkspaceChangeMutationRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceChangeMutationResult>>;
  listWorkspaceFolders(
    input?: ListWorkspaceFoldersRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceFoldersReadModel>>;
  searchWorkspaceFiles(
    input: SearchWorkspaceFilesRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceFileSearchReadModel>>;
  configureWorkspacePermissions(
    input: ConfigureWorkspacePermissionsRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceFoldersReadModel>>;
  grantWorkspaceFolder(
    input: GrantWorkspaceFolderRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceFoldersReadModel>>;
  regrantWorkspaceFolder(
    input: RegrantWorkspaceFolderRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceFoldersReadModel>>;
  setWorkspaceFolderAccess(
    input: SetWorkspaceFolderAccessRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceFoldersReadModel>>;
  revokeWorkspaceFolder(
    input: RevokeWorkspaceFolderRequest,
    options?: SurfaceClientRequestOptions,
  ): Promise<SurfaceClientCommandEnvelope<WorkspaceFoldersReadModel>>;
  readSurfaceEvents(request?: ReadSurfaceEventsRequest): Promise<SurfaceClientEventsResult>;
  subscribeSurfaceEvents(listener: SurfaceEventListener): SurfaceEventUnsubscribe;
}

export interface SurfaceClientRequestOptions {
  readonly requestId?: string;
}

export interface SurfaceClientRequiredRequestOptions {
  readonly requestId: string;
}

export type SurfaceClientCommandEnvelope<T> =
  | {
      readonly ok: true;
      readonly command: SurfaceCommand;
      readonly value: T;
      readonly event: SurfaceEvent;
    }
  | {
      readonly ok: false;
      readonly command: SurfaceCommand;
      readonly error: SurfaceError;
      readonly event: SurfaceEvent;
    };

export type SurfaceClientDescriptorResult =
  | { readonly ok: true; readonly value: SurfaceDescriptor }
  | { readonly ok: false; readonly error: SurfaceError };

export type SurfaceClientEventsResult =
  | {
      readonly ok: true;
      readonly streamId: SurfaceEventPage["streamId"];
      readonly earliestSequence: SurfaceEventPage["earliestSequence"];
      readonly latestSequence: SurfaceEventPage["latestSequence"];
      readonly gap: SurfaceEventPage["gap"];
      readonly hasMore: SurfaceEventPage["hasMore"];
      readonly events: SurfaceEventPage["events"];
    }
  | { readonly ok: false; readonly error: SurfaceError };

export type {
  AttachmentDraft,
  ConversationAssistantPartDeltaEvent,
  ConversationOperationReadModel,
  QueuedMessageReadModel,
};
