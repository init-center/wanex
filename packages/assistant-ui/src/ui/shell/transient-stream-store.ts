import { createContext, useCallback, useContext, useSyncExternalStore } from "react";
import type { ConversationViewModel, Snapshot } from "../../application/model.js";
import {
  mergeAssistantStreams,
  shouldDiscardAssistantStream,
  type AssistantStream,
} from "../../application/conversation/stream.js";

const MAX_BUFFERED_CONVERSATIONS = 8;

export interface BufferedAssistantContent {
  readonly operationId: string;
  readonly stream: AssistantStream;
}

interface MergedCacheEntry {
  readonly pending: AssistantStream;
  readonly fallback: AssistantStream;
  readonly merged: AssistantStream;
}

/**
 * Fine-grained external store for high-frequency SSE `assistant-part-delta` updates.
 * Subscribers bind per `sessionId` via `useSyncExternalStore` so streaming tokens
 * update only the active streaming row and live activity indicators instead of
 * re-rendering the root `AppView` tree.
 */
export class TransientStreamStore {
  private readonly entries = new Map<string, BufferedAssistantContent>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly mergedCache = new Map<string, MergedCacheEntry>();

  subscribe(sessionId: string | undefined, listener: () => void): () => void {
    if (sessionId === undefined) return () => {};
    let bucket = this.listeners.get(sessionId);
    if (bucket === undefined) {
      bucket = new Set();
      this.listeners.set(sessionId, bucket);
    }
    bucket.add(listener);
    return () => {
      const current = this.listeners.get(sessionId);
      if (current === undefined) return;
      current.delete(listener);
      if (current.size === 0) this.listeners.delete(sessionId);
    };
  }

  getEntry(sessionId: string): BufferedAssistantContent | undefined {
    return this.entries.get(sessionId);
  }

  setStream(sessionId: string, operationId: string, stream: AssistantStream): void {
    const evicted = this.writeStream(sessionId, operationId, stream);
    if (evicted === undefined) return;
    this.notify(sessionId);
    for (const id of evicted) this.notify(id);
  }

  /**
   * Updates the buffered stream without notifying subscribers immediately.
   * Used for invocation checkpoints right before a canonical snapshot fetch so
   * streamed reasoning/process UI stays mounted until canonical rows arrive.
   */
  setStreamSilent(sessionId: string, operationId: string, stream: AssistantStream): void {
    this.writeStream(sessionId, operationId, stream);
  }

