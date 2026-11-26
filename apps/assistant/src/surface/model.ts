import type { BackendIntegrationContract } from "@wanex/assistant/backend";
import type {
  CommandCatalogInvalidatedEvent,
  CommandExecutionInvalidatedEvent,
} from "../commands/model.js";
import type {
  CancelTrackedConversationOperationResult,
  ConversationAttachmentsReadModel,
  ConversationEvent,
  ExecuteCommandResult,
  ExecutionReferenceReadResult,
  ForkSessionResult,
  CommandCatalogReadModel,
  CommandInvocationPreview,
  HomeReadModel,
  OpenWorkbenchResult,
  QueueGuidedFollowUpResult,
  MutateQueuedMessageResult,
  SteerTrackedConversationOperationResult,
  DismissSideQueryResult,
  ReadSideQueryResult,
  SideQueryInvalidatedEvent,
  SideQueryReadModel,
  ReadTrackedConversationOperationResult,
  SessionTranscriptReadResult,
  RegenerateTrackedConversationOperationResult,
  ResolveTrackedConversationApprovalResult,
  ResolveTrackedConversationRecoveryResult,
  ModelEndpointListReadModel,
  ModelEndpointReadModel,
  SettingsReadModel,
  SessionRow,
  ShellStatus,
  SubmitConversationOperationResult,
  PrepareConversationAttachmentResult,
  RemoveConversationAttachmentResult,
  StateSnapshot,
} from "../model.js";
import type { GoalInvalidatedEvent, GoalReadModel, ReadGoalResult } from "../goal/model.js";
import type {
  DismissPlanGenerationResult,
  ExecutePlanProposalResult,
  PlanGenerationReadModel,
  PlanInvalidatedEvent,
  PlanProposalListReadModel,
  ReadPlanGenerationResult,
  ReadPlanProposalResult,
} from "../plan/model.js";
import type {
  ReadTeamConversationResult,
  TeamConversationListReadModel,
  TeamConversationSummary,
  TeamInvalidatedEvent,
  TeamParticipantReadModel,
  TeamRoundReceipt,
} from "../team/model.js";
import type {
  CancelLocalPluginReviewResult,
  PluginManagementMutationResult,
  PluginManagementReadResult,
  AssistantPluginManagementInvalidatedEvent,
  RequestLocalPluginReviewResult,
} from "../plugin-management/model.js";
import type {
  ScheduleDefinitionReadResult,
  ScheduleInvalidatedEvent,
  ScheduleListReadModel,
  ScheduleMutationResult,
} from "../schedule/model.js";
import type {
  WorkspaceChangeDecisionRequest,
  WorkspaceChangeMutationRequest,
  WorkspaceChangeReference,
  WorkspaceChangeMutationResult,
  WorkspaceChangeReadModel,
  WorkspaceChangeSummary,
} from "../workspace-review.js";

