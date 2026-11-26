import type { JsonValue } from "./json.js"
import type { ApplicationScopeBinding } from "./application-scope.js"
import type { ExecutionEnvironmentBinding } from "./execution-environment.js"
import type { MessagePart } from "./message.js"
import type {
  ModelCapabilityRequirement,
  ModelDescriptor,
  ProviderConnection,
  ProviderProtocolDescriptor,
  ProviderState
} from "./provider.js"
import type { ResourceInputEvidence } from "./resource.js"
import type {
  RunControlPolicy,
  SessionInputIntent,
  SessionInputOrigin
} from "./run-control.js"
import type { SchedulerJobRecord } from "./scheduler.js"
import type {
  MessageId,
  PrincipalId,
  ProviderInvocationId,
  SessionAttemptId,
  SessionId,
  SessionInputId,
  SessionTurnId
} from "./ids.js"

export type SessionInputState =
  | "admitted"
  | "control_pending"
  | "promoted"
  | "completed"
  | "failed"
  | "cancelled"
  | "rejected"

export type SessionTurnState =
  | "queued"
  | "running"
  | "waiting"
  | "cancel_requested"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "recovery_required"

export type SessionAttemptState =
  | "running"
  | "suspended"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "recovery_required"

export interface ModelEndpointExecutionBinding {
  readonly reasoningOptionId?: string
  readonly endpointId: string
  readonly endpointDigest: string
  readonly connection: ProviderConnection
  readonly protocol: ProviderProtocolDescriptor
  readonly model: ModelDescriptor
}

export type CapabilityRouteSource = "configured" | "single_candidate"

export interface ModelCapabilityRouteExecutionBinding {
  readonly requirement: ModelCapabilityRequirement
  readonly source: CapabilityRouteSource
  readonly modelEndpoint: ModelEndpointExecutionBinding
}

export interface SessionTurnCompletionBinding {
  /** Omitted: use the admitted model/protocol output policy. Present: an explicit caller limit. */
  readonly maxOutputTokens?: number
}

export interface SessionTurnContextSourceEvidence {
  readonly state: "available" | "unavailable"
  readonly sourceCount: number
  readonly digest: string
}

export interface SessionTurnContextEvidence {
  readonly revision: 1
  readonly instructions?: SessionTurnContextSourceEvidence
  readonly skills?: SessionTurnContextSourceEvidence
}

export interface SessionTurnExecutionBinding {
  readonly digest: string
  readonly createdAt: number
  readonly modelEndpoint: ModelEndpointExecutionBinding
  readonly completion: SessionTurnCompletionBinding
  readonly capabilityRoutes: readonly ModelCapabilityRouteExecutionBinding[]
  readonly resources: readonly ResourceInputEvidence[]
  readonly recovery: SessionTurnRecoveryBinding
  readonly contextEvidence?: SessionTurnContextEvidence
  readonly toolSnapshot?: JsonValue
  readonly permissionSnapshot?: JsonValue
  readonly executionEnvironment?: ExecutionEnvironmentBinding
  readonly workspaceRoots?: readonly SessionTurnWorkspaceRoot[]
  readonly applicationScope?: ApplicationScopeBinding
  readonly admissionConditions?: readonly SessionTurnAdmissionCondition[]
}

export interface SessionTurnWorkspaceRoot {
  readonly workspaceId: string
  readonly rootIdentity: import("./workspace-task.js").WorkspaceTaskRootIdentity
}

export interface SessionTurnAdmissionCondition {
  readonly key: string
  readonly expectedRevision: number | null
  /** SHA-256 of the config value encoded with RFC 8785 (JCS); null requires absence. */
  readonly expectedValueDigest: string | null
}

export interface SessionTurnRecoveryBinding {
  readonly providerMaxAttempts: number
  readonly idempotentToolMaxAttempts: number
}

export interface SessionInput {
  readonly id: SessionInputId
  readonly sessionId: SessionId
  readonly principalId: PrincipalId
  readonly idempotencyKey: string
  readonly content: readonly MessagePart[]
  readonly origin?: SessionInputOrigin
  readonly intent?: SessionInputIntent
  readonly state: SessionInputState
  readonly createdAt: number
}

