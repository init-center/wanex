import type {
  BackendConversationOperationReference,
  BackendConversationOperationState,
} from "@wanex/assistant/backend";
import type {
  JsonValue,
  ModelCapabilityRequirement,
  ModelOperation,
  ResourceKind,
  ToolActivityPresentation,
  ToolResultContentPart,
} from "@wanex/protocol";
import type { WorkspaceChangeSummary } from "../workspace-review.js";

export interface TrustedConversationSubmissionIdentity {
  readonly idempotencyKeyDigest: string;
  readonly requestFingerprint: string;
}

export interface TrustedConversationOperationReference extends BackendConversationOperationReference {
  /** Trusted-only transport-retry evidence; never project it to a renderer. */
  readonly submission?: TrustedConversationSubmissionIdentity;
}

export interface ConversationQuestionReference {
  readonly rowId: string;
  readonly cursor: string;
}

export interface ConversationForkReference {
  readonly rowId: string;
  readonly cursor: string;
}

export interface ConversationForkProvenance {
  readonly sourceSessionId: string;
  readonly sourceSessionTitle?: string;
  readonly sourceSessionStatus?: "active" | "archived";
  readonly sourceDeleted: boolean;
  readonly forkedMessageCount: number;
  readonly forkedAt: number;
  readonly siblings?: readonly ConversationBranchLink[];
}

export interface ConversationBranchLink {
  readonly sessionId: string;
  readonly title?: string;
  readonly status: "active" | "archived";
  readonly createdAt: number;
}

export interface EditConversationSource extends ConversationQuestionReference {
  readonly expectedHistoryRevision: string;
}

export interface SubmitConversationOperationRequest {
  readonly skill?: import("../skills.js").ComposerSkillRef;
  readonly conversationMode?: "plan";
  /** Omit to continue the session's assistant; null explicitly selects the default. */
  readonly assistantId?: string | null;
  readonly modelEndpointId?: string;
  readonly reasoningOptionId?: string | null;
  readonly edit?: EditConversationSource;
  readonly text: string;
  /** Optional explicit ingested resource IDs attached to this turn without mutating UI drafts. */
  readonly attachmentResourceIds?: readonly string[];
  readonly sessionId?: string;
  /** When true and sessionId is omitted, start a fresh session instead of targeting the selected UI session. */
  readonly createNewSession?: boolean;
  /** When true, track this operation without changing the active UI conversation selection. */
  readonly preserveSelection?: boolean;
  readonly principalId?: string;
  readonly idempotencyKey?: string;
}

export interface QueueGuidedFollowUpRequest {
  readonly conversationMode?: "default" | "plan";
  readonly operationId: string;
  readonly text: string;
  readonly sessionId?: string;
  readonly requestId: string;
}

export interface MutateQueuedMessageRequest {
  readonly sessionId: string;
  readonly itemId: string;
  readonly expectedRevision: number;
  readonly requestId: string;
  readonly action: "edit" | "remove" | "steer";
  readonly text?: string;
  readonly operationId?: string;
}

export interface MutateQueuedMessageResult {
  readonly kind: "assistant.conversation-queue.mutated";
  readonly status:
    | "applied"
    | "not_queued"
    | "revision_conflict"
    | "target_changed"
    | "unsupported_content"
    | "steering_pending";
  readonly conversation: ReadTrackedConversationOperationResult;
}

export interface SteerTrackedConversationOperationRequest {
  readonly operationId: string;
  readonly text: string;
  readonly sessionId?: string;
  readonly requestId: string;
  readonly idempotencyKey?: string;
}

/**
 * Renderer-facing canonical history deliberately excludes App execution
 * provenance. Workbench and diagnostics own the trusted execution read model.
 */
export interface ConversationHistoryReadModel {
  readonly history?: ConversationHistoryState;
  readonly sessionId: string;
  readonly rows: readonly ConversationHistoryRow[];
  readonly page: ConversationHistoryPage;
}

export interface ConversationHistoryState {
  readonly revision?: string;
  readonly revisions: readonly { readonly id: string }[];
  readonly fork?: ConversationForkProvenance;
}

export interface ConversationHistoryPage {
  readonly limit: number;
  readonly hasMore: boolean;
  readonly nextCursor?: string;
  readonly liveRowsTruncated: boolean;
}

