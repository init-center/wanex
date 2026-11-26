import type { BackendConversationOperationReference } from "@wanex/assistant/backend";

/** Host-owned metadata work; it grants no conversation/tool execution authority. */
export interface SessionTitlesPort {
  request(reference: BackendConversationOperationReference): Promise<void>;
  cancel(sessionId: string): void;
  subscribe(listener: () => void): () => void;
  close(): Promise<void>;
}
