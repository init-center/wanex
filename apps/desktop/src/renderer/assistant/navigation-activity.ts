import type { ClientEvent, NavigationSession } from "@wanex/assistant-ui/client";
import type { Snapshot } from "@wanex/assistant-ui";

type Position = { readonly streamId: string; readonly sequence: number };
type Observation = {
  readonly operationId: string;
  readonly activity: NavigationSession["activity"];
  readonly position: Position | undefined;
};

/** Bounded, connection-local observations. No polling, persistence or execution ownership. */
export class NavigationActivity {
  private readonly rows = new Map<string, Observation>();
  private streamId: string | undefined;

  read(sessionId: string): NavigationSession["activity"] { return this.rows.get(sessionId)?.activity; }

  counts(): { readonly running: number; readonly waiting: number } {
    let running = 0;
    let waiting = 0;
    for (const row of this.rows.values()) {
      if (row.activity === "running") running += 1;
      else if (row.activity === "approval" || row.activity === "waiting") waiting += 1;
    }
    return { running, waiting };
  }

  snapshot(snapshot: Snapshot): void {
    if (snapshot.eventStreamId !== this.streamId) {
      this.rows.clear();
      this.streamId = snapshot.eventStreamId;
    }
    const conversation = snapshot.conversation;
    if (!conversation.sessionId) return;
    const position = this.streamId === undefined ? undefined : { streamId: this.streamId, sequence: snapshot.eventCursor };
    const previous = this.rows.get(conversation.sessionId);
    // A read started before a live event must not put that session back in an older state.
    if (previous?.position && position && previous.position.sequence > position.sequence) return;
    if (!conversation.operationId) { this.rows.delete(conversation.sessionId); return; }
    const activity = (conversation.operation?.approvals?.items.length ?? 0) > 0 && ["running", "waiting"].includes(conversation.state) ? "approval"
      : ["running", "queued", "cancel_requested"].includes(conversation.state) ? "running"
      : conversation.state === "waiting" ? "waiting" : undefined;
    this.put(conversation.sessionId, { operationId: conversation.operationId, activity, position });
  }

  event(event: ClientEvent): boolean {
    if (event.kind !== "assistant-part-delta" && event.kind !== "snapshot-invalidated") return false;
    const { sessionId, operationId, position } = event;
    if (!sessionId || !operationId || (event.kind === "snapshot-invalidated" && event.conversationId !== undefined)) return false;
    if (position && this.streamId && position.streamId !== this.streamId) return false;
    const previous = this.rows.get(sessionId);
    if (position && previous?.position && position.sequence <= previous.position.sequence) return false;
    // Without a cursor, only update an operation already known to be live.
    if (!position && (!previous?.activity || previous.operationId !== operationId)) return false;
    let activity: NavigationSession["activity"];
    if (event.kind === "assistant-part-delta") activity = "running";
    else if (event.cause === "execution_settled") {
      if (previous && previous.operationId !== operationId) return false;
      activity = undefined;
    }
    else if (event.cause === "execution_suspended") activity = event.attention?.state === "approval" ? "approval" : undefined;
    else return false; // Progress/queue invalidation alone does not certify execution state.
    this.put(sessionId, { operationId, activity, position: position ?? previous?.position });
    return previous?.activity !== activity;
  }

  private put(sessionId: string, observation: Observation): void {
    this.rows.delete(sessionId);
    // Keep terminal observations too: a delayed delta cannot resurrect an ended operation.
    this.rows.set(sessionId, observation);
    if (this.rows.size > 256) this.rows.delete(this.rows.keys().next().value!);
  }
}