export interface ConversationHistoryRow {
  readonly plan?: ConversationOperationReadModel["plan"];
  readonly presentation?: "plan_execution" | "goal_continuation";
  readonly assistant?: import("../assistants.js").AssistantSummary;
  readonly childTasks?: readonly import("./tasks.js").ConversationTask[];
  readonly editSource?: ConversationQuestionReference;
  readonly forkSource?: ConversationForkReference;
  readonly forkOrigin?: ConversationForkProvenance;
  readonly branches?: readonly ConversationBranchLink[];
  readonly superseded?: boolean;
  readonly process?: {
    /** Exact model from this turn's immutable binding; never the current selection. */
    readonly modelId?: string;
    readonly errorMessage?: string;
    readonly termination?: string;
    readonly key: string;
    readonly state: string;
    readonly createdAt: number;
    readonly finishedAt?: number;
  };
  readonly id: string;
  readonly sequence?: number;
  readonly kind: "input" | "message";
  readonly role: "user" | "assistant" | "tool" | "system";
  readonly status: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly parts: readonly ConversationPresentationPart[];
  readonly capabilityRequests: readonly CapabilityRequestInteraction[];
  /** File changes made by this row's Tool calls; present only when non-empty. */
  readonly workspaceChanges?: readonly WorkspaceChangeSummary[];
}

export type ConversationPresentationPart =
  | ConversationContextCompactionPart
  | ConversationTextPart
  | ConversationReasoningPart
  | ConversationToolPart
  | ConversationResourcePart;

export interface ConversationPresentationPartBase {
  readonly key: string;
  readonly type: string;
}

export interface ConversationTextPart extends ConversationPresentationPartBase {
  readonly outputPhase?: import("@wanex/protocol").AssistantOutputPhase;
  readonly type: "text";
  readonly text: string;
}

export interface ConversationReasoningPart extends ConversationPresentationPartBase {
  readonly type: "reasoning";
  readonly text: string;
}

export interface ConversationContextCompactionPart extends ConversationPresentationPartBase {
  readonly type: "context_compaction";
  readonly occurredAt: number;
}

export interface ConversationToolPart extends ConversationPresentationPartBase {
  readonly detailRef?: string;
  readonly type: "tool";
  readonly name: string;
  readonly state: ConversationToolState;
  readonly presentation?: ToolActivityPresentation;
  /** Optional app-owned display semantics; never execution or permission evidence. */
  readonly activityMessages?: ConversationActivityMessages;
}

export type ConversationActivityMessage =
  | {
      readonly code:
        | "present_files"
        | "read_file"
        | "read_webpage"
        | "search_web"
        | "find_files"
        | "search_file_contents"
        | "read_document"
        | "check_weather"
        | "read_image"
        | "list_directory"
        | "list_folders"
        | "apply_changes"
        | "applied_changes"
        | "review_changes"
        | "review_previous_operations"
        | "prepare_changes"
        | "stop_preview"
        | "undo_changes"
        | "reapply_changes"
        | "activate_skill"
        | "request_access"
        | "access_granted"
        | "access_granted_automatically"
        | "changes_need_review"
        | "analyze_image"
        | "generate_image"
        | "check_capability"
        | "capability_checked"
        | "capability_setup"
        | "propose_memory"
        | "update_memory"
        | "memory_saved"
        | "memory_pending"
        | "memory_forgotten"
        | "memory_skipped"
        | "memory_source_mismatch"
        | "memory_source_unavailable"
        | "memory_changed"
        | "read_memory"
        | "list_schedules"
        | "manage_schedule"
        | "render_ui_card"
        | "create_html_artifact"
        | "read_group_history"
        | "delegate_work"
        | "run_command"
        | "outcome"
        | "file_bytes"
        | "returned_bytes"
        | "output"
        | "entries"
        | "preview"
        | "capability"
        | "images"
        | "reference_images"
        | "format"
        | "image_bytes"
        | "exit_code"
        | "duration"
        | "completed"
        | "not_completed"
        | "needs_recovery"
        | "failed"
        | "stopped"
        | "denied"
        | "truncated"
        | "not_applied"
        | "already_matches"
        | "baseline_conflict"
        | "undone"
        | "reapplied"
        | "create"
        | "update"
        | "delete"
        | "image_understanding"
        | "image_generation"
        | "conversation"
        | "video_generation"
        | "audio_generation"
        | "audio_transcription"
        | "allow_access_turn"
        | "allow_access_session"
        | "directory"
        | "effects"
        | "reason"
        | "scope"
        | "read"
        | "write"
        | "remove"
        | "turn"
        | "session"
        | "directory_access_requested";
    }
  | { readonly code: "directory_index" | "entry_index" | "root_index"; readonly index: number }
  | { readonly code: "more_entries" | "more_results" | "entries_truncated"; readonly count: number }
  | { readonly code: "roots_applied"; readonly completed: number; readonly total: number }
  | { readonly code: "duration_ms"; readonly duration: number };

