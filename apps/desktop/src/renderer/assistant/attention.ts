import type { ClientEvent } from "@wanex/assistant-ui/client";
import type { AttentionNotification, AttentionTarget } from "../../notifications/bridge.js";

/** Per-directory display state. It never owns or changes execution. */
export class ConversationAttention {
  private readonly seen = new Set<string>();
  private readonly unread = new Map<string, AttentionNotification>();
  private visible: AttentionTarget | undefined;
  private key(target: AttentionTarget): string { return JSON.stringify([target.key, target.generation, target.scope, target.id]); }
  count(): number { return this.unread.size; }
  read(target: AttentionTarget) { return this.unread.get(this.key(target))?.state; }
  view(target: AttentionTarget | undefined): boolean { this.visible = target; return target ? this.unread.delete(this.key(target)) : false; }
  accept(key: string, generation: number, event: ClientEvent): AttentionNotification | undefined {
    if (event.kind !== "snapshot-invalidated" || !event.attention) return undefined;
    const id = event.conversationId ?? event.sessionId;
    if (!id) return undefined;
    const target: AttentionTarget = { key, generation, id, scope: event.conversationId ? "group" : "session" };
    const notice = { id: event.attention.id, state: event.attention.state, target };
    const identity = JSON.stringify([this.key(target), notice.id]);
    if (this.seen.has(identity)) return undefined;
    this.seen.add(identity);
    // Stream cursors own historical admission; remote Host clocks may differ.
    // Connection replacement discards its unread state.
    if (this.seen.size > 4096) this.seen.delete(this.seen.values().next().value!);
    if (this.visible && this.key(this.visible) === this.key(target)) return undefined;
    this.unread.set(this.key(target), notice);
    return notice;
  }
  forget(key: string, generation: number): void {
    for (const [id, notice] of this.unread) if (notice.target.key === key && notice.target.generation === generation) this.unread.delete(id);
  }
}