export const SURFACE_COMMANDS = {
  readContextCompaction: "readContextCompaction",
  compactContext: "compactContext",
  cancelContextCompaction: "cancelContextCompaction",
  requestComposerPrediction: "requestComposerPrediction",
  cancelComposerPrediction: "cancelComposerPrediction",
  readOperationDetail: "readOperationDetail",
  readChildTaskDetail: "readChildTaskDetail",
  cancelChildTask: "cancelChildTask",
  status: "status",
  readHome: "readHome",
  readSettings: "readSettings",
  selectSession: "selectSession",
  searchSessions: "searchSessions",
  readUsageSummary: "readUsageSummary",
  renameSession: "renameSession",
  archiveSession: "archiveSession",
  restoreSession: "restoreSession",
  deleteArchivedSession: "deleteArchivedSession",
  forkSession: "forkSession",
  startNewConversation: "startNewConversation",
  setLayout: "setLayout",
  setMode: "setMode",
  updatePreferences: "updatePreferences",
  listModelEndpoints: "listModelEndpoints",
  readAssistantCommands: "readAssistantCommands",
  setActiveModelEndpoint: "setActiveModelEndpoint",
  setImageUnderstandingEndpoint: "setImageUnderstandingEndpoint",
  dispatchAssistantCommand: "dispatchAssistantCommand",
  dispatchAssistantCommandJson: "dispatchAssistantCommandJson",
  previewAssistantCommandInvocation: "previewAssistantCommandInvocation",
  executeAssistantCommand: "executeAssistantCommand",
  readExecutionReference: "readExecutionReference",
  listSchedules: "listSchedules",
  readSchedule: "readSchedule",
  listScheduleRuns: "listScheduleRuns",
  runScheduleNow: "runScheduleNow",
  skipScheduleNext: "skipScheduleNext",
  createSchedule: "createSchedule",
  replaceSchedule: "replaceSchedule",
  setScheduleEnabled: "setScheduleEnabled",
  removeSchedule: "removeSchedule",
  openWorkbench: "openWorkbench",
  readSessionTranscript: "readSessionTranscript",
  prepareConversationAttachment: "prepareConversationAttachment",
  readConversationAttachments: "readConversationAttachments",
  removeConversationAttachment: "removeConversationAttachment",
  submitConversationOperation: "submitConversationOperation",
  queueGuidedFollowUp: "queueGuidedFollowUp",
  mutateQueuedMessage: "mutateQueuedMessage",
  steerTrackedConversationOperation: "steerTrackedConversationOperation",
  startSideQuery: "startSideQuery",
  readSideQuery: "readSideQuery",
  cancelSideQuery: "cancelSideQuery",
  dismissSideQuery: "dismissSideQuery",
  startPlanGeneration: "startPlanGeneration",
  readPlanGeneration: "readPlanGeneration",
  cancelPlanGeneration: "cancelPlanGeneration",
  dismissPlanGeneration: "dismissPlanGeneration",
  selectPlanProposal: "selectPlanProposal",
  clearPlanProposalSelection: "clearPlanProposalSelection",
  readPlanProposal: "readPlanProposal",
  listPlanProposals: "listPlanProposals",
  revisePlanProposal: "revisePlanProposal",
  decidePlanProposal: "decidePlanProposal",
  executePlanProposal: "executePlanProposal",
  readGoal: "readGoal",
  startGoal: "startGoal",
  pauseGoal: "pauseGoal",
  resumeGoal: "resumeGoal",
  cancelGoal: "cancelGoal",
  readTrackedConversationOperation: "readTrackedConversationOperation",
  cancelTrackedConversationOperation: "cancelTrackedConversationOperation",
  regenerateTrackedConversationOperation: "regenerateTrackedConversationOperation",
  continueTrackedConversationOperation: "continueTrackedConversationOperation",
  answerConversationUserInput: "answerConversationUserInput",
  resolveTrackedConversationApproval: "resolveTrackedConversationApproval",
  resolveTrackedConversationRecovery: "resolveTrackedConversationRecovery",
  listTeamConversations: "listTeamConversations",
  readTeamConversation: "readTeamConversation",
  selectTeamConversation: "selectTeamConversation",
  listAssistants: "listAssistants",
  readMemories: "readMemories",
  readGroupFolders: "readGroupFolders",
  pickGroupFolder: "pickGroupFolder",
  linkGroupFolder: "linkGroupFolder",
  readUsedMemory: "readUsedMemory",
  saveMemory: "saveMemory",
  decideMemory: "decideMemory",
  configureMemory: "configureMemory",

  saveAssistant: "saveAssistant",
  createTeamConversation: "createTeamConversation",
  renameTeamConversation: "renameTeamConversation",
  closeTeamConversation: "closeTeamConversation",
  addTeamParticipant: "addTeamParticipant",
  updateTeamParticipant: "updateTeamParticipant",
  setTeamCoordinator: "setTeamCoordinator",
  submitTeamRound: "submitTeamRound",
  stopTeamRound: "stopTeamRound",
  readPluginManagement: "readPluginManagement",
  requestLocalPluginReview: "requestLocalPluginReview",
  approveLocalPluginReview: "approveLocalPluginReview",
  cancelLocalPluginReview: "cancelLocalPluginReview",
  setPluginInstallState: "setPluginInstallState",
  retryPluginRefresh: "retryPluginRefresh",
  readWorkspaceChange: "readWorkspaceChange",
  decideWorkspaceChange: "decideWorkspaceChange",
  applyWorkspaceChange: "applyWorkspaceChange",
  undoWorkspaceChange: "undoWorkspaceChange",
  reapplyWorkspaceChange: "reapplyWorkspaceChange",
  listWorkspaceFolders: "listWorkspaceFolders",
  searchWorkspaceFiles: "searchWorkspaceFiles",
  configureWorkspacePermissions: "configureWorkspacePermissions",
  grantWorkspaceFolder: "grantWorkspaceFolder",
  regrantWorkspaceFolder: "regrantWorkspaceFolder",
  setWorkspaceFolderAccess: "setWorkspaceFolderAccess",
  revokeWorkspaceFolder: "revokeWorkspaceFolder",
} as const;

export type SurfaceCommand = (typeof SURFACE_COMMANDS)[keyof typeof SURFACE_COMMANDS];