  private writeStream(
    sessionId: string,
    operationId: string,
    stream: AssistantStream,
  ): readonly string[] | undefined {
    const previous = this.entries.get(sessionId);
    if (previous?.operationId === operationId && previous.stream === stream) return undefined;
    this.entries.delete(sessionId);
    this.entries.set(sessionId, { operationId, stream });
    this.mergedCache.delete(sessionId);
    const evicted: string[] = [];
    while (this.entries.size > MAX_BUFFERED_CONVERSATIONS) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
      this.mergedCache.delete(oldest);
      evicted.push(oldest);
    }
    return evicted;
  }

  deleteSession(sessionId: string): void {
    if (!this.entries.delete(sessionId)) return;
    this.mergedCache.delete(sessionId);
    this.notify(sessionId);
  }

  clearAll(): void {
    if (this.entries.size === 0) return;
    const affected = [...this.entries.keys()];
    this.entries.clear();
    this.mergedCache.clear();
    for (const sessionId of affected) this.notify(sessionId);
  }

  syncSnapshot(previous: Snapshot | undefined, next: Snapshot): void {
    if (previous !== undefined && previous.eventStreamId !== next.eventStreamId) {
      this.clearAll();
    }
    const conversations = [
      next.conversation,
      ...(next.team.work ?? []).map((item) => item.conversation),
    ];
    const activeBySession = new Map<string, ConversationViewModel[]>();
    for (const conversation of conversations) {
      const sessionId = conversation.sessionId;
      if (sessionId === undefined) continue;
      const list = activeBySession.get(sessionId);
      if (list === undefined) activeBySession.set(sessionId, [conversation]);
      else list.push(conversation);
    }
    for (const [sessionId, group] of activeBySession) {
      const existing = this.entries.get(sessionId);
      const anyRetainsExisting =
        existing !== undefined &&
        group.some(
          (conversation) =>
            !shouldDiscardAssistantStream(conversation.state, conversation.operation?.error?.code) &&
            (conversation.operationId === undefined || conversation.operationId === existing.operationId) &&
            (conversation.operation?.activeAttemptId === undefined ||
              conversation.operation.activeAttemptId === existing.stream.attemptId),
        );
      if (existing !== undefined && !anyRetainsExisting) {
        this.deleteSession(sessionId);
      }
      for (const conversation of group) {
        if (
          shouldDiscardAssistantStream(conversation.state, conversation.operation?.error?.code) ||
          conversation.transientAssistant === undefined ||
          conversation.operationId === undefined
        ) {
          continue;
        }
        const current = this.entries.get(sessionId);
        const merged = mergeAssistantStreams(
          current?.operationId === conversation.operationId ? current.stream : undefined,
          conversation.transientAssistant,
        );
        if (merged !== undefined) {
          this.setStream(sessionId, conversation.operationId, merged);
        }
      }
    }
  }

  getStreamForConversation(conversation: ConversationViewModel): AssistantStream | undefined {
    if (shouldDiscardAssistantStream(conversation.state, conversation.operation?.error?.code)) {
      return undefined;
    }
    const fallback = conversation.transientAssistant;
    const sessionId = conversation.sessionId;
    const pending = sessionId === undefined ? undefined : this.entries.get(sessionId);
    if (
      pending === undefined ||
      (conversation.operationId !== undefined && conversation.operationId !== pending.operationId) ||
      (conversation.operation?.activeAttemptId !== undefined &&
        conversation.operation.activeAttemptId !== pending.stream.attemptId)
    ) {
      return fallback;
    }
    if (fallback === undefined) return pending.stream;
    const cached = this.mergedCache.get(sessionId!);
    if (cached !== undefined && cached.pending === pending.stream && cached.fallback === fallback) {
      return cached.merged;
    }
    const merged = mergeAssistantStreams(pending.stream, fallback)!;
    this.mergedCache.set(sessionId!, { pending: pending.stream, fallback, merged });
    return merged;
  }

  private notify(sessionId: string): void {
    const bucket = this.listeners.get(sessionId);
    if (bucket === undefined) return;
    for (const listener of [...bucket]) listener();
  }
}

export const TransientStreamContext = createContext<TransientStreamStore | undefined>(undefined);

export function useTransientAssistant(
  conversation: ConversationViewModel,
  active = true,
): AssistantStream | undefined {
  const store = useContext(TransientStreamContext);
  const sessionId = active && store !== undefined ? conversation.sessionId : undefined;
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      store === undefined || sessionId === undefined
        ? () => {}
        : store.subscribe(sessionId, onStoreChange),
    [store, sessionId],
  );
  const getSnapshot = () =>
    store === undefined
      ? conversation.transientAssistant
      : store.getStreamForConversation(conversation);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Subscribes only to the active transient attempt identity (`string | undefined`).
 * Because `useSyncExternalStore` compares primitive return values with `Object.is`,
 * streaming tokens within the same attempt never re-render the subscriber.
 */
export function useTransientAttemptId(
  conversation: ConversationViewModel | undefined,
  active = true,
  storeOverride?: TransientStreamStore,
): string | undefined {
  const contextStore = useContext(TransientStreamContext);
  const store = storeOverride ?? contextStore;
  const sessionId = active && store !== undefined ? conversation?.sessionId : undefined;
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      store === undefined || sessionId === undefined
        ? () => {}
        : store.subscribe(sessionId, onStoreChange),
    [store, sessionId],
  );
  const getSnapshot = () => {
    if (!active || conversation === undefined) return undefined;
    const stream =
      store === undefined
        ? conversation.transientAssistant
        : store.getStreamForConversation(conversation);
    return stream?.attemptId;
  };
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
