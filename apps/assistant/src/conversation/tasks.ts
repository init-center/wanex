import type { BackendConversationOperationReference } from "@wanex/assistant/backend";

export interface ConversationTaskUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
}

export interface ConversationTaskTool {
  readonly id: string;
  readonly name: string;
  readonly state: "pending" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";
  readonly summary?: string;
}

/** Read-only presentation of durable, isolated child work. No execution authority. */
export interface ConversationTask {
  readonly id: string;
  readonly name: string;
  readonly state:
    | "queued"
    | "running"
    | "waiting"
    | "stopping"
    | "succeeded"
    | "failed"
    | "cancelled"
    | "interrupted";
  readonly access?: "read_only" | "isolated" | "isolated_workspace";
  readonly queryOutcome?: "found" | "not_found" | "timeout" | "partial" | "unavailable";
  readonly text: string;
  readonly truncated: boolean;
  readonly preview?: string;
  readonly createdAt?: number;
  readonly finishedAt?: number;
  readonly stepCount?: number;
  readonly usage?: ConversationTaskUsage;
  readonly canCancel?: boolean;
  readonly tools?: readonly ConversationTaskTool[];
}

export interface ConversationTaskDetailTool {
  readonly id: string;
  readonly name: string;
  readonly state: "pending" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";
  readonly summary?: string;
  readonly inputPreview?: string;
  readonly outputPreview?: string;
}

export interface ConversationTaskDetailStep {
  readonly id: string;
  readonly role: "assistant" | "tool";
  readonly createdAt: number;
  readonly reasoning?: string;
  readonly text?: string;
  readonly tools?: readonly ConversationTaskDetailTool[];
}

export interface ConversationTaskDetail {
  readonly kind: "assistant.child-task.detail";
  readonly id: string;
  readonly name: string;
  readonly state: ConversationTask["state"];
  readonly queryOutcome?: ConversationTask["queryOutcome"];
  readonly access?: "read_only" | "isolated" | "isolated_workspace";
  readonly createdAt?: number;
  readonly finishedAt?: number;
  readonly stepCount?: number;
  readonly usage?: ConversationTaskUsage;
  readonly canCancel: boolean;
  readonly prompt: string;
  readonly steps: readonly ConversationTaskDetailStep[];
  readonly truncated: boolean;
}

export interface ReadChildTaskDetailRequest {
  readonly sessionId: string;
  readonly taskId: string;
}

export type ReadChildTaskDetailResult =
  | ConversationTaskDetail
  | {
      readonly kind: "assistant.child-task.missing";
      readonly taskId: string;
    };

export interface CancelChildTaskRequest {
  readonly sessionId: string;
  readonly taskId: string;
  readonly reason?: string;
}

export interface CancelChildTaskResult {
  readonly kind: "assistant.child-task.cancel";
  readonly taskId: string;
  readonly status: "cancel_requested" | "cancelled" | "already_terminal" | "missing";
}

export interface ConversationTaskPort {
  read(reference: {
    readonly sessionId: string;
    readonly turnId: string;
  }): Promise<readonly ConversationTask[]>;
  readMany?(request: {
    readonly sessionId: string;
    readonly turnIds: readonly string[];
  }): Promise<ReadonlyMap<string, readonly ConversationTask[]>>;
  parent(
    reference: BackendConversationOperationReference,
  ): Promise<BackendConversationOperationReference | undefined>;
  readDetail?(request: ReadChildTaskDetailRequest): Promise<ReadChildTaskDetailResult>;
  resolveCancelTarget?(
    request: Pick<CancelChildTaskRequest, "sessionId" | "taskId">,
  ): Promise<BackendConversationOperationReference | undefined>;
}
