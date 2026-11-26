import type {
  MessagePartVisibility,
  ModelCapabilityRequirement,
  ResourceKind,
  RunControlPolicy,
  SessionId,
  SessionInputIntent,
  SessionInputOriginKind,
  SessionKind,
  SessionStatus,
  ToolActivityEvidence,
  ToolExecutionState,
} from "@wanex/protocol";
import type { WanexAppExtensionReadModel } from "./types-extension.js";
import type {
  WanexAppModelCapabilityReadinessStatus,
  WanexAppRoutableModelOperation,
} from "./types-model-capability.js";

export interface WanexAppReadModelCommands {
  readRecentSessions(
    request?: WanexAppReadRecentSessionsRequest,
  ): Promise<WanexAppRecentSessionsReadModel>;
  readSessionInputProvenance(
    request: WanexAppReadSessionInputProvenanceRequest,
  ): Promise<WanexAppSessionInputProvenanceReadModel>;
  readSessionTranscript(
    request: WanexAppReadSessionTranscriptRequest,
  ): Promise<WanexAppSessionTranscriptReadModel>;
  readExtensionContributions(): Promise<WanexAppExtensionReadModel>;
}

export interface WanexAppReadRecentSessionsRequest {
  readonly unscopedOnly?: boolean;
  readonly kind?: SessionKind;
  readonly status?: SessionStatus;
  readonly limit?: number;
}

export interface WanexAppRecentSessionsReadModel {
  readonly kind: "wanex-app.recent_sessions";
  readonly limit: number;
  readonly rows: readonly WanexAppRecentSessionRow[];
}

export interface WanexAppRecentSessionRow {
  readonly sessionId: SessionId;
  readonly title?: string;
  readonly kind: SessionKind;
  readonly status: SessionStatus;
  readonly revision: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly archivedAt?: number;
  readonly forkedFromSessionId?: SessionId;
}

export interface WanexAppReadSessionInputProvenanceRequest {
  readonly sessionId: SessionId;
}

export interface WanexAppReadSessionTranscriptRequest {
  /** Read exactly this canonical message, without expanding its turn. Exclusive with pagination. */
  readonly atSequence?: number;
  readonly includeSuperseded?: boolean;
  readonly sessionId: SessionId;
  readonly beforeSequence?: number;
  readonly limit?: number;
}

export interface WanexAppSessionInputProvenanceReadModel {
  readonly sessionId: SessionId;
  readonly rows: readonly WanexAppSessionInputProvenanceRow[];
  readonly hasClientField: boolean;
}

export type WanexAppSessionInputProvenanceKind = SessionInputOriginKind;

export interface WanexAppSessionInputProvenanceRow {
  readonly inputId: string;
  readonly sessionId: SessionId;
  readonly kind: WanexAppSessionInputProvenanceKind;
  readonly label: string;
  readonly sourceRef?: string;
  readonly parentRef?: string;
  readonly intent?: SessionInputIntent;
  readonly runControlPolicy?: RunControlPolicy;
  readonly expectedTurnId?: string;
  readonly metadataKeys: readonly string[];
}

export interface WanexAppSessionTranscriptReadModel {
  readonly history?: import("@wanex/protocol").SessionHistorySnapshot;
  readonly sessionId: SessionId;
  readonly rows: readonly WanexAppSessionTranscriptRow[];
  readonly page: WanexAppSessionTranscriptPage;
}

export interface WanexAppSessionTranscriptPage {
  readonly limit: number;
  readonly hasMore: boolean;
  readonly nextBeforeSequence?: number;
  readonly liveInputsTruncated: boolean;
}

export type WanexAppSessionTranscriptRowKind = "input" | "message";

export type WanexAppSessionTranscriptRole =
  | "user"
  | "assistant"
  | "tool"
  | "system";

export interface WanexAppSessionTranscriptRow {
  readonly plan?: import("./types-conversation-operation.js").WanexAppConversationPlan;
  /** App-owned synthetic confirmation; never execution authority. */
  readonly presentation?: "plan_execution" | "goal_continuation";
  readonly editSource?: { readonly inputId: string; readonly turnId: string; readonly jobId: string; readonly sourceMessageId: string };
  readonly superseded?: boolean;
  readonly process?: { readonly modelId?: string; readonly errorMessage?: string; readonly termination?: string; readonly key: string; readonly state: string; readonly createdAt: number; readonly finishedAt?: number };
  readonly id: string;
  readonly kind: WanexAppSessionTranscriptRowKind;
  readonly recordId: string;
  readonly sessionId: SessionId;
  readonly role: WanexAppSessionTranscriptRole;
  readonly status: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly text: string;
  readonly parts: readonly WanexAppSessionTranscriptPart[];
  readonly inputId?: string;
  readonly sequence?: number;
  readonly turnId?: string;
  readonly regeneratesTurnId?: string;
  readonly attemptId?: string;
}

export type WanexAppSessionTranscriptPart =
  | WanexAppSessionTranscriptContextCompactionPart
  | WanexAppSessionTranscriptTextPart
  | WanexAppSessionTranscriptReasoningPart
  | WanexAppSessionTranscriptToolCallPart
  | WanexAppSessionTranscriptToolResultPart
  | WanexAppSessionTranscriptCapabilityRequestPart
  | WanexAppSessionTranscriptResourcePart
  | WanexAppSessionTranscriptHiddenPart;

export interface WanexAppSessionTranscriptPartBase {
  readonly partId: string;
  readonly type: string;
  readonly visibility: MessagePartVisibility | "default";
}

export interface WanexAppSessionTranscriptTextPart extends WanexAppSessionTranscriptPartBase {
  readonly outputPhase?: import("@wanex/protocol").AssistantOutputPhase;
  readonly type: "text";
  readonly text: string;
}

export interface WanexAppSessionTranscriptReasoningPart extends WanexAppSessionTranscriptPartBase {
  readonly type: "reasoning";
  readonly text?: string;
  readonly hidden: boolean;
}

export interface WanexAppSessionTranscriptContextCompactionPart extends WanexAppSessionTranscriptPartBase {
  readonly type: "context_compaction";
  readonly occurredAt: number;
}

export interface WanexAppSessionTranscriptToolCallPart extends WanexAppSessionTranscriptPartBase {
  readonly type: "tool_call";
  readonly toolCallId: string;
  readonly toolName: string;
  readonly executionState?: ToolExecutionState;
  readonly activity?: ToolActivityEvidence;
}

export interface WanexAppSessionTranscriptToolResultPart extends WanexAppSessionTranscriptPartBase {
  readonly type: "tool_result";
  readonly toolCallId: string;
  readonly isError: boolean;
}

export interface WanexAppSessionTranscriptCapabilityRequestPart extends WanexAppSessionTranscriptPartBase {
  readonly type: "capability_request";
  readonly toolCallId: string;
  readonly operation: WanexAppRoutableModelOperation;
  readonly requirements: readonly WanexAppSessionTranscriptCapabilityRequirement[];
  readonly setupRequired: boolean;
}

export interface WanexAppSessionTranscriptCapabilityRequirement {
  readonly requirement: ModelCapabilityRequirement;
  readonly status: WanexAppModelCapabilityReadinessStatus;
  readonly reason: string;
}

export interface WanexAppSessionTranscriptResourcePart extends WanexAppSessionTranscriptPartBase {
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

export interface WanexAppSessionTranscriptHiddenPart extends WanexAppSessionTranscriptPartBase {
  readonly type: "hidden";
  readonly sourceType: string;
  readonly hidden: true;
}
