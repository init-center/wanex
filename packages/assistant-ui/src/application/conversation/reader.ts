import type { SurfaceClient } from "@wanex/assistant/surface";
import type { ConversationReadRequest, ConversationReadResult } from "../model/contracts.js";
import { applyConversationHistory, projectConversationFromResult } from "./projection.js";

/** Optional presentation only; canonical selection owns the complete page layout. */
export async function readConversation(client: SurfaceClient, request: ConversationReadRequest): Promise<ConversationReadResult> {
  const [history, operation] = await Promise.all([
    client.readSessionTranscript({ sessionId: request.sessionId, includePresentation: true }),
    client.readTrackedConversationOperation({ sessionId: request.sessionId, includePresentation: false }),
  ]);
  if (!history.ok || history.value.kind !== "assistant.session-transcript.found") throw new Error("Conversation history is unavailable");
  if (!operation.ok) throw new Error("Conversation details are unavailable");
  const base = projectConversationFromResult(operation.value);
  return {
    kind: "web.conversation-read",
    sessionId: request.sessionId,
    conversation: applyConversationHistory(base, history.value),
  };
}