export type ConversationActivityDisplayValue =
  | { readonly type: "message"; readonly message: ConversationActivityMessage }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "number"; readonly value: number };

export interface ConversationActivityMessages {
  readonly summary: ConversationActivityMessage;
  readonly targets?: readonly string[];
  /** App-owned detail capability. Runtime presentation evidence stays neutral. */
  readonly detailBody?: "operation";
  readonly details: readonly {
    readonly label: ConversationActivityDisplayValue;
    readonly value: ConversationActivityDisplayValue;
  }[];
}

/** Trusted read-only enrichment port. References are exact, opaque call coordinates. */
export interface ConversationActivityPresentationPort {
  listPresentations(request: {
    readonly sessionId: string;
    readonly tools: readonly Pick<
      ConversationToolPart,
      "detailRef" | "name" | "state" | "presentation"
    >[];
  }): Promise<readonly ConversationActivityPresentationEntry[]>;
}

export interface ConversationActivityPresentationEntry {
  readonly detailRef: string;
  readonly presentation: ConversationActivityMessages;
  /** Trusted-only correlation; the attach helper never forwards execution IDs. */
  readonly review?: {
    readonly executionId: string;
    readonly kind: "approval" | "recovery";
    readonly revision: number;
    readonly title: ConversationActivityMessage;
    readonly presentation?: ConversationActivityMessages;
  };
}

export type ConversationToolState =
  | "running"
  | "waiting"
  | "approval_required"
  | "approved"
  | "not_continued"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "needs_attention";

export interface ConversationResourcePart extends ConversationPresentationPartBase {
  readonly type: "resource";
  readonly resourceId: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly kind: ResourceKind;
  readonly mediaType?: string;
  readonly origin?: "user_attachment" | "model_output" | "tool_output";
  readonly sourceToolName?: string;
  readonly label?: string;
}

export interface CapabilityRequestInteraction {
  readonly kind: "assistant.capability-request";
  readonly operation: Exclude<ModelOperation, "conversation">;
  readonly requirements: readonly CapabilityRequirement[];
  readonly setupRequired: boolean;
}

export interface CapabilityRequirement {
  readonly requirement: ModelCapabilityRequirement;
  readonly status:
    | "ready"
    | "unconfigured"
    | "selection_required"
    | "configured_endpoint_missing"
    | "configured_endpoint_ineligible"
    | "configured_endpoint_unavailable"
    | "executor_unavailable";
  readonly reason: string;
}

export interface ReadTrackedConversationOperationRequest {
  readonly includeStatistics?: boolean;
  readonly statisticsMode?: "cached";
  readonly includePresentation?: boolean;
  readonly turnId?: string;
  readonly sessionId?: string;
}

export interface CancelTrackedConversationOperationRequest {
  readonly operationId: string;
  readonly sessionId?: string;
  readonly reason: string;
}

export interface RegenerateTrackedConversationOperationRequest {
  readonly operationId: string;
  readonly requestId: string;
  readonly sessionId?: string;
  readonly principalId?: string;
}

export interface ContinueCapabilityRequestRequest {
  readonly operationId: string;
  readonly operation: Exclude<ModelOperation, "conversation">;
  readonly sessionId?: string;
  readonly principalId?: string;
}

export type ConversationRecoveryDecision =
  | "confirm_succeeded"
  | "confirm_failed"
  | "retry"
  | "abandon_turn";

export type ConversationApprovalDecision = "approve_once" | "deny";

export type ConversationApprovalRememberRule = "session_tool" | "session_command_prefix";

export interface ResolveTrackedConversationApprovalRequest {
  readonly workspaceScope?: "turn" | "session";
  readonly rememberRule?: ConversationApprovalRememberRule;
  readonly sessionId?: string;
  readonly approvalId: string;
  readonly expectedApprovalRevision: number;
  readonly decision: ConversationApprovalDecision;
  readonly reason: string;
  readonly idempotencyKey?: string;
}