export interface SessionTurnRecord {
  readonly id: SessionTurnId
  readonly sessionId: SessionId
  readonly primaryInputId: SessionInputId
  readonly jobId: string
  readonly state: SessionTurnState
  readonly executionBinding: SessionTurnExecutionBinding
  readonly maxSteps: number
  readonly currentAttemptId?: SessionAttemptId
  readonly regeneratesTurnId?: SessionTurnId
  readonly cancelRequestedAt?: number
  readonly cancelReason?: string
  readonly result?: JsonValue
  readonly error?: JsonValue
  readonly createdAt: number
  readonly updatedAt: number
  readonly finishedAt?: number
}

export interface SessionAttemptRecord {
  readonly id: SessionAttemptId
  readonly sessionId: SessionId
  readonly turnId: SessionTurnId
  readonly inputId: SessionInputId
  readonly jobId: string
  readonly attemptNumber: number
  readonly workerId: string
  readonly leaseToken: string
  readonly state: SessionAttemptState
  readonly error?: JsonValue
  readonly startedAt: number
  readonly updatedAt: number
  readonly finishedAt?: number
}

export type SessionStatus = "active" | "archived"
export type SessionKind = "chat" | "agent"

export interface SessionScope {
  readonly kind: string
  readonly id: string
}

export interface SessionPageCursor {
  readonly updatedAt: number
  readonly sessionId: SessionId
}

export interface SessionTurnPageCursor {
  readonly createdAt: number
  readonly turnId: SessionTurnId
}

export interface SessionRecord {
  readonly id: SessionId
  readonly title?: string
  readonly kind: SessionKind
  readonly scope?: SessionScope
  readonly status: SessionStatus
  readonly revision: number
  readonly createdAt: number
  readonly updatedAt: number
  readonly archivedAt?: number
  readonly forkedFromSessionId?: SessionId
}

export interface CreateSessionRequest {
  /** Explicit provenance; omitted titles are provisional, supplied titles are user-owned. */
  readonly titleSource?: "fallback" | "user"
  readonly id?: SessionId
  readonly title?: string
  readonly kind?: SessionKind
  readonly scope?: SessionScope
}

export interface ListSessionsRequest {
  readonly unscopedOnly?: boolean
  readonly kind?: SessionKind
  readonly status?: SessionStatus
  readonly updatedBefore?: number
  readonly updatedAfter?: number
  readonly scope?: SessionScope
  readonly before?: SessionPageCursor
  readonly limit?: number
}

export type SessionSearchRole = "user" | "assistant"

export type SessionSearchSourceKind = "desktop" | "channel"

export interface SearchSessionsRequest {
  readonly query: string
  readonly includeArchived?: boolean
  readonly archivedOnly?: boolean
  readonly limit?: number
  readonly role?: SessionSearchRole
  readonly sinceMs?: number
  readonly untilMs?: number
  /** Filter by assistant ID, or `"default"` to match conversations using the default assistant. */
  readonly assistantId?: string
  readonly sourceKind?: SessionSearchSourceKind
  readonly channelId?: string
}

export interface SessionSearchHit {
  readonly sessionId: SessionId
  readonly title: string
  readonly status: SessionStatus
  readonly revision: number
  readonly updatedAt: number
  readonly matchedIn: "title" | "message" | "both"
  readonly snippet?: string
  readonly messageId?: MessageId
  readonly messageRole?: SessionSearchRole
  readonly messageSequence?: number
  readonly messageCreatedAt?: number
  readonly assistantId?: string
  readonly sourceKind?: SessionSearchSourceKind
  readonly channelId?: string
  readonly matchCount?: number
}

export interface RenameSessionRequest {
  readonly sessionId: SessionId
  readonly title: string
  readonly expectedRevision: number
}

/** A durable, one-shot claim for a fresh conversation's provisional title. */
export interface ClaimSessionTitleRequest {
  readonly sessionId: SessionId
  readonly inputId: SessionInputId
  readonly turnId: SessionTurnId
  readonly operationId: string
  readonly fallbackTitle: string
}

export interface FinishSessionTitleRequest {
  readonly sessionId: SessionId
  readonly operationId: string
  /** Omit on failure; the provisional title is retained and the attempt is consumed. */
  readonly title?: string
}

export interface ArchiveSessionRequest {
  readonly sessionId: SessionId
  readonly expectedRevision: number
}

