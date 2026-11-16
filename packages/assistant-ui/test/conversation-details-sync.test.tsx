// @vitest-environment happy-dom
import { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { Action, ActionResult, Snapshot, ConversationReadResult } from "../src/application/model.js";
import type { Client } from "../src/client/contracts.js";
import { useConversationDetails } from "../src/ui/shell/use-conversation-details.js";
import { ConversationStatistics } from "../src/ui/conversation/statistics.js";
let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const snapshot = (sessionId: string, eventCursor = 1) => ({ generatedAt: eventCursor, eventCursor, eventStreamId: "stream", conversation: { sessionId, detailsPending: true, historyRows: [], history: { revision: "revision" } } }) as unknown as Snapshot;
async function fixture() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.useFakeTimers();
  const requests: { signal?: AbortSignal; resolve: (result: ConversationReadResult) => void }[] = [];
  const client = { readConversation: vi.fn((_input, options) => new Promise<ConversationReadResult>(resolve => requests.push({ ...options, resolve }))) } as unknown as Client;
  let current!: Snapshot; let adopt!: (next: Snapshot) => void;
  function Harness() {
    const [value, set] = useState<Snapshot | undefined>(snapshot("a")); const ref = useRef<Snapshot | undefined>(value); ref.current = value!;
    current = value!; adopt = set; useConversationDetails(client, value, ref, set); return <span>{value?.conversation.sessionId}</span>;
  }
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  await act(async () => root.render(<Harness/>));
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  const resolve = (index: number, value: Snapshot) => requests[index]!.resolve({ kind: "web.conversation-read", sessionId: value.conversation.sessionId!, conversation: { ...value.conversation, detailsPending: false } });
  return { client, requests, resolve, adopt, get current() { return current; } };
}
it("publishes readable content before optional details, without replacing newer streamed output", async () => {
  const f = await fixture(); const initial = f.current;
  expect(f.client.readConversation).not.toHaveBeenCalled(); expect(document.body.textContent).toBe("a");
  await act(async () => vi.advanceTimersByTime(0)); expect(f.requests).toHaveLength(1);
  const streaming = { ...initial, conversation: { ...initial.conversation, transientAssistant: { text: "live" } } } as unknown as Snapshot;
  await act(async () => f.adopt(streaming));
  await act(async () => f.resolve(0, initial));
  expect(f.current.eventCursor).toBe(1); expect(f.current.conversation.transientAssistant).toBe(streaming.conversation.transientAssistant);
  expect(f.current.conversation.detailsPending).toBe(false);
});
it("cancels and rejects stale responses after navigation and canonical invalidation", async () => {
  const f = await fixture(); await act(async () => vi.advanceTimersByTime(0)); const first = f.current;
  await act(async () => f.adopt(snapshot("b", 2))); expect(f.requests[0]?.signal?.aborted).toBe(true);
  await act(async () => vi.advanceTimersByTime(0)); await act(async () => f.resolve(0, first));
  expect(f.current.conversation.sessionId).toBe("b"); expect(f.current.conversation.detailsPending).toBe(true);
  await act(async () => f.adopt(snapshot("b", 3))); expect(f.requests[1]?.signal?.aborted).toBe(true);
  await act(async () => f.resolve(1, snapshot("b", 2)));
  expect(f.current.eventCursor).toBe(3); expect(f.current.conversation.detailsPending).toBe(true);
});

it("settles enrichment without replaying a historical compression completion", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.useFakeTimers();
  const core = (revision: number) => ({ ...snapshot("a", revision), conversation: {
    ...snapshot("a", revision).conversation,
    operation: { operationId: "turn", updatedAt: 1, state: "completed" },
  } }) as unknown as Snapshot;
  const statistics = { scope: "session" as const, turns: 3, steps: 4, providerInvocations: 4, reportedInvocations: 4 };
  let revision = 1;
  let current!: Snapshot;
  const client = {
    readSnapshot: vi.fn(async () => core(revision)),
    readConversation: vi.fn(async (): Promise<ConversationReadResult> => ({ kind: "web.conversation-read", sessionId: "a",
      conversation: { ...core(revision).conversation, detailsPending: false,
        operation: { ...core(revision).conversation.operation!, statistics } } })),
    dispatchAction: vi.fn(async (action: Action): Promise<ActionResult> => ({ ok: true, action: action.type,
      snapshot: core(action.type === "refresh-conversation" ? ++revision : revision),
      ...(action.type === "read-context-compaction" ? { output: { kind: "web.context-compaction", result: {
        kind: "assistant.context-compaction", sessionId: "a", state: "succeeded", canCompact: false, operationId: "historical-job",
      } } } : {}),
    })),
  } satisfies Client;
  function Harness() {
    const [value, set] = useState<Snapshot | undefined>(core(1));
    const ref = useRef(value); ref.current = value; current = value!;
    useConversationDetails(client, value, ref, set);
    return <ConversationStatistics client={client} sessionId="a"
      statistics={value?.conversation.operation?.statistics} onSnapshot={set} />;
  }
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(<Harness />));
  for (let i = 0; i < 10; i++) await act(async () => vi.advanceTimersByTimeAsync(50));
  expect(client.dispatchAction.mock.calls.map(([action]) => action.type)).toEqual(["read-context-compaction"]);
  expect(client.readConversation).toHaveBeenCalledTimes(1);
  expect(current.conversation.detailsPending).toBe(false);
  expect(document.querySelector("[data-ui-conversation-statistics]")).not.toBeNull();
});