export interface ResolveTrackedConversationRecoveryRequest {
  readonly sessionId?: string;
  readonly recoveryId: string;
  readonly expectedRecoveryRevision: number;
  readonly decision: ConversationRecoveryDecision;
  readonly reason: string;
  readonly content?: readonly ToolResultContentPart[];
  readonly error?: JsonValue;
  readonly idempotencyKey?: string;
}

export type SubmitConversationOperationResult =
  | ConversationOperationFoundResult
  | ConversationOperationRejectedResult;

export type QueueGuidedFollowUpResult =
  | ConversationOperationFoundResult
  | ConversationOperationRejectedResult;

export type SteerTrackedConversationOperationResult =
  | ConversationOperationFoundResult
  | ConversationOperationRejectedResult;

export type ReadTrackedConversationOperationResult =
  | ConversationOperationFoundResult
  | ConversationOperationUntrackedResult
  | ConversationOperationMissingResult;

export type RegenerateTrackedConversationOperationResult = SubmitConversationOperationResult;

export type ContinueCapabilityRequestResult = SubmitConversationOperationResult;

export type ResolveTrackedConversationRecoveryResult =
  | ConversationRecoveryResolvedResult
  | ConversationOperationRejectedResult;

export type ResolveTrackedConversationApprovalResult =
  | ConversationApprovalResolvedResult
  | ConversationOperationRejectedResult;

export interface ConversationApprovalResolvedResult {
  readonly kind: "assistant.conversation-approval.resolved";
  readonly decision: ConversationApprovalDecision;
  readonly action: "turn_requeued";
  readonly operation: ReadTrackedConversationOperationResult;
}

export interface ConversationRecoveryResolvedResult {
  readonly kind: "assistant.conversation-recovery.resolved";
  readonly decision: ConversationRecoveryDecision;
  readonly action: "waiting_for_other_recovery" | "turn_requeued" | "turn_abandoned";
  readonly operation: ReadTrackedConversationOperationResult;
}

export interface CancelTrackedConversationOperationResult {
  readonly kind: "assistant.conversation-operation.cancel";
  readonly status:
    | "cancelled"
    | "cancel_requested"
    | "already_terminal"
    | "missing"
    | "target_changed"
    | "untracked";
  readonly operation: ReadTrackedConversationOperationResult;
}

export interface ConversationOperationFoundResult {
  readonly kind: "assistant.conversation-operation.found";
  readonly operation: ConversationOperationReadModel;
  readonly queuedMessages?: readonly QueuedMessageReadModel[];
}