export interface DeleteArchivedSessionRequest {
  readonly sessionId: SessionId
  readonly expectedRevision: number
}

export interface RestoreSessionRequest {
  readonly sessionId: SessionId
  readonly expectedRevision: number
}

export interface SessionForkProvenance {
  readonly sourceSessionId: SessionId
  readonly sourceSessionTitle?: string
  readonly sourceSessionStatus?: SessionStatus
  readonly sourceDeleted: boolean
  readonly sourceMessageId: MessageId
  readonly sourceSequence: number
  readonly forkedMessageCount: number
  readonly forkedAt: number
  readonly siblings?: readonly SessionForkChildSummary[]
}

export interface SessionForkChildSummary {
  readonly sessionId: SessionId
  readonly title?: string
  readonly status: SessionStatus
  readonly sourceMessageId: MessageId
  readonly sourceSequence: number
  readonly createdAt: number
}

export interface ForkSessionRequest {
  readonly sourceSessionId: SessionId
  readonly throughMessageId?: MessageId
  readonly idempotencyKey: string
  readonly title?: string
}

export interface ForkSessionReceipt {
  readonly session: SessionRecord
  readonly fork: SessionForkProvenance
  readonly copiedMessageCount: number
  readonly repeated: boolean
}

export interface AdmitSessionInputRequest {
  readonly id?: SessionInputId
  readonly sessionId: SessionId
  readonly principalId: PrincipalId
  readonly idempotencyKey: string
  readonly content: readonly MessagePart[]
  readonly inputType?: "user" | "system"
  readonly origin?: SessionInputOrigin
  readonly intent?: SessionInputIntent
}

export interface AdmissionReceipt {
  readonly inputId: SessionInputId
  readonly sessionId: SessionId
  readonly durability: "local-durable"
  readonly status: "admitted"
}

/** Optimistic identity for replacing the current transcript suffix. */
export interface SessionHistoryRevisionRequest {
  readonly sourceMessageId: string
  readonly expectedLatestTurnId: string
}

export interface SessionHistoryRevision {
  readonly id: string
  readonly sourceMessageId: string
  readonly replacementTurnId: string
  readonly fromSequence: number
  readonly throughSequence: number
  readonly fromTurnCreatedAt: number
  readonly throughTurnCreatedAt: number
}

export interface SessionHistorySnapshot {
  readonly sessionId: string
  readonly headMessageId?: string
  readonly latestTurnId?: string
  readonly revisions: readonly SessionHistoryRevision[]
  readonly fork?: SessionForkProvenance
  readonly childForks?: readonly SessionForkChildSummary[]
}

export interface SubmitSessionTurnRequest {
  readonly id?: SessionInputId
  readonly turnId?: SessionTurnId
  readonly sessionId: SessionId
  readonly principalId: PrincipalId
  readonly queue?: string
  readonly idempotencyKey: string
  readonly content: readonly MessagePart[]
  readonly inputType?: "user" | "system"
  readonly origin?: SessionInputOrigin
  readonly intent?: SessionInputIntent
  readonly runControlPolicy?: RunControlPolicy
  readonly expectedTurnId?: SessionTurnId
  readonly jobId?: string
  readonly jobIdempotencyKey?: string
  readonly executionBinding: SessionTurnExecutionBinding
  readonly maxSteps?: number
  readonly regeneratesTurnId?: SessionTurnId
  readonly historyRevision?: SessionHistoryRevisionRequest
  readonly scheduledAt?: number
  readonly notBefore?: number
  readonly priority?: number
  readonly budgetGrantId?: string
}

export interface SubmitSessionTurnReceipt {
  readonly admission: AdmissionReceipt
  readonly turn: SessionTurnRecord
  readonly job: SchedulerJobRecord
}

export interface StartSessionTurnAttemptRequest {
  readonly sessionId: SessionId
  readonly turnId: SessionTurnId
  readonly inputId: SessionInputId
  readonly jobId: string
  readonly workerId: string
  readonly leaseToken: string
}

export interface StartSessionTurnAttemptReceipt {
  readonly turn: SessionTurnRecord
  readonly attempt: SessionAttemptRecord
  readonly inputMessage: SessionMessageRecord
}

export type SessionTurnSettlementOutcome =
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "recovery_required"

