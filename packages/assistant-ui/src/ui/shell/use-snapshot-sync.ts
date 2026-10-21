import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { preserveExpandedConversationHistory } from "../../application/conversation/projection.js";
import { appendAssistantPart, checkpointAssistantStream, mergeAssistantStreams, shouldDiscardAssistantStream,
  type AssistantStream } from "../../application/conversation/stream.js";
const MAX_BUFFERED_CONVERSATIONS = 8;
type StreamState = "connecting" | "open" | "reconnecting" | "unavailable";

interface BufferedAssistantContent {
  readonly operationId: string;
  readonly stream: AssistantStream;
}

export function useSnapshotSync(
  client: Client,
  initialSnapshot: Snapshot | undefined,
): {
  readonly snapshot: Snapshot | undefined;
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
  const [snapshot, setSnapshot] = useState<Snapshot | undefined>(
    initialSnapshot,
  );
  const [snapshotError, setSnapshotError] = useState<string | undefined>();
  const [snapshotErrorIsFallback, setSnapshotErrorIsFallback] = useState(false);
  const [snapshotRetrying, setSnapshotRetrying] = useState(false);
  const [snapshotReadAttempt, setSnapshotReadAttempt] = useState(0);
  const [streamState, setStreamState] = useState<StreamState>("open");
  const snapshotRef = useRef(snapshot);
  const bufferedAssistantContent = useRef(
    new Map<string, BufferedAssistantContent>(),
  );
  const requestGeneration = useRef(0);
  const latestAdoptedGeneration = useRef(0);
  const retryInFlight = useRef(false);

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
    if (snapshotRef.current?.eventStreamId !== next.eventStreamId) {
      bufferedAssistantContent.current.clear();
    }
    const adopted = applyBufferedAssistantContent(
      preserveTransientAssistantContent(snapshotRef.current, next),
      bufferedAssistantContent.current,
    );
    snapshotRef.current = adopted;
    setSnapshot(adopted);
  }, []);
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
            finishRetry();
          }
          return;
        }
      }
      if (!mounted) return;
      setStreamState("open");
      finishRetry();
      unsubscribe = client.subscribe?.((event) => {
        if (event.kind === "stream-state") {
          setStreamState(event.state);
          if (event.state === "unavailable") bufferedAssistantContent.current.clear();
          return;
        }
        setStreamState("open");
        if (event.kind === "assistant-part-delta") {
          const current = snapshotRef.current;
          if (current !== undefined && matchesConversation(current, event) &&
              (current.conversation.operation?.capabilities.terminal === true ||
                current.conversation.state === "recovery_required")) return;
          if (current !== undefined && matchesConversation(current, event) &&
              current.conversation.operation?.activeAttemptId !== undefined &&
              current.conversation.operation.activeAttemptId !== event.attemptId) return;
          bufferAssistantDelta(bufferedAssistantContent.current, event);
          if (current !== undefined) {
            const next = applyBufferedAssistantContent(
              current,
              bufferedAssistantContent.current,
            );
            if (next !== current) {
              snapshotRef.current = next;
              setSnapshot(next);
            }
          }
          if (current !== undefined && matchesConversation(current, event)) return;
          scheduleRefresh();
          return;
        }
        if (
          event.kind === "snapshot-invalidated" &&
          event.operationId !== undefined &&
          event.sessionId !== undefined
        ) {
          const pending = bufferedAssistantContent.current.get(event.sessionId);
          if (pending?.operationId === event.operationId) {
            if (event.completedInvocationId === undefined) {
              bufferedAssistantContent.current.delete(event.sessionId);
              const current = snapshotRef.current;
              if (current?.conversation.sessionId === event.sessionId && current.conversation.operationId === undefined) {
                const { transientAssistant: _stream, ...conversation } = current.conversation;
                const next = { ...current, conversation };
                snapshotRef.current = next;
                setSnapshot(next);
              }
            } else {
              const stream = checkpointAssistantStream(pending.stream, event.completedInvocationId,
                pending.stream.lastSequence, pending.stream.updatedAt);
              if (stream !== undefined) bufferedAssistantContent.current.set(event.sessionId, { ...pending, stream });
            }
          }
        }
        scheduleRefresh();
      });
    }

    function scheduleRefresh(): void {
      if (refreshInFlight !== undefined) {
        refreshPending = true;
        return;
      }
      refreshInFlight = refreshCanonicalSnapshot().finally(() => {
        refreshInFlight = undefined;
        if (mounted && refreshPending) scheduleRefresh();
      });
    }

    async function refreshCanonicalSnapshot(): Promise<void> {
      do {
        refreshPending = false;
        const generation = latestAdoptedGeneration.current;
        try {
          const next = await client.readSnapshot();
          if (!mounted) return;
          adoptSnapshot(next, generation);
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
    beginRequest,
    client,
    initialSnapshot,
    snapshotReadAttempt,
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

function bufferAssistantDelta(
  buffered: Map<string, BufferedAssistantContent>,
  event: Extract<import("../../client/contracts.js").ClientEvent, { kind: "assistant-part-delta" }>,
): void {
  const current = buffered.get(event.sessionId);
  const stream = appendAssistantPart(current?.operationId === event.operationId ? current.stream : undefined, event);
  buffered.delete(event.sessionId);
  buffered.set(event.sessionId, {
    operationId: event.operationId,
    stream,
  });
  while (buffered.size > MAX_BUFFERED_CONVERSATIONS) {
    const oldest = buffered.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    buffered.delete(oldest);
  }
}

function applyBufferedAssistantContent(
  snapshot: Snapshot,
  buffered: ReadonlyMap<string, BufferedAssistantContent>,
): Snapshot {
  if (shouldDiscardAssistantStream(snapshot.conversation.state)) return withoutTransientAssistant(snapshot);
  const sessionId = snapshot.conversation.sessionId;
  if (sessionId === undefined) return snapshot;
  const pending = buffered.get(sessionId);
  if (
    pending === undefined ||
    (snapshot.conversation.operationId !== undefined &&
      snapshot.conversation.operationId !== pending.operationId)
  ) {
    return snapshot;
  }
  if (
      (snapshot.conversation.operation?.activeAttemptId !== undefined &&
        snapshot.conversation.operation.activeAttemptId !== pending.stream.attemptId)) return snapshot;
  const stream = mergeAssistantStreams(pending.stream, snapshot.conversation.transientAssistant)!;
  return { ...snapshot, conversation: { ...snapshot.conversation, transientAssistant: stream } };
}

function preserveTransientAssistantContent(
  current: Snapshot | undefined,
  candidate: Snapshot,
): Snapshot {
  if (current === undefined) return candidate;
  const candidateWithHistory = {
    ...candidate,
    conversation: preserveExpandedConversationHistory(
      current.conversation,
      candidate.conversation,
    ),
  };
  if (shouldDiscardAssistantStream(candidateWithHistory.conversation.state)) return withoutTransientAssistant(candidateWithHistory);
  const transient = current.conversation.transientAssistant;
  if (
    transient === undefined ||
    candidate.eventStreamId !== current.eventStreamId ||
    candidateWithHistory.conversation.operationId !== current.conversation.operationId ||
    candidateWithHistory.conversation.sessionId !== current.conversation.sessionId ||
    (candidateWithHistory.conversation.operation?.activeAttemptId !== undefined &&
      candidateWithHistory.conversation.operation.activeAttemptId !== transient.attemptId)
  ) {
    return candidateWithHistory;
  }
  const stream = mergeAssistantStreams(transient, candidateWithHistory.conversation.transientAssistant)!;
  return {
    ...candidateWithHistory,
    conversation: { ...candidateWithHistory.conversation, transientAssistant: stream },
  };
}

function withoutTransientAssistant(snapshot: Snapshot): Snapshot {
  if (snapshot.conversation.transientAssistant === undefined) return snapshot;
  const {transientAssistant: _stream, ...conversation} = snapshot.conversation;
  return {...snapshot,conversation};
}

function matchesConversation(
  snapshot: Snapshot,
  event: {
    readonly operationId?: string;
    readonly sessionId?: string;
  },
): boolean {
  return event.operationId !== undefined &&
    event.sessionId !== undefined &&
    event.operationId === snapshot.conversation.operationId &&
    event.sessionId === snapshot.conversation.sessionId;
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : "Web request failed";
}
