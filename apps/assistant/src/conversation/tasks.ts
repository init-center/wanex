import type { BackendConversationOperationReference } from "@wanex/assistant/backend";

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
  readonly text: string;
  readonly truncated: boolean;
}
export interface ConversationTaskPort {
  read(reference: {
    readonly sessionId: string;
    readonly turnId: string;
  }): Promise<readonly ConversationTask[]>;
  parent(
    reference: BackendConversationOperationReference,
  ): Promise<BackendConversationOperationReference | undefined>;
}
