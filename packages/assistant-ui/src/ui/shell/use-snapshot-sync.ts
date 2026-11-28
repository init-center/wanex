import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Snapshot, ConversationViewModel } from "../../application/model.js";
import type { Client, ClientEvent } from "../../client/contracts.js";
import { snapshotCoversInvalidation } from "../../client/event-position.js";
import { useConversationDetails } from "./use-conversation-details.js";
import { retainPendingConversationDetails } from "../../application/conversation/details.js";
import { preserveExpandedConversationHistory } from "../../application/conversation/projection.js";
import { appendAssistantPart, checkpointAssistantStream, reconnectAssistantStream, mergeAssistantStreams, shouldDiscardAssistantStream } from "../../application/conversation/stream.js";
import { TransientStreamStore } from "./transient-stream-store.js";
type StreamState = "connecting" | "open" | "reconnecting" | "unavailable";

export function useSnapshotSync(
  client: Client,
  initialSnapshot: Snapshot | undefined,
  onClientEvent?: (event: ClientEvent) => void,
): {
  readonly snapshot: Snapshot | undefined;
  readonly transientStreamStore: TransientStreamStore;
  readonly snapshotError: string | undefined;
  readonly snapshotErrorIsFallback: boolean;
  readonly snapshotRetrying: boolean;
  readonly streamAvailable: boolean;
  readonly streamReconnecting: boolean;
  readonly beginRequest: () => number;
  readonly adoptSnapshot: (
    snapshot: Snapshot,
    requestGeneration: number,
  ) => void;
  readonly adoptArrivedSnapshot: (snapshot: Snapshot) => void;
  readonly retrySnapshot: () => void;
  readonly reportRefreshFailure: (message: string, requestGeneration: number) => void;
} {
  const clientEventObserver = useRef(onClientEvent);
  clientEventObserver.current = onClientEvent;
  const [transientStreamStore] = useState(() => new TransientStreamStore());
  const [snapshot, setSnapshot] = useState<Snapshot | undefined>(
    initialSnapshot,
  );
  const [snapshotError, setSnapshotError] = useState<string | undefined>();
  const [snapshotErrorIsFallback, setSnapshotErrorIsFallback] = useState(false);
  const [snapshotRetrying, setSnapshotRetrying] = useState(false);
  const [snapshotReadAttempt, setSnapshotReadAttempt] = useState(0);
  const [streamState, setStreamState] = useState<StreamState>("open");
  const snapshotRef = useRef(snapshot);
  const requestGeneration = useRef(0);
  const latestAdoptedGeneration = useRef(0);
  const retryInFlight = useRef(false);

  useConversationDetails(client, snapshot, snapshotRef, setSnapshot);

  const beginRequest = useCallback(() => {
    requestGeneration.current += 1;
    return requestGeneration.current;
  }, []);
  const adoptSnapshot = useCallback((
    next: Snapshot,
    generation: number,
  ) => {
    if (generation < latestAdoptedGeneration.current) return;
    latestAdoptedGeneration.current = generation;
    setSnapshotError(undefined);
    setSnapshotErrorIsFallback(false);
    transientStreamStore.syncSnapshot(snapshotRef.current, next);
    const adopted = preserveTransientAssistantContent(snapshotRef.current, next);
    snapshotRef.current = adopted;
    setSnapshot(adopted);
  }, [transientStreamStore]);
  const adoptArrivedSnapshot = useCallback((next: Snapshot) => {
    adoptSnapshot(next, beginRequest());
  }, [adoptSnapshot, beginRequest]);
  const reportRefreshFailure = useCallback((message: string, generation: number) => {
    if (generation >= latestAdoptedGeneration.current) {
      setSnapshotError(message);
      setSnapshotErrorIsFallback(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | undefined;
    let refreshInFlight: Promise<void> | undefined;
    let refreshPending = false;
    let invalidations: (Extract<ClientEvent, { kind: "snapshot-invalidated" }> | undefined)[] = [];
    void start();
    return () => {
      mounted = false;
      unsubscribe?.();
    };

    async function start(): Promise<void> {
      if (initialSnapshot === undefined || snapshotReadAttempt > 0) {
        const generation = beginRequest();
        try {
          const next = snapshotReadAttempt === 0
            ? await (client.readInitialSnapshot?.() ?? client.readSnapshot())
            : await client.readSnapshot();
          if (!mounted) return;
          adoptSnapshot(next, generation);
        } catch (reason) {
          if (mounted) {
            setSnapshotError(errorMessage(reason));
            setSnapshotErrorIsFallback(!(reason instanceof Error));
            setStreamState("unavailable");
            finishRetry();
          }
          return;
        }
      }
      if (!mounted) return;
      setStreamState("open");
      finishRetry();
      unsubscribe = client.subscribe?.((event) => {
        if (event.kind === "snapshot-updated") {
          adoptArrivedSnapshot(event.snapshot);
          invalidations = invalidations.filter(item => !snapshotCoversInvalidation(snapshotRef.current, item));
          refreshPending = invalidations.length > 0;
          return;
        }
        if (event.kind === "stream-state") {
          setStreamState(event.state);
          if (event.state === "unavailable") transientStreamStore.clearAll();
          return;
        }
        setStreamState("open");
        if (event.kind === "assistant-part-delta") {
          const current = snapshotRef.current;
          const matched = current === undefined ? undefined : matchingConversation(current, event);
          if (matched?.operation?.capabilities.terminal === true || matched?.state === "recovery_required") return;
          if (matched?.operation?.activeAttemptId !== undefined && matched.operation.activeAttemptId !== event.attemptId) return;
          clientEventObserver.current?.(event);
          const pending = transientStreamStore.getEntry(event.sessionId);
          const stream = appendAssistantPart(
            pending?.operationId === event.operationId ? pending.stream : matched?.transientAssistant,
            event,
          );
          transientStreamStore.setStream(event.sessionId, event.operationId, stream);
          if (current !== undefined && matchesConversation(current, event)) {
            return;
          }
          scheduleRefresh();
          return;
        }
        if (
          event.kind === "snapshot-invalidated" &&
          event.operationId !== undefined &&
          event.sessionId !== undefined
        ) {
          const pending = transientStreamStore.getEntry(event.sessionId);
          if (event.reconnect !== undefined) {
            const current = snapshotRef.current;
            const matched = current === undefined ? undefined : matchingConversation(current, event);
            if (matched?.operation?.capabilities.terminal !== true && matched?.state !== "recovery_required" &&
                (matched?.operation?.activeAttemptId === undefined || matched.operation.activeAttemptId === event.reconnect.attemptId)) {
              const stream = reconnectAssistantStream(pending?.operationId === event.operationId ? pending.stream : matched?.transientAssistant,
                event.reconnect, event.completedInvocationId, event.reconnect.sequence, event.reconnect.at);
              transientStreamStore.setStream(event.sessionId, event.operationId, stream);
            }
          } else if (pending?.operationId === event.operationId) {
            if (event.completedInvocationId === undefined) {
              transientStreamStore.deleteSession(event.sessionId);
              const current = snapshotRef.current;
              if (current?.conversation.sessionId === event.sessionId && current.conversation.operationId === undefined && current.conversation.transientAssistant !== undefined) {
                const { transientAssistant: _stream, ...conversation } = current.conversation;
                const next = { ...current, conversation };
                snapshotRef.current = next;
                setSnapshot(next);
              }
            } else {
              const stream = checkpointAssistantStream(pending.stream, event.completedInvocationId,
                pending.stream.lastSequence, pending.stream.updatedAt);
              if (stream !== undefined) transientStreamStore.setStreamSilent(event.sessionId, event.operationId, stream);
            }
          }
        }
        scheduleRefresh(event);
      });
    }

    function scheduleRefresh(event?: Extract<ClientEvent, { kind: "snapshot-invalidated" }>): void {
      if (snapshotCoversInvalidation(snapshotRef.current, event)) return;
      if (invalidations.length < 128) invalidations.push(event);
      else invalidations = [undefined];
      if (refreshInFlight !== undefined) {
        refreshPending = true;
        return;
      }
      startRefresh();
    }

    function startRefresh(): void {
      refreshInFlight = refreshCanonicalSnapshot().finally(() => {
        refreshInFlight = undefined;
        if (mounted && refreshPending) startRefresh();
      });
    }

    async function refreshCanonicalSnapshot(): Promise<void> {
      do {
        refreshPending = false;
        const pending = invalidations;
        invalidations = [];
        const generation = latestAdoptedGeneration.current;
        try {
          const next = await client.readSnapshot();
          if (!mounted) return;
          if (generation < latestAdoptedGeneration.current) {
            invalidations.unshift(...pending.filter(event => !snapshotCoversInvalidation(snapshotRef.current, event)));
          } else adoptSnapshot(next, generation);
          invalidations = invalidations.filter(event => !snapshotCoversInvalidation(snapshotRef.current, event));
          refreshPending = invalidations.length > 0;
        } catch (reason) {
          if (mounted) {
            setSnapshotError(errorMessage(reason));
            setSnapshotErrorIsFallback(!(reason instanceof Error));
          }
          return;
        }
      } while (mounted && refreshPending);
    }

    function finishRetry(): void {
      retryInFlight.current = false;
      setSnapshotRetrying(false);
    }
  }, [
    adoptSnapshot,
    adoptArrivedSnapshot,
    beginRequest,
    client,
    initialSnapshot,
    snapshotReadAttempt,
    transientStreamStore,
  ]);

  const retrySnapshot = useCallback(() => {
    if (retryInFlight.current) return;
    retryInFlight.current = true;
    setSnapshotRetrying(true);
    setStreamState("reconnecting");
    setSnapshotReadAttempt((current) => current + 1);
  }, []);

  useEffect(() => {
    const resume = () => {
      if (document.visibilityState === "visible" && streamState === "unavailable") {
        retrySnapshot();
      }
    };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [retrySnapshot, streamState]);

  return {
    snapshot,
    transientStreamStore,
    snapshotError,
    snapshotErrorIsFallback,
    snapshotRetrying,
    streamAvailable: streamState === "open",
    streamReconnecting: streamState === "reconnecting" || snapshotRetrying,
    beginRequest,
    adoptSnapshot,
    adoptArrivedSnapshot,
    retrySnapshot,
    reportRefreshFailure,
  };
}

function mapConversations(snapshot: Snapshot, project: (conversation: ConversationViewModel) => ConversationViewModel): Snapshot {
  const conversation = project(snapshot.conversation);
  const work = snapshot.team.work?.map(item => {
    const updated = project(item.conversation);
    return updated === item.conversation ? item : {...item, conversation: updated};
  });
  const teamChanged = work?.some((item, index) => item !== snapshot.team.work?.[index]) ?? false;
  if (conversation === snapshot.conversation && !teamChanged) return snapshot;
  return {...snapshot, conversation, ...(teamChanged ? {team: {...snapshot.team, work: work!}} : {})};
}

function preserveTransientAssistantContent(current: Snapshot | undefined, candidate: Snapshot): Snapshot {
  if (current === undefined) return candidate;
  return mapConversations(candidate, next => {
    const previous = [current.conversation, ...(current.team.work ?? []).map(item => item.conversation)].find(item => item.sessionId === next.sessionId);
    if (previous === undefined) return next;
    const conversation = retainPendingConversationDetails(
      previous,
      preserveExpandedConversationHistory(previous, next),
    );
    if (shouldDiscardAssistantStream(conversation.state, conversation.operation?.error?.code)) return withoutConversationStream(conversation);
    const transient = previous.transientAssistant;
    if (transient === undefined || candidate.eventStreamId !== current.eventStreamId || conversation.operationId !== previous.operationId ||
      conversation.operation?.activeAttemptId !== undefined && conversation.operation.activeAttemptId !== transient.attemptId) return conversation;
    return {...conversation, transientAssistant: mergeAssistantStreams(transient, conversation.transientAssistant)!};
  });
}

function withoutConversationStream(conversation: ConversationViewModel): ConversationViewModel {
  if (conversation.transientAssistant === undefined) return conversation;
  const {transientAssistant: _stream, ...rest} = conversation;
  return rest;
}

function matchingConversation(snapshot: Snapshot, event: {readonly operationId?: string; readonly sessionId?: string}): ConversationViewModel | undefined {
  if (event.operationId === undefined || event.sessionId === undefined) return undefined;
  return [snapshot.conversation, ...(snapshot.team.work ?? []).map(item => item.conversation)].find(conversation => conversation.operationId === event.operationId && conversation.sessionId === event.sessionId);
}
function matchesConversation(snapshot: Snapshot, event: {readonly operationId?: string; readonly sessionId?: string}): boolean {
  return matchingConversation(snapshot, event) !== undefined;
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : "Web request failed";
}