export interface QueuedMessageReadModel {
  readonly kind: "assistant.conversation-queue.item";
  readonly operationId: string;
  readonly sessionId: string;
  readonly state: BackendConversationOperationState;
  readonly text: string;
  readonly revision: number;
  readonly mutable: boolean;
  readonly canSteer: boolean;
  readonly attachmentCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ConversationOperationUntrackedResult {
  readonly kind: "assistant.conversation-operation.untracked";
  readonly sessionId?: string;
  readonly message: string;
}

export interface ConversationOperationMissingResult {
  readonly kind: "assistant.conversation-operation.missing";
  readonly sessionId: string;
  readonly operationId: string;
  readonly message: string;
}

export interface ConversationOperationRejectedResult {
  readonly kind: "assistant.conversation-operation.rejected";
  readonly reason:
    | "provider_not_ready"
    | "idempotency_conflict"
    | "operation_active"
    | "operation_identity_mismatch"
    | "operation_not_terminal"
    | "operation_not_found"
    | "guided_follow_up_not_available"
    | "steering_pending"
    | "steering_not_available"
    | "source_input_missing"
    | "capability_request_not_found"
    | "capability_not_ready"
    | "unsupported_attachment"
    | "no_session"
    | "recovery_not_found"
    | "recovery_revision_stale"
    | "recovery_action_unavailable"
    | "invalid_recovery_payload"
    | "approval_not_found"
    | "approval_revision_stale"
    | "approval_action_unavailable"
    | "invalid_approval_payload";
  readonly message: string;
  readonly sessionId?: string;
  readonly operation?: ConversationOperationReadModel;
}

export interface ConversationOperationReadModel {
  readonly statisticsPending?: boolean;
  readonly statisticsRevision?: number;
  readonly userInputs?: readonly import("@wanex/protocol").ConversationUserInput[];
  readonly conversationMode?: "default" | "plan";
  readonly plan?: NonNullable<Extract<import("@wanex/assistant/backend").BackendConversationOperationReadResult, { readonly kind: "found" }>["operation"]["plan"]>;
  readonly assistant?: import("../assistants.js").AssistantSummary;
  readonly childTasks?: readonly import("./tasks.js").ConversationTask[];
  readonly statistics?: NonNullable<
    Extract<
      import("@wanex/assistant/backend").BackendConversationOperationReadResult,
      { readonly kind: "found" }
    >["operation"]["statistics"]
  >;
  readonly restartBlocked?: boolean;
  readonly kind: "assistant.conversation-operation";
  readonly operationId: string;
  readonly sessionId: string;
  readonly state: BackendConversationOperationState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly finishedAt?: number;
  /** Opaque presentation identity, not a Runtime attempt ID. */
  readonly activeAttemptId?: string;
  readonly transcript: ConversationOperationTranscript;
  readonly result?: ConversationOperationResult;
  readonly error?: ConversationOperationError;
  readonly capabilities: ConversationOperationCapabilities;
  readonly approvals?: ConversationApprovalReview;
  readonly recovery?: ConversationRecoveryReview;
  readonly steering?: ConversationSteeringReview;
}

export interface ConversationSteeringReview {
  readonly pending: readonly ConversationPendingSteer[];
  readonly truncated: boolean;
}

export interface ConversationPendingSteer {
  readonly steeringId: string;
  readonly text: string;
  readonly textTruncated: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ConversationApprovalReview {
  readonly items: readonly ConversationApprovalItem[];
  readonly truncated: boolean;
}

export interface ConversationApprovalItem {
  readonly presentationMessages?: ConversationActivityMessages;
  readonly approvalId: string;
  readonly approvalRevision: number;
  readonly tool: ConversationApprovalTool;
  readonly presentation: ConversationApprovalPresentation;
  readonly attemptCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly availableDecisions: readonly ConversationApprovalDecision[];
}

export interface ConversationApprovalTool {
  readonly titleMessage?: ConversationActivityMessage;
  readonly name: string;
  readonly title: string;
  readonly risk: "read_only" | "mutating" | "external";
  readonly idempotent: boolean;
}

export interface ConversationApprovalPresentation {
  readonly summary: string;
  readonly summaryTruncated: boolean;
  readonly details: readonly ConversationApprovalPresentationDetail[];
  readonly detailsTruncated: boolean;
}

export interface ConversationApprovalPresentationDetail {
  readonly label: string;
  readonly labelTruncated: boolean;
  readonly value: string;
  readonly valueTruncated: boolean;
}

export interface ConversationOperationTranscript {
  readonly rows: readonly ConversationOperationTranscriptRow[];
  readonly totalRows: number;
  readonly truncated: boolean;
}

export interface ConversationOperationTranscriptRow {
  readonly plan?: ConversationOperationReadModel["plan"];
  readonly presentation?: "plan_execution" | "goal_continuation";
  readonly workspaceChanges?: readonly WorkspaceChangeSummary[];
  readonly assistant?: import("../assistants.js").AssistantSummary;
  readonly childTasks?: readonly import("./tasks.js").ConversationTask[];
  readonly process?: {
    /** Exact model from this turn's immutable binding; never the current selection. */
    readonly modelId?: string;
    readonly errorMessage?: string;
    readonly termination?: string;
    readonly key: string;
    readonly state: string;
    readonly createdAt: number;
    readonly finishedAt?: number;
  };
  readonly key: string;
  readonly kind: "input" | "message";
  readonly role: "user" | "assistant" | "tool" | "system";
  readonly status: string;
  readonly parts: readonly ConversationPresentationPart[];
  readonly capabilityRequests: readonly CapabilityRequestInteraction[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ConversationOperationResult {
  readonly assistantText: string;
  readonly assistantTextTruncated: boolean;
  readonly messageCount: number;
}

export type ConversationOperationError =
  | ConversationOperationRuntimeError
  | ConversationOperationCapacityError;

export interface ConversationOperationRuntimeError {
  readonly code: "conversation_operation_failed" | "conversation_operation_recovery_required" | "output_limit" | "content_filter" | "empty_response" | "incomplete_response" | "invalid_tool_call" | "provider_connection_lost" | "provider_request_rejected" | "provider_timeout" | "provider_network" | "provider_server" | "provider_rate_limit" | "provider_access_denied" | "provider_not_found" | "provider_protocol" | "provider_conflict";
  readonly category: "runtime";
  readonly message: string;
}

export interface ConversationOperationCapacityError {
  readonly code: "conversation_context_capacity_exceeded";
  readonly category: "capacity";
  readonly message: string;
  readonly modelEndpointId: string;
  readonly capacity: ConversationOperationCapacityEvidence;
}

export interface ConversationOperationCapacityEvidence {
  readonly reasons: readonly ("input_tokens_exceeded" | "input_resources_exceeded")[];
  readonly inputTokens: number;
  readonly inputTokenCeiling?: number;
  readonly inputResources: number;
  readonly maxInputResources?: number;
  readonly requestedOutputTokens: number;
  readonly compactionAttempted: boolean;
  readonly compactionReason?: string;
}

export interface ConversationOperationCapabilities {
  readonly cancellable: boolean;
  readonly regeneratable: boolean;
  readonly continuable?: boolean;
  readonly steerable: boolean;
  readonly terminal: boolean;
}

export interface ConversationRecoveryReview {
  readonly items: readonly ConversationRecoveryItem[];
  readonly truncated: boolean;
}

export interface ConversationRecoveryItem {
  readonly recoveryId: string;
  readonly recoveryRevision: number;
  readonly tool: ConversationRecoveryTool;
  readonly evidence: ConversationRecoveryEvidence;
  readonly attemptCount: number;
  readonly attempts: readonly ConversationRecoveryAttempt[];
  readonly attemptsTruncated: boolean;
  readonly availableDecisions: readonly ConversationRecoveryDecision[];
}

export interface ConversationRecoveryTool {
  readonly titleMessage?: ConversationActivityMessage;
  readonly name: string;
  readonly title: string;
  readonly risk: "read_only" | "mutating" | "external";
  readonly idempotent: boolean;
}

export interface ConversationRecoveryEvidence {
  readonly message: string;
  readonly messageTruncated: boolean;
  readonly reconciliationRef?: string;
}

export interface ConversationRecoveryAttempt {
  readonly attemptNumber: number;
  readonly state:
    | "running"
    | "suspended"
    | "succeeded"
    | "failed"
    | "cancelled"
    | "interrupted"
    | "recovery_required";
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly finishedAt?: number;
}

export interface ConversationEvents {
  subscribeConversationEvents(listener: ConversationEventListener): ConversationEventUnsubscribe;
}

export type ConversationEventListener = (event: ConversationEvent) => void;

export type ConversationEventUnsubscribe = () => void;

export interface ConversationAssistantPartDeltaEvent {
  readonly outputPhase?: import("@wanex/protocol").AssistantOutputPhase;
  readonly kind: "assistant.conversation.assistant-part-delta";
  readonly sequence: number;
  readonly at: number;
  readonly operationId: string;
  readonly sessionId: string;
  readonly attemptId: string;
  readonly invocationId: string;
  readonly partType: "text" | "reasoning";
  readonly partId: string;
  readonly text: string;
  readonly truncated: boolean;
}

export interface ConversationAttention {
  readonly at: number;
  readonly id: string;
  readonly state: "completed" | "approval" | "failed" | "review";
}

export interface ConversationOperationInvalidatedEvent {
  readonly attention?: ConversationAttention;
  readonly conversationId?: string;
  readonly kind: "assistant.conversation.operation-invalidated";
  readonly sequence: number;
  readonly at: number;
  readonly operationId: string;
  readonly sessionId: string;
  readonly cause:
    | "execution_settled"
    | "execution_suspended"
    | "execution_progress"
    | "queue_changed";
  readonly reconnect?: { readonly attemptId: string; readonly retryCount: number; readonly maxRetries: number }
  readonly completedInvocationId?: string;
}

export type ConversationEvent =
  | ConversationAssistantPartDeltaEvent
  | ConversationOperationInvalidatedEvent;

export interface AnswerConversationUserInputRequest {
  readonly sessionId: string;
  readonly requestId: string;
  readonly response: import("@wanex/protocol").UserInputResponse;
}