export interface SettleSessionTurnRequest {
  readonly sessionId: SessionId
  readonly turnId: SessionTurnId
  readonly attemptId: SessionAttemptId
  readonly inputId: SessionInputId
  readonly jobId: string
  readonly workerId: string
  readonly leaseToken: string
  readonly outcome: SessionTurnSettlementOutcome
  readonly providerInvocationId?: ProviderInvocationId
  readonly assistantMessage?: readonly MessagePart[]
  readonly providerState?: readonly ProviderState[]
  readonly result?: JsonValue
  readonly error?: JsonValue
  readonly reason?: string
}

export type ProviderInvocationState =
  | "dispatched"
  | "output_observed"
  | "output_ready"
  | "succeeded"
  | "failed_before_output"
  | "interrupted"
  | "ambiguous"

export interface ProviderInvocationRecord {
  readonly id: ProviderInvocationId
  readonly sessionId: SessionId
  readonly turnId: SessionTurnId
  readonly attemptId: SessionAttemptId
  readonly inputId: SessionInputId
  readonly jobId: string
  readonly step: number
  readonly invocationNumber: number
  readonly executionBindingDigest: string
  readonly requestDigest: string
  readonly inputResources: readonly ResourceInputEvidence[]
  readonly responseCheckpoint?: ProviderResponseCheckpoint
  readonly responseDigest?: string
  readonly state: ProviderInvocationState
  readonly outputObserved: boolean
  readonly providerRequestId?: string
  readonly assistantMessageId?: MessageId
  readonly error?: JsonValue
  readonly startedAt: number
  readonly updatedAt: number
  readonly finishedAt?: number
}

export interface BeginProviderInvocationRequest {
  readonly id?: ProviderInvocationId
  readonly sessionId: SessionId
  readonly turnId: SessionTurnId
  readonly attemptId: SessionAttemptId
  readonly inputId: SessionInputId
  readonly jobId: string
  readonly workerId: string
  readonly leaseToken: string
  readonly step: number
  readonly invocationNumber: number
  readonly requestDigest: string
  readonly inputResources: readonly ResourceInputEvidence[]
}

export interface ProviderResponseCheckpoint {
  /** First invalid argument in a completely received batch; the entire batch is non-executable. */
  readonly rejectedToolCall?: {
    readonly index: number
    readonly code: "invalid_json" | "invalid_object"
    readonly inputBytes: number
    readonly inputSha256: string
  }
  readonly parts: readonly Extract<MessagePart, { readonly type: "text" | "reasoning" | "tool_call" | "resource" }>[]
  readonly providerState: readonly ProviderState[]
  readonly usage?: {
    readonly inputTokens?: number
    readonly outputTokens?: number
    readonly reasoningTokens?: number
    readonly cacheReadTokens?: number
    readonly cacheWriteTokens?: number
    readonly metadata?: Readonly<Record<string, JsonValue>>
  }
  readonly contextUsage?: {
    readonly systemPromptTokens: number
    readonly toolDefinitionTokens: number
    readonly conversationTokens: number
    readonly inputTokens: number
    readonly contextWindowTokens?: number
    readonly inputTokenCeiling?: number
  }
  readonly metrics?: {
    readonly timeToFirstTokenMs?: number
  }
  readonly finish: {
    readonly type: "finish"
    readonly reason: "stop" | "length" | "tool_calls" | "content_filter" | "other"
    readonly rawReason?: string
  }
}

export interface CheckpointProviderInvocationRequest extends MarkProviderInvocationOutputRequest {
  readonly response: ProviderResponseCheckpoint
  readonly responseDigest: string
}

export interface MarkProviderInvocationOutputRequest {
  readonly sessionId: SessionId
  readonly turnId: SessionTurnId
  readonly attemptId: SessionAttemptId
  readonly inputId: SessionInputId
  readonly jobId: string
  readonly workerId: string
  readonly leaseToken: string
  readonly invocationId: ProviderInvocationId
  readonly providerRequestId?: string
}

export interface FinishProviderInvocationRequest {
  readonly sessionId: SessionId
  readonly turnId: SessionTurnId
  readonly attemptId: SessionAttemptId
  readonly inputId: SessionInputId
  readonly jobId: string
  readonly workerId: string
  readonly leaseToken: string
  readonly invocationId: ProviderInvocationId
  readonly outcome: "succeeded" | "failed_before_output" | "interrupted" | "ambiguous"
  readonly assistantMessage?: readonly MessagePart[]
  readonly providerState?: readonly ProviderState[]
  readonly providerRequestId?: string
  readonly error?: JsonValue
}