export interface SurfaceAdapter {
  descriptor(): SurfaceDescriptor;
  dispatchSurfaceCommand(request: unknown): Promise<SurfaceEnvelope>;
  readSurfaceEvents(request?: ReadSurfaceEventsRequest): SurfaceEventPage;
  subscribeSurfaceEvents(listener: SurfaceEventListener): SurfaceEventUnsubscribe;
  dispose(): Promise<void>;
}

export interface SurfaceDescriptor {
  readonly kind: "assistant.surface-descriptor";
  readonly transport: "app-owned-ipc-or-api";
  readonly commandCount: number;
  readonly rendererBoundary: BackendIntegrationContract["rendererBoundary"];
  readonly commands: readonly SurfaceCommandDescriptor[];
}

export interface SurfaceCommandDescriptor {
  readonly command: SurfaceCommand;
  readonly title: string;
  readonly input: SurfaceCommandInputKind;
  /** Whether the command changes the Assistant-owned navigation/preferences snapshot. */
  readonly mutatesState: boolean;
}

export type WorkspaceReviewCommandInput =
  | WorkspaceChangeReference
  | WorkspaceChangeDecisionRequest
  | WorkspaceChangeMutationRequest;
export type WorkspaceReviewCommandResult =
  | WorkspaceChangeReadModel
  | WorkspaceChangeSummary
  | WorkspaceChangeMutationResult;

export type SurfaceCommandInputKind =
  | "context-compaction"
  | "composer-prediction"
  | "composer-prediction-cancel"
  | "operation-detail-reference"
  | "none"
  | "home-options"
  | "session-selector"
  | "session-rename"
  | "session-lifecycle"
  | "session-fork"
  | "new-conversation"
  | "layout-selector"
  | "mode-selector"
  | "preferences-patch"
  | "model-endpoint-selector"
  | "image-understanding-endpoint"
  | "assistant-command-request"
  | "assistant-command-invocation-preview"
  | "assistant-command-execution"
  | "execution-reference"
  | "schedule-list"
  | "schedule-read"
  | "schedule-runs"
  | "schedule-run-now"
  | "schedule-skip-next"
  | "schedule-create"
  | "schedule-replace"
  | "schedule-enabled"
  | "schedule-remove"
  | "json-body"
  | "workbench-open"
  | "conversation-transcript-read"
  | "session-search"
  | "usage-summary-read"
  | "conversation-attachment-prepare"
  | "conversation-attachment-read"
  | "conversation-attachment-remove"
  | "conversation-submit"
  | "conversation-guided-follow-up"
  | "conversation-steer"
  | "conversation-queue-mutation"
  | "side-query-start"
  | "side-query-reference"
  | "plan-generation-start"
  | "plan-generation-reference"
  | "plan-proposal-selector"
  | "plan-proposal-read"
  | "plan-proposal-list"
  | "plan-proposal-revise"
  | "plan-proposal-decision"
  | "plan-proposal-execution"
  | "goal-read"
  | "goal-start"
  | "goal-state-change"
  | "goal-cancel"
  | "conversation-read"
  | "conversation-cancel"
  | "child-task-read"
  | "child-task-cancel"
  | "conversation-regenerate"
  | "conversation-user-input"
  | "conversation-approval-resolve"
  | "conversation-recovery-resolve"
  | "conversation-folder"
  | "assistant-memory"
  | "assistant-save"
  | "team-conversation-list"
  | "team-conversation-read"
  | "team-conversation-selector"
  | "team-conversation-create"
  | "team-conversation-rename"
  | "team-conversation-close"
  | "team-participant-add"
  | "team-participant-update"
  | "team-coordinator-set"
  | "team-round-submit"
  | "team-round-stop"
  | "plugin-review-approval"
  | "plugin-review-cancel"
  | "plugin-install-state-change"
  | "workspace-review-reference"
  | "workspace-review-decision"
  | "workspace-folder-list"
  | "workspace-file-search"
  | "workspace-permissions"
  | "workspace-folder-grant"
  | "workspace-folder-regrant"
  | "workspace-folder-access"
  | "workspace-folder-revoke";

export interface SurfaceCommandRequest {
  readonly command: string;
  readonly input?: unknown;
  readonly requestId?: string;
}

export type SurfaceEnvelope = SurfaceSuccessEnvelope | SurfaceErrorEnvelope;

export interface SurfaceSuccessEnvelope {
  readonly ok: true;
  readonly command: string;
  readonly value: SurfaceCommandValue;
  readonly event: SurfaceEvent;
}

