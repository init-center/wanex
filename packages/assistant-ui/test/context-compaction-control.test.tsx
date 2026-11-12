// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { ContextCompactionResult } from "@wanex/assistant";
import type { Action, ActionResult, Snapshot } from "../src/application/model.js";
import type { Client } from "../src/client/contracts.js";
import { ContextCompactionControl } from "../src/ui/conversation/context-compaction-control.js";

let root: Root;
const snapshot = {} as Snapshot;
const eligible: ContextCompactionResult = {
  kind: "assistant.context-compaction",
  sessionId: "session-a",
  state: "idle",
  canCompact: true,
  sourceDigest: "a".repeat(64),
};
const response = (action: Action["type"], result = eligible): ActionResult => ({
  ok: true,
  action,
  snapshot,
  output: { kind: "web.context-compaction", result },
});
const button = () => document.querySelector<HTMLButtonElement>("[data-ui-compact-context]")!;
function clientWith(dispatch: (action: Action) => Promise<ActionResult>): Client {
  return { dispatchAction: vi.fn(dispatch), readSnapshot: vi.fn() };
}
async function render(
  client: Client,
  options: { busy?: boolean; onSnapshot?: (value: Snapshot) => void; sessionId?: string } = {},
) {
  await act(async () =>
    root.render(
      <ContextCompactionControl
        client={client}
        sessionId={options.sessionId ?? "session-a"}
        busy={options.busy}
        onSnapshot={options.onSnapshot}
      >
        <div>Usage bar</div>
      </ContextCompactionControl>,
    ),
  );
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("sends one explicit request, polls only active work and refreshes usage on completion", async () => {
  vi.useFakeTimers();
  let state: ContextCompactionResult = eligible;
  const onSnapshot = vi.fn();
  const client = clientWith(async (action) => {
    if (action.type === "compact-context")
      state = { ...eligible, state: "running", canCompact: false, operationId: "job-a" };
    if (action.type === "refresh-conversation") return { ok: true, action: action.type, snapshot };
    return response(action.type, state);
  });
  await render(client, { onSnapshot });
  expect(button().disabled).toBe(false);
  await act(async () => {
    button().click();
    button().click();
  });
  expect(
    vi
      .mocked(client.dispatchAction)
      .mock.calls.filter(([action]) => action.type === "compact-context"),
  ).toHaveLength(1);
  expect(button().getAttribute("aria-label")).toBe("Compressing");
  expect(button().disabled).toBe(true);
  state = {
    ...eligible,
    state: "succeeded",
    canCompact: false,
    reason: "no_compactable_turns",
    operationId: "job-a",
  };
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(onSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot);
  expect(button().disabled).toBe(true);
  expect(button().title).toBe("No older conversation to compress.");
  expect(document.body.textContent).not.toContain("No older conversation to compress.");
  expect(document.querySelector('[role="status"]')).toBeNull();
  const count = vi.mocked(client.dispatchAction).mock.calls.length;
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(vi.mocked(client.dispatchAction).mock.calls).toHaveLength(count);
});

it("retries an uncertain mutation with its original request identity", async () => {
  let failed = false;
  const client = clientWith(async (action) => {
    if (action.type === "compact-context" && !failed) {
      failed = true;
      throw new Error("Transport interrupted");
    }
    return response(action.type);
  });
  await render(client);
  await act(async () => button().click());
  expect(button().getAttribute("aria-label")).toBe("Retry");
  expect(button().disabled).toBe(false);
  await act(async () => button().click());
  const requests = vi
    .mocked(client.dispatchAction)
    .mock.calls.filter(([action]) => action.type === "compact-context");
  expect(requests).toHaveLength(2);
  const first = requests[0]![0], second = requests[1]![0];
  if (first.type !== "compact-context" || second.type !== "compact-context") throw new Error("Expected compaction actions");
  expect(first.input).toEqual(second.input);
  expect(button().getAttribute("aria-label")).toBe("Compress");
});

it("queries again after a read failure without dispatching compression", async () => {
  let failed = false;
  const client = clientWith(async (action) => {
    if (!failed) {
      failed = true;
      throw new Error("Private diagnostic");
    }
    return response(action.type);
  });
  await render(client);
  expect(button().getAttribute("aria-label")).toBe("Retry");
  expect(document.body.textContent).not.toContain("Private diagnostic");
  await act(async () => button().click());
  expect(vi.mocked(client.dispatchAction).mock.calls.map(([action]) => action.type)).toEqual([
    "read-context-compaction",
    "read-context-compaction",
  ]);
  expect(button().disabled).toBe(false);
});

it("keeps unavailable reasons in the button hint and blocks requests during a reply", async () => {
  const client = clientWith(async (action) =>
    response(action.type, { ...eligible, canCompact: false, reason: "insufficient_savings" }),
  );
  await render(client);
  expect(button().disabled).toBe(true);
  expect(button().title).toBe(
    "Compressing this history would not save enough context.",
  );
  expect(document.querySelector('[role="status"]')).toBeNull();
  await render(client, { busy: true });
  await act(async () => button().click());
  expect(button().title).toBe("Wait for the current work to finish.");
  expect(document.body.textContent).not.toContain("Wait for the current work to finish.");
  expect(
    vi
      .mocked(client.dispatchAction)
      .mock.calls.every(([action]) => action.type === "read-context-compaction"),
  ).toBe(true);
});

it("does not adopt a completed response after its reader has been unmounted", async () => {
  let resolve!: (value: ActionResult) => void;
  const pending = new Promise<ActionResult>((done) => {
    resolve = done;
  });
  const client = clientWith(() => pending);
  const onSnapshot = vi.fn();
  await render(client, { onSnapshot });
  await act(async () => root.render(null));
  await act(async () =>
    resolve(
      response("read-context-compaction", {
        ...eligible,
        state: "succeeded",
        operationId: "late-job",
      }),
    ),
  );
  expect(client.dispatchAction).toHaveBeenCalledTimes(1);
  expect(onSnapshot).not.toHaveBeenCalled();
});

it("rejects status belonging to another session", async () => {
  const client = clientWith(async (action) =>
    response(action.type, { ...eligible, sessionId: "another-session" }),
  );
  await render(client);
  expect(button().getAttribute("aria-label")).toBe("Retry");
  expect(document.body.textContent).not.toContain("another-session");
});

it("retains the mutation when busy changes and resumes status after it completes", async () => {
  let resolve!: (value: ActionResult) => void;
  const pending = new Promise<ActionResult>((done) => {
    resolve = done;
  });
  const client = clientWith((action) =>
    action.type === "compact-context" ? pending : Promise.resolve(response(action.type)),
  );
  await render(client);
  await act(async () => button().click());
  await render(client, { busy: true });
  await act(async () => resolve(response("compact-context")));
  await render(client, { busy: false });
  expect(button().getAttribute("aria-label")).toBe("Compress");
  expect(button().disabled).toBe(false);
});

it("allows a failed progress query to retry its read without starting another task", async () => {
  vi.useFakeTimers();
  let failed = false,
    reads = 0;
  const running = {
    ...eligible,
    state: "running" as const,
    canCompact: false,
    operationId: "active-job",
  };
  const client = clientWith(async (action) => {
    reads++;
    if (reads === 2 && !failed) {
      failed = true;
      throw new Error("Connection interrupted");
    }
    return response(action.type, running);
  });
  await render(client);
  expect(button().disabled).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(button().disabled).toBe(false);
  expect(button().getAttribute("aria-label")).toBe("Retry");
  await act(async () => button().click());
  expect(button().disabled).toBe(true);
  expect(button().getAttribute("aria-label")).toBe("Compressing");
  expect(
    vi
      .mocked(client.dispatchAction)
      .mock.calls.every(([action]) => action.type === "read-context-compaction"),
  ).toBe(true);
});

it("refreshes changed source eligibility and explains why a second explicit click is needed", async () => {
  const client = clientWith(async action => response(action.type, action.type === "compact-context"
    ? { ...eligible, canCompact: false, reason: "source_changed" } : eligible));
  await render(client);
  await act(async () => button().click());
  expect(button().disabled).toBe(false);
  expect(document.body.textContent).toContain("The conversation changed.");
  expect(vi.mocked(client.dispatchAction).mock.calls.filter(([action]) => action.type === "compact-context")).toHaveLength(1);
});

it("stops the exact active operation and leaves a cancelled operation available for a fresh request", async () => {
  const active = {...eligible,state:"running" as const,canCompact:false,operationId:"job-stop"};
  let state: ContextCompactionResult = active;
  const client = clientWith(async action => {
    if(action.type === "cancel-context-compaction") {
      expect(action.input).toEqual({sessionId:"session-a",operationId:"job-stop"});
      state = {...eligible,state:"cancelled",operationId:"job-stop"};
    }
    return response(action.type,state);
  });
  await render(client);
  await act(async () => document.querySelector<HTMLButtonElement>("[data-ui-stop-compaction]")!.click());
  expect(button().disabled).toBe(false);
  expect(button().getAttribute("aria-label")).toBe("Compress");
  expect(document.querySelector("[data-ui-stop-compaction]")).toBeNull();
  expect(vi.mocked(client.dispatchAction).mock.calls.filter(([action]) => action.type === "compact-context")).toHaveLength(0);
});
