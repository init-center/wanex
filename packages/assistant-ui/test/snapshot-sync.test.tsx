// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import type { Client, ClientEvent } from "../src/client/contracts.js";
import { useSnapshotSync } from "../src/ui/shell/use-snapshot-sync.js";

const snapshot = (eventCursor: number, eventStreamId = "stream"): Snapshot => ({
  eventCursor, eventStreamId, conversation: { historyRows: [] }, team: { work: [] },
}) as unknown as Snapshot;
let dispose: (() => Promise<void>) | undefined;
afterEach(async () => { await dispose?.(); vi.unstubAllGlobals(); });
async function fixture() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let state!: ReturnType<typeof useSnapshotSync>;
  let listener!: (event: ClientEvent) => void;
  const reads: ((value: Snapshot) => void)[] = [];
  const client: Client = {
    readSnapshot: vi.fn(() => new Promise<Snapshot>(resolve => reads.push(resolve))),
    dispatchAction: async () => { throw new Error("unused"); },
    subscribe(callback) { listener = callback; return () => {}; },
  };
  const initial = snapshot(1);
  function Harness() { state = useSnapshotSync(client, initial); return null; }
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  await act(async () => root.render(<Harness />));
  dispose = async () => { await act(async () => root.unmount()); host.remove(); };
  return { client, reads, get state() { return state; }, emit: async (event: ClientEvent) => act(async () => listener(event)) };
}
it("adopts a supplied canonical snapshot without another read and ignores covered events", async () => {
  const f = await fixture(); const next = snapshot(5);
  await f.emit({ kind: "snapshot-updated", snapshot: next });
  await f.emit({ kind: "snapshot-invalidated", position: { streamId: "stream", sequence: 5 } });
  expect(f.state.snapshot?.eventCursor).toBe(5);
  expect(f.client.readSnapshot).not.toHaveBeenCalled();
});
it("avoids a second refresh when an action overtakes a read and covers its invalidation", async () => {
  const f = await fixture();
  await f.emit({ kind: "snapshot-invalidated", position: { streamId: "stream", sequence: 2 } });
  await f.emit({ kind: "snapshot-updated", snapshot: snapshot(3) });
  await act(async () => f.reads[0]!(snapshot(2)));
  expect(f.client.readSnapshot).toHaveBeenCalledTimes(1);
  expect(f.state.snapshot?.eventCursor).toBe(3);
});
it.each([undefined, { streamId: "stream", sequence: 4 }, { streamId: "new-stream", sequence: 2 }])(
  "retains uncovered, unknown and changed-stream invalidations: %o", async position => {
    const f = await fixture();
    await f.emit({ kind: "snapshot-invalidated", ...(position ? { position } : {}) });
    await f.emit({ kind: "snapshot-updated", snapshot: snapshot(3) });
    await act(async () => f.reads[0]!(snapshot(2)));
    expect(f.client.readSnapshot).toHaveBeenCalledTimes(2);
    await act(async () => f.reads[1]!(snapshot(4)));
    expect(f.state.snapshot?.eventCursor).toBe(4);
  },
);

it("transitions streamState back to unavailable when retrySnapshot fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let state!: ReturnType<typeof useSnapshotSync>;
  const client: Client = {
    readSnapshot: vi.fn(async () => {
      throw new Error("offline");
    }),
    dispatchAction: async () => {
      throw new Error("unused");
    },
    subscribe() {
      return () => {};
    },
  };
  function Harness() {
    state = useSnapshotSync(client, snapshot(1));
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Harness />));
  dispose = async () => {
    await act(async () => root.unmount());
    host.remove();
  };

  await act(async () => {
    state.retrySnapshot();
  });
  expect(state.snapshotError).toBe("offline");
  expect(state.streamAvailable).toBe(false);
  expect(state.streamReconnecting).toBe(false);
});