export interface FinishProviderInvocationReceipt {
  readonly invocation: ProviderInvocationRecord
  readonly assistantMessage?: SessionMessageRecord
}

export type ListProviderInvocationsRequest =
  | { readonly turnId: SessionTurnId; readonly sessionId?: never }
  | { readonly sessionId: SessionId; readonly turnId?: never }

export interface SettleSessionTurnReceipt {
  readonly turn: SessionTurnRecord
  readonly attempt: SessionAttemptRecord
  readonly job: SchedulerJobRecord
  readonly assistantMessage?: SessionMessageRecord
}

export interface RequestSessionTurnCancelRequest {
  readonly sessionId: SessionId
  readonly turnId: SessionTurnId
  readonly inputId: SessionInputId
  readonly jobId: string
  readonly reason: string
}

export interface RequestSessionTurnCancelReceipt {
  readonly status:
    | "cancelled"
    | "cancel_requested"
    | "already_terminal"
    | "missing"
  readonly turn?: SessionTurnRecord
  readonly job?: SchedulerJobRecord
  readonly cascadeJobIds: readonly string[]
}

export interface SessionInputRecord {
  readonly id: SessionInputId
  readonly sessionId: SessionId
  readonly principalId: PrincipalId
  readonly idempotencyKey: string
  readonly inputType: "user" | "system"
  readonly content: readonly MessagePart[]
  readonly origin?: SessionInputOrigin
  readonly intent?: SessionInputIntent
  readonly runControlPolicy?: RunControlPolicy
  readonly expectedTurnId?: SessionTurnId
  readonly status: SessionInputState
  readonly createdAt: number
  readonly updatedAt: number
}

export interface SessionMessageRecord {
  readonly outputPhase?: import("./message.js").AssistantOutputPhase
  readonly id: MessageId
  readonly sessionId: SessionId
  readonly sequence: number
  readonly turnId: SessionTurnId
  readonly attemptId?: SessionAttemptId
  readonly inputId?: SessionInputId
  readonly role: "user" | "assistant" | "tool" | "system"
  readonly status: "completed" | "failed" | "partial"
  readonly content: readonly MessagePart[]
  readonly providerState?: readonly ProviderState[]
  readonly executionBindingDigest: string
  readonly createdAt: number
  readonly updatedAt: number
}

export interface AppendSessionMessageRequest {
  readonly sessionId: SessionId
  readonly turnId: SessionTurnId
  readonly attemptId: SessionAttemptId
  readonly inputId: SessionInputId
  readonly jobId: string
  readonly workerId: string
  readonly leaseToken: string
  readonly idempotencyKey: string
  readonly role: "assistant" | "tool" | "system"
  readonly content: readonly MessagePart[]
  readonly providerState?: readonly ProviderState[]
}

export interface ListSessionInputsRequest {
  readonly sessionId: SessionId
  readonly status?: SessionInputState
  readonly limit?: number
  /** Select transcript inputs: exclude canonical duplicates and unstarted queue entries before applying limit. */
  readonly transcriptInputsOnly?: boolean
}

export interface ListSessionMessagesRequest {
  readonly includeSuperseded?: boolean
  readonly sessionId: SessionId
  readonly beforeSequence?: number
  readonly limit?: number
  readonly turnIds?: readonly SessionTurnId[]
}

export interface ListSessionTurnsRequest {
  readonly sessionId: SessionId
  readonly state?: SessionTurnState
  readonly turnIds?: readonly SessionTurnId[]
  readonly before?: SessionTurnPageCursor
  readonly limit?: number
}

export interface ListSessionAttemptsRequest {
  readonly turnId: SessionTurnId
}

export function isTerminalSessionInputState(
  state: SessionInputState
): boolean {
  return (
    state === "completed" ||
    state === "failed" ||
    state === "cancelled" ||
    state === "rejected"
  )
}

export function isTerminalSessionTurnState(
  state: SessionTurnState
): boolean {
  return (
    state === "succeeded" ||
    state === "failed" ||
    state === "cancelled" ||
    state === "interrupted" ||
    state === "recovery_required"
  )
}