export interface SurfaceErrorEnvelope {
  readonly ok: false;
  readonly command: string;
  readonly error: SurfaceError;
  readonly event: SurfaceEvent;
}

export type SurfaceCommandValue =
  | import("../context-compaction.js").ContextCompactionResult
  | import("../composer-predictions.js").ComposerPredictionResult
  | { readonly kind: "assistant.composer-prediction.canceled" }
  | ShellStatus
  | HomeReadModel
  | ForkSessionResult
  | SettingsReadModel
  | ModelEndpointListReadModel
  | ModelEndpointReadModel
  | CommandCatalogReadModel
  | CommandInvocationPreview
  | ExecuteCommandResult
  | ExecutionReferenceReadResult
  | ScheduleListReadModel
  | ScheduleDefinitionReadResult
  | ScheduleMutationResult
  | StateSnapshot
  | SessionRow
  | OpenWorkbenchResult
  | SessionTranscriptReadResult
  | ConversationAttachmentsReadModel
  | PrepareConversationAttachmentResult
  | RemoveConversationAttachmentResult
  | SubmitConversationOperationResult
  | QueueGuidedFollowUpResult
  | MutateQueuedMessageResult
  | SteerTrackedConversationOperationResult
  | SideQueryReadModel
  | ReadSideQueryResult
  | DismissSideQueryResult
  | PlanGenerationReadModel
  | ReadPlanGenerationResult
  | DismissPlanGenerationResult
  | ReadPlanProposalResult
  | PlanProposalListReadModel
  | ExecutePlanProposalResult
  | ReadGoalResult
  | GoalReadModel
  | ReadTrackedConversationOperationResult
  | CancelTrackedConversationOperationResult
  | RegenerateTrackedConversationOperationResult
  | ResolveTrackedConversationApprovalResult
  | ResolveTrackedConversationRecoveryResult
  | TeamConversationListReadModel
  | ReadTeamConversationResult
  | TeamConversationSummary
  | TeamParticipantReadModel
  | TeamRoundReceipt
  | PluginManagementReadResult
  | RequestLocalPluginReviewResult
  | CancelLocalPluginReviewResult
  | PluginManagementMutationResult
  | unknown;

export interface SurfaceError {
  readonly code: SurfaceErrorCode;
  readonly category: SurfaceErrorCategory;
  readonly message: string;
}

export type SurfaceErrorCode =
  | "unknown_command"
  | "validation_error"
  | "command_error"
  | "invalid_transport_response";

export type SurfaceErrorCategory = "validation" | "runtime";

export interface ReadSurfaceEventsRequest {
  readonly limit?: number;
  readonly afterSequence?: number;
  readonly streamId?: string;
}

export interface SurfaceEventPage {
  readonly streamId: string;
  readonly earliestSequence: number;
  readonly latestSequence: number;
  readonly gap: boolean;
  readonly hasMore: boolean;
  readonly events: readonly SurfaceEvent[];
}

export type SurfaceEventListener = (event: SurfaceEvent) => void;

export type SurfaceEventUnsubscribe = () => void;

export interface SurfaceEvent {
  readonly id: string;
  readonly sequence: number;
  readonly type: SurfaceEventType;
  readonly command: string;
  readonly at: number;
  readonly requestId?: string;
  readonly state?: StateSnapshot;
  readonly commandCatalog?: CommandCatalogInvalidatedEvent;
  readonly commandExecution?: CommandExecutionInvalidatedEvent;
  readonly conversation?: ConversationEvent;
  readonly sideQuery?: SideQueryInvalidatedEvent;
  readonly plan?: PlanInvalidatedEvent;
  readonly goal?: GoalInvalidatedEvent;
  readonly team?: TeamInvalidatedEvent;
  readonly pluginManagement?: AssistantPluginManagementInvalidatedEvent;
  readonly schedule?: ScheduleInvalidatedEvent;
  readonly error?: SurfaceError;
}

export type SurfaceEventType =
  | "assistant.surface.command_completed"
  | "assistant.surface.command_rejected"
  | "assistant.surface.state_changed"
  | "assistant.surface.command-catalog.invalidated"
  | "assistant.surface.command-execution.invalidated"
  | "assistant.surface.conversation.assistant-part-delta"
  | "assistant.surface.conversation.operation-invalidated"
  | "assistant.surface.side-query.invalidated"
  | "assistant.surface.plan.invalidated"
  | "assistant.surface.goal.invalidated"
  | "assistant.surface.team.invalidated"
  | "assistant.surface.plugin-management.invalidated"
  | "assistant.surface.schedule.invalidated";
