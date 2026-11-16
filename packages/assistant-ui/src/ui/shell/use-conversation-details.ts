import { useEffect, type RefObject, type Dispatch, type SetStateAction } from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { enrichConversation } from "../../application/conversation/details.js";

/** Optional enrichment owns neither canonical cursors nor streamed content. */
export function useConversationDetails(client: Client, snapshot: Snapshot | undefined,
  snapshotRef: RefObject<Snapshot | undefined>, setSnapshot: Dispatch<SetStateAction<Snapshot | undefined>>): void {
  useEffect(() => {
    if (!snapshot?.conversation.detailsPending || snapshot.conversation.sessionId === undefined || client.readConversation === undefined) return;
    const baseline = snapshot;
    const abort = new AbortController();
    // Leave the first frame to the canonical content and its scroll owner.
    const timer = setTimeout(() => {
      void client.readConversation!({ sessionId: baseline.conversation.sessionId! }, { signal: abort.signal }).then(result => {
        const current = snapshotRef.current;
        if (abort.signal.aborted || current === undefined ||
            current.generatedAt !== baseline.generatedAt || current.eventStreamId !== baseline.eventStreamId ||
            current.eventCursor !== baseline.eventCursor || current.conversation.sessionId !== result.sessionId ||
            current.conversation.historyRows !== baseline.conversation.historyRows || current.workspaceFolders !== baseline.workspaceFolders) return;
        const next = { ...current, conversation: enrichConversation(current.conversation, result.conversation) };
        snapshotRef.current = next;
        setSnapshot(next);
      }).catch(() => {
        // An optional read cannot turn an already readable conversation into an error.
        // The next canonical refresh retries; no invented zero usage is published.
      });
    }, 0);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [client, snapshot?.generatedAt, snapshot?.conversation.sessionId, snapshot?.conversation.detailsPending, snapshot?.conversation.historyRows, snapshot?.workspaceFolders]);

}
