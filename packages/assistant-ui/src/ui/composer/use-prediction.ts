import { useEffect, useRef, useState } from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client, ClientEvent } from "../../client/contracts.js";

/** Predictions belong to an observed completion, never to opening old history. */
export function useComposerPrediction(options: {
  readonly client: Client;
  readonly snapshot: Snapshot | undefined;
  readonly draft: string;
  readonly blocked: boolean;
  readonly assistantChanged: boolean;
}) {
  const { client, snapshot, draft, blocked } = options;
  const enabled = (snapshot?.settings.ok ? snapshot.settings.value?.renderer.preferences.composerPredictions : snapshot?.status.ok ? snapshot.status.value?.state.preferences.composerPredictions : false) === true;
  const conversation = snapshot?.conversation;
  const sessionId = conversation?.sessionId;
  const operationId = conversation?.operationId;
  const key = sessionId && operationId ? JSON.stringify([sessionId, operationId]) : undefined;
  const model = JSON.stringify(snapshot?.modelEndpoints.ok ? snapshot.modelEndpoints.value : null);
  const source = JSON.stringify([key, model, conversation?.history]);
  const allowed = enabled && !blocked && draft.length === 0 && snapshot?.view.selection?.kind !== "team";
  const observed = useRef(new Set<string>());
  const attempted = useRef(new Set<string>());
  const selection = JSON.stringify(snapshot?.view.selection);
  const admitted = useRef<string | undefined>(undefined);
  const selected = useRef(selection);
  if (selected.current !== selection) {
    observed.current.clear();
    if (key && admitted.current === key) observed.current.add(key);
    selected.current = selection;
  }
  const latest = useRef({ key, source, allowed });
  latest.current = { key, source, allowed };
  const [prediction, setPrediction] = useState<{ readonly source: string; readonly text: string; readonly assistantBound?: true }>();

  function onEvent(event: ClientEvent): void {
    const current = latest.current;
    if (event.kind === "assistant-part-delta" && current.allowed && document.visibilityState !== "hidden") {
      const eventKey = JSON.stringify([event.sessionId, event.operationId]);
      if (current.key === eventKey) observed.current.add(eventKey);
    }
  }

  useEffect(() => {
    if (!key || !sessionId || !operationId || !enabled || snapshot?.view.selection?.kind === "team") return;
    if (document.visibilityState !== "hidden" && (conversation?.state === "running" || conversation?.state === "queued")) {
      observed.current.add(key);
      return;
    }
    if (conversation?.state !== "succeeded" || !observed.current.has(key) || attempted.current.has(key)) return;
    attempted.current.add(key);
    if (attempted.current.size > 128) attempted.current.delete(attempted.current.values().next().value!);
    observed.current.delete(key);
    if (admitted.current === key) admitted.current = undefined;
    const port = client.composerPredictions;
    if (!allowed || !port || document.visibilityState === "hidden") return;
    const requestId = crypto.randomUUID();
    let live = true;
    let started = false;
    const cancel = () => {
      live = false;
      clearTimeout(timer);
      setPrediction(current => current?.source === source ? undefined : current);
      if (started) void port.cancel({ requestId }).catch(() => {});
    };
    const timer = setTimeout(() => {
      if (!live || !latest.current.allowed || latest.current.source !== source) return;
      started = true;
      void port.request({ sessionId, operationId, requestId }).then(result => {
        if (live && latest.current.allowed && latest.current.source === source && result.operationId === operationId && result.text) {
          setPrediction({ source, text: result.text, ...(result.assistantBound ? { assistantBound: true } : {}) });
        }
      }).catch(() => {});
    }, 450);
    const visibility = () => { if (document.visibilityState === "hidden") cancel(); };
    document.addEventListener("visibilitychange", visibility);
    return () => { document.removeEventListener("visibilitychange", visibility); cancel(); };
  }, [client, enabled, key, sessionId, operationId, conversation?.state, allowed, source, snapshot?.view.selection?.kind]);

  return {
    onAdmission(next: Snapshot): void {
      const nextConversation = next.conversation;
      if (enabled && nextConversation.sessionId && nextConversation.operationId && next.view.selection?.kind !== "team" && document.visibilityState !== "hidden") {
        admitted.current = JSON.stringify([nextConversation.sessionId, nextConversation.operationId]);
        observed.current.add(admitted.current);
      }
    },
    onEvent,
    text: allowed && conversation?.state === "succeeded" && prediction?.source === source &&
      (!prediction.assistantBound || !options.assistantChanged) ? prediction.text : undefined,
    dismiss() { setPrediction(undefined); },
  };
}
