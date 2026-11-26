import type {
  GrantWorkspaceFolderRequest,
  ConfigureWorkspacePermissionsRequest,
  RegrantWorkspaceFolderRequest,
  SetWorkspaceFolderAccessRequest,
  RevokeWorkspaceFolderRequest,
  CancelTrackedConversationOperationRequest,
  OpenWorkbenchRequest,
  QueueGuidedFollowUpRequest,
  MutateQueuedMessageRequest,
  SteerTrackedConversationOperationRequest,
  ReadTrackedConversationOperationRequest,
  RegenerateTrackedConversationOperationRequest,
  ResolveTrackedConversationApprovalRequest,
  ResolveTrackedConversationRecoveryRequest,
  RemoveConversationAttachmentRequest,
  RenameSessionRequest,
  ArchiveSessionRequest,
  RestoreSessionRequest,
  DeleteArchivedSessionRequest,
  ForkSessionRequest,
  SetLayoutRequest,
  SetModeRequest,
  StartSideQueryRequest,
  SubmitConversationOperationRequest,
  ExecuteCommandRequest,
  PreviewCommandInvocationRequest,
  UpdatePreferencesRequest,
  DecidePlanProposalRequest,
  ExecutePlanProposalRequest,
  RevisePlanProposalRequest,
  StartPlanGenerationRequest,
  CancelGoalRequest,
  ChangeGoalStateRequest,
  StartGoalRequest,
  AddTeamParticipantRequest,
  CloseTeamConversationRequest,
  CreateTeamConversationRequest,
  SetTeamCoordinatorRequest,
  SubmitTeamRoundRequest,
  UpdateTeamParticipantRequest,
  CreateScheduleDefinitionRequest,
  ListScheduleDefinitionsRequest,
  ListScheduleRunsRequest,
  ReadScheduleDefinitionRequest,
  RemoveScheduleDefinitionRequest,
  ReplaceScheduleDefinitionRequest,
  RunScheduleNowRequest,
  SetScheduleEnabledRequest,
  SkipScheduleNextRequest
} from "@wanex/assistant/surface"
import type {
  WorkspaceChangeDecisionRequest,
  WorkspaceChangeMutationRequest,
  WorkspaceChangeReference,
} from "@wanex/assistant"
import type {
  ApproveLocalPluginReviewRequest,
  CancelLocalPluginReviewRequest,
  SetPluginInstallStateRequest
} from "@wanex/assistant/plugin-management"
import type {
  ExecutionReferenceRequest
} from "../execution/model.js"

export type Action =
  | { readonly type: "read-context-compaction"; readonly input: import("@wanex/assistant").ContextCompactionRequest }
  | { readonly type: "compact-context"; readonly input: import("@wanex/assistant").CompactContextRequest }
  | { readonly type: "cancel-context-compaction"; readonly input: import("@wanex/assistant").CancelContextCompactionRequest }
  | {readonly type:"read-team-execution";readonly input:{readonly sessionId:string;readonly turnId:string}}
  | {readonly type:"read-group-folders";readonly input:import("@wanex/assistant/group-folders").ReadGroupFoldersRequest}
  | {readonly type:"pick-group-folder"}
  | {readonly type:"link-group-folder";readonly input:import("@wanex/assistant/group-folders").LinkGroupFolderRequest}
  | {readonly type: "read-used-memory"; readonly input: import("@wanex/assistant/memories").ReadUsedMemoryRequest}
  | { readonly type: "read-memories"; readonly input: import("@wanex/assistant/memories").ReadMemoriesRequest }
  | { readonly type: "save-memory"; readonly input: import("@wanex/assistant/memories").SaveMemoryRequest }
  | { readonly type: "decide-memory"; readonly input: import("@wanex/assistant/memories").DecideMemoryRequest }
  | { readonly type: "configure-memory"; readonly input: import("@wanex/assistant/memories").ConfigureMemoryRequest }

  | { readonly type: "list-assistants" }
  | { readonly type: "save-assistant"; readonly input: import("@wanex/assistant").SaveAssistantRequest }
  | {
      readonly type: "refresh"
    }
  | {
      readonly type: "start-new-conversation"
    }
  | {
      readonly type: "select-session"
      readonly sessionId: string
    }
  | {
      readonly type: "rename-session"
      readonly input: RenameSessionRequest
    }
  | {
      readonly type: "archive-session"
      readonly input: ArchiveSessionRequest
    }
  | {
      readonly type: "delete-archived-session"
      readonly input: DeleteArchivedSessionRequest
    }
  | {
      readonly type: "restore-session"
      readonly input: RestoreSessionRequest
    }
  | {
      readonly type: "fork-session"
      readonly input: ForkSessionRequest
    }
  | {
      readonly type: "set-layout"
      readonly input: SetLayoutRequest
    }
  | {
      readonly type: "set-mode"
      readonly input: SetModeRequest
    }
  | {
      readonly type: "update-preferences"
      readonly input: UpdatePreferencesRequest
    }
  | {
      readonly type: "set-active-model-endpoint"
      readonly input: {
        readonly reasoning?: { readonly optionId: string | null; readonly expectedDigest: string }
        readonly endpointId: string
      }
    }
  | {
      readonly type: "set-image-understanding-endpoint"
      readonly input: {
        readonly endpointId: string | null
      }
    }
  | {
      readonly type: "preview-command"
      readonly input: PreviewCommandInvocationRequest
    }
  | {
      readonly type: "execute-command"
      readonly input: ExecuteCommandRequest
    }
  | {
      readonly type: "read-schedule"
      readonly input: ReadScheduleDefinitionRequest
    }
  | {
      readonly type: "list-schedule-runs"
      readonly input: ListScheduleRunsRequest
    }
  | {
      readonly type: "run-schedule-now"
      readonly input: RunScheduleNowRequest
    }
  | {
      readonly type: "skip-schedule-next"
      readonly input: SkipScheduleNextRequest
    }
  | {
      readonly type: "load-more-schedules"
      readonly input: ListScheduleDefinitionsRequest
    }
  | {
      readonly type: "create-schedule"
      readonly input: CreateScheduleDefinitionRequest
    }
  | {
      readonly type: "replace-schedule"
      readonly input: ReplaceScheduleDefinitionRequest
    }
  | {
      readonly type: "set-schedule-enabled"
      readonly input: SetScheduleEnabledRequest
    }
  | {
      readonly type: "remove-schedule"
      readonly input: RemoveScheduleDefinitionRequest
    }
  | {
      readonly type: "refresh-execution"
      readonly input: ExecutionReferenceRequest
    }
  | {
      readonly type: "open-workbench"
      readonly input?: OpenWorkbenchRequest
    }
  | {
      readonly type: "read-replaced-history"
      readonly input: { readonly sessionId: string; readonly cursor?: string; readonly limit?: number }
    }
  | {
      readonly type: "submit-conversation" | "edit-conversation"
      readonly input: SubmitConversationOperationRequest
    }
  | {
      readonly type: "queue-guided-follow-up"
      readonly input: Omit<QueueGuidedFollowUpRequest,"requestId">
    }
  | {
      readonly type: "mutate-queued-message"
      readonly input: Omit<MutateQueuedMessageRequest,"requestId">
    }
  | {
      readonly type: "steer-current-response"
      readonly input: Omit<
        SteerTrackedConversationOperationRequest,
        "requestId"
      >
    }
  | {
      readonly type: "start-side-query"
      readonly input: StartSideQueryRequest
    }
  | {
      readonly type: "cancel-side-query"
      readonly input: {
        readonly queryId: string
      }
    }
  | {
      readonly type: "dismiss-side-query"
      readonly input: {
        readonly queryId: string
      }
    }
  | {
      readonly type: "start-plan-generation"
      readonly input: StartPlanGenerationRequest
    }
  | {
      readonly type: "cancel-plan-generation"
      readonly input: { readonly operationId: string }
    }
  | {
      readonly type: "dismiss-plan-generation"
      readonly input: { readonly operationId: string }
    }
  | {
      readonly type: "revise-plan-proposal"
      readonly input: RevisePlanProposalRequest
    }
  | {
      readonly type: "decide-plan-proposal"
      readonly input: DecidePlanProposalRequest
    }
  | {
      readonly type: "execute-plan-proposal"
      readonly input: ExecutePlanProposalRequest
    }
  | {
      readonly type: "start-goal"
      readonly input: StartGoalRequest
    }
  | {
      readonly type: "pause-goal"
      readonly input: ChangeGoalStateRequest
    }
  | {
      readonly type: "resume-goal"
      readonly input: ChangeGoalStateRequest
    }
  | {
      readonly type: "cancel-goal"
      readonly input: CancelGoalRequest
    }
  | {
      readonly type: "remove-conversation-attachment"
      readonly input: RemoveConversationAttachmentRequest
    }
  | {
      readonly type: "grant-workspace-folder"
      readonly input: GrantWorkspaceFolderRequest
    }
  | {
      readonly type: "configure-workspace-permissions"
      readonly input: ConfigureWorkspacePermissionsRequest
    }
  | {
      readonly type: "regrant-workspace-folder"
      readonly input: RegrantWorkspaceFolderRequest
    }
  | {
      readonly type: "set-workspace-folder-access"
      readonly input: SetWorkspaceFolderAccessRequest
    }
  | {
      readonly type: "revoke-workspace-folder"
      readonly input: RevokeWorkspaceFolderRequest
    }
  | {
      readonly type: "read-workspace-change"
      readonly input: WorkspaceChangeReference
    }
  | { readonly type: "read-operation-detail"; readonly input: OperationDetailRequest }
  | { readonly type: "read-child-task-detail"; readonly input: import("@wanex/assistant").ReadChildTaskDetailRequest }
  | { readonly type: "cancel-child-task"; readonly input: import("@wanex/assistant").CancelChildTaskRequest }
  | {
      readonly type: "decide-workspace-change"
      readonly input: WorkspaceChangeDecisionRequest
    }
  | {
      readonly type: "apply-workspace-change" | "undo-workspace-change" | "reapply-workspace-change"
      readonly input: WorkspaceChangeMutationRequest
    }
  | {
      readonly type: "refresh-conversation"
      readonly input?: ReadTrackedConversationOperationRequest
    }
  | {
      readonly type: "load-earlier-history"
      readonly input: {
        readonly sessionId: string
        readonly cursor: string
        readonly limit: number
      }
    }
  | {
      readonly type: "cancel-conversation"
      readonly input: CancelTrackedConversationOperationRequest
    }
  | {
      readonly type: "regenerate-conversation" | "continue-conversation"
      readonly input: Omit<RegenerateTrackedConversationOperationRequest, "requestId">
    }
  | {
      readonly type: "answer-conversation-question"
      readonly input: import("@wanex/assistant").AnswerConversationUserInputRequest
    }
  | {
      readonly type: "resolve-conversation-approval"
      readonly input: ResolveTrackedConversationApprovalRequest
    }
  | {
      readonly type: "resolve-conversation-recovery"
      readonly input: ResolveTrackedConversationRecoveryRequest
    }
  | {
      readonly type: "create-team-conversation"
      readonly input: CreateTeamConversationRequest
    }
  | {
      readonly type: "rename-team-conversation"
      readonly input: import("@wanex/assistant/team").RenameTeamConversationRequest
    }
  | {
      readonly type: "select-team-conversation"
      readonly conversationId: string
    }
  | {
      readonly type: "close-team-conversation"
      readonly input: CloseTeamConversationRequest
    }
  | {
      readonly type: "add-team-participant"
      readonly input: AddTeamParticipantRequest
    }
  | {
      readonly type: "update-team-participant"
      readonly input: UpdateTeamParticipantRequest
    }
  | {
      readonly type: "set-team-coordinator"
      readonly input: SetTeamCoordinatorRequest
    }
  | {
      readonly type: "stop-team-round"
      readonly input: import("@wanex/assistant/team").StopTeamRoundRequest
    }
  | {
      readonly type: "submit-team-round"
      readonly input: SubmitTeamRoundRequest
    }
  | {
      readonly type: "load-earlier-team-history"
      readonly input: {
        readonly conversationId: string
        readonly cursor: string
        readonly limit: number
      }
    }
  | {
      readonly type: "read-plugin-management"
    }
  | {
      readonly type: "request-local-plugin-review"
    }
  | {
      readonly type: "approve-local-plugin-review"
      readonly input: ApproveLocalPluginReviewRequest
    }
  | {
      readonly type: "cancel-local-plugin-review"
      readonly input: CancelLocalPluginReviewRequest
    }
  | {
      readonly type: "set-plugin-install-state"
      readonly input: SetPluginInstallStateRequest
    }
  | {
      readonly type: "retry-plugin-refresh"
    }
import type { OperationDetailRequest } from "@wanex/assistant";
