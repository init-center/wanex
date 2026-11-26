import { describe, expect, it, vi } from "vite-plus/test";
import type { Action, Snapshot } from "@wanex/assistant-ui";
import type { Client, ClientEvent } from "@wanex/assistant-ui/client";
import type { DesktopAssistantRendererBridge, DesktopAssistantEvent } from "../src/assistant/bridge.js";
import { AssistantDirectory } from "../src/renderer/assistant/directory.js";

function snapshot(label: string, sessionId = "same-session"): Snapshot {
  const row = { sessionId, label, kind: "conversation", status: "active", revision: 0, selected: true, archived: false, createdAt: 1, updatedAt: 1 };
  return { kind: "web.snapshot", home: { ok: true }, generatedAt: 1, eventCursor: 1, conversation: { sessionId }, view: { recentSessions: [row], archivedSessions: [] } } as unknown as Snapshot;
}
function fixture() {
  const actions: { location: string; action: Action }[] = [];
  const reads: string[] = [];
  const listeners = new Set<(event: DesktopAssistantEvent) => void>();
  const localListeners = new Set<(event: ClientEvent) => void>();
  const states = new Map([["local", snapshot("Local")], ["a", snapshot("Server A")], ["b", snapshot("Server B")]]);
  const profiles = ["a", "b"].map(profileId => ({ profileId, name: profileId, serverUrl: `https://${profileId}.test/`, credentialConfigured: true, createdAt: 1, updatedAt: 1 }));
  const generations = new Map<number, string>();
  let nextGeneration = 0;
  const local: Client = {
    async readSnapshot() { reads.push("local"); return states.get("local")!; },
    async dispatchAction(action) { actions.push({ location: "local", action }); return { ok: true, action: action.type, snapshot: states.get("local")! }; },
    subscribe(listener) { localListeners.add(listener); return () => { localListeners.delete(listener); }; },
  };
  const bridge: DesktopAssistantRendererBridge = {
    async connectServer({ profileId }) {
      const generation = ++nextGeneration; generations.set(generation, profileId);
      return { generation, location: { kind: "server", profileId, name: profileId }, snapshot: states.get(profileId)! };
    },
    async readNavigation() { return { history: "[]", preferredLocation: "local" }; },
    async writeNavigation() {},
    async disconnectServer(generation) { generations.delete(generation); },
    async readSnapshot(generation) { const key = generations.get(generation)!; reads.push(key); return states.get(key)!; },
    async dispatchAction({ generation, action }) {
      const location = generations.get(generation)!;
      actions.push({ location, action }); return { ok: true, action: action.type, snapshot: states.get(location)! };
    },
    async uploadAttachment() { throw new Error("unused"); },
    async prepareResourceDelivery() { throw new Error("unused"); },
    async releaseResourceDelivery() {}, async openExternalUrl() {},
    subscribe(_generation, listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  const directory = new AssistantDirectory(local, bridge);
  directory.setProfiles(profiles);
  return { directory, profiles, actions, reads, states, bridge,
    emit: (generation: number, event: ClientEvent) => { for (const listener of listeners) listener({ generation, event }); },
  };
}

describe("cross-location conversation directory", () => {
  it("clears off-screen activity even when a different conversation snapshot covers the event cursor", async () => {
    const f = fixture();
    const initial = { ...snapshot("Selected"), eventStreamId: "stream", eventCursor: 1 };
    f.states.set("a", initial);
    const entry = await f.directory.connect("server:a");
    const unsubscribe = entry.client.subscribe?.(() => {});
    f.emit(entry.generation, { kind: "assistant-part-delta", sessionId: "other", operationId: "background", attemptId: "attempt", invocationId: "invocation", partId: "part", partType: "text", text: "working", at: 2, sequence: 2, position: { streamId: "stream", sequence: 2 } });
    expect(entry.activity.read("other")).toBe("running");
    f.states.set("a", { ...initial, eventCursor: 5 });
    await entry.client.readSnapshot();
    expect(entry.activity.read("other")).toBe("running");
    f.emit(entry.generation, { kind: "snapshot-invalidated", sessionId: "other", operationId: "background", cause: "execution_settled", position: { streamId: "stream", sequence: 3 } });
    expect(entry.activity.read("other")).toBeUndefined();
    f.emit(entry.generation, { kind: "assistant-part-delta", sessionId: "other", operationId: "background", attemptId: "attempt", invocationId: "invocation", partId: "part", partType: "text", text: "late", at: 2, sequence: 2, position: { streamId: "stream", sequence: 2 } });
    expect(entry.activity.read("other")).toBeUndefined();
    unsubscribe?.(); f.directory.close();
  });
  it("skips superseded navigation and never publishes its intermediate selection", async () => {
    const f = fixture();
    const entry = await f.directory.connect("server:a");
    let finish!: (value: { ok: true; action: Action["type"]; snapshot: Snapshot }) => void;
    vi.spyOn(f.bridge, "dispatchAction").mockImplementationOnce(async ({ action }) => {
      f.actions.push({ location: "a", action });
      return new Promise(resolve => { finish = resolve; });
    }).mockImplementation(async ({ action }) => {
      f.actions.push({ location: "a", action });
      return { ok: true, action: action.type, snapshot: snapshot("Last", "last") };
    });
    const published: string[] = [];
    const notifications: ClientEvent[] = [];
    const unsubscribe = f.directory.subscribe(() => published.push(entry.snapshot?.conversation.sessionId ?? "none"));
    entry.client.subscribe?.(event => notifications.push(event));
    const first = f.directory.navigate(entry, { type: "select-session", sessionId: "first" });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    await expect(entry.client.dispatchAction({ type: "submit-conversation", input: { text: "must wait" } })).rejects.toThrow("selection is changing");
    const middle = f.directory.navigate(entry, { type: "select-session", sessionId: "middle" });
    const last = f.directory.navigate(entry, { type: "select-session", sessionId: "last" });
    finish({ ok: true, action: "select-session", snapshot: snapshot("First", "first") });
    expect(await Promise.all([first, middle, last])).toEqual([false, false, true]);
    expect(f.actions.map(item => item.action)).toEqual([
      { type: "select-session", sessionId: "first" }, { type: "select-session", sessionId: "last" },
    ]);
    expect(published).not.toContain("first");
    expect(published).not.toContain("middle");
    expect(entry.snapshot?.conversation.sessionId).toBe("last");
    expect(notifications.map(event => event.kind)).toEqual(["snapshot-updated"]);
    unsubscribe(); f.directory.close();
  });

  it("uses action snapshots for covered invalidations but preserves later and unknown events", async () => {
    const f = fixture(); const entry = await f.directory.connect("server:a");
    const notifications: ClientEvent[] = [];
    entry.client.subscribe?.(event => notifications.push(event));
    const covered = { kind: "snapshot-invalidated" as const, position: { streamId: "stream-a", sequence: 10 } };
    const later = { ...covered, position: { streamId: "stream-a", sequence: 11 } };
    const unknown = { kind: "snapshot-invalidated" as const };
    vi.spyOn(f.bridge, "dispatchAction").mockImplementation(async ({ action }) => {
      f.emit(entry.generation, covered); f.emit(entry.generation, later); f.emit(entry.generation, unknown);
      return { ok: true, action: action.type, snapshot: { ...snapshot("Selected"), eventStreamId: "stream-a", eventCursor: 10 } };
    });
    await f.directory.navigate(entry, { type: "select-session", sessionId: "same-session" });
    expect(notifications.map(event => event.kind)).toEqual(["snapshot-updated", "snapshot-invalidated", "snapshot-invalidated"]);
    expect(notifications.slice(1)).toEqual([later, unknown]);
    expect(f.reads).toEqual([]);
    f.directory.close();
  });

  it("does not replay navigation after its connection is replaced", async () => {
    const f = fixture(); const entry = await f.directory.connect("server:a");
    const pending = f.directory.navigate(entry, { type: "select-session", sessionId: "later" });
    f.directory.setProfiles([]);
    expect(await pending).toBe(false);
    expect(f.actions).toEqual([]);
    f.directory.close();
  });

  it("requests readback after an acknowledged action whose aggregate refresh failed, without replay", async () => {
    const f = fixture(); const entry = await f.directory.connect("server:a");
    const notifications: ClientEvent[] = [];
    entry.client.subscribe?.(event => notifications.push(event));
    const dispatch = vi.spyOn(f.bridge, "dispatchAction").mockImplementation(async ({ action }) => ({
      ok: true, action: action.type, snapshot: snapshot("Retained"), snapshotRefresh: { state: "failed", message: "Readback unavailable" },
    }));
    expect(await f.directory.navigate(entry, { type: "select-session", sessionId: "same-session" })).toBe(true);
    expect(notifications.map(event => event.kind)).toEqual(["snapshot-updated", "snapshot-invalidated"]);
    expect(dispatch).toHaveBeenCalledTimes(1);
    f.directory.close();
  });
  it("marks exact background outcomes once using the existing stream and clears replaced connections", async () => {
    const f = fixture();
    const notify = vi.fn(async () => true);
    f.bridge.notifyAttention = notify;
    const a = await f.directory.connect("server:a");
    await a.client.readSnapshot();
    const target = { key: a.key, generation: a.generation, scope: "session" as const, id: "same-session" };
    const event: ClientEvent = { kind: "snapshot-invalidated", sessionId: target.id, attention: { id: "done", at: Date.now(), state: "completed" } };
    f.emit(a.generation, event);
    expect(f.directory.attention.read(target)).toBe("completed");
    expect(notify).not.toHaveBeenCalled(); // opt-in only
    f.directory.setAttentionView(target);
    expect(f.directory.attention.read(target)).toBeUndefined();
    f.emit(a.generation, event);
    expect(f.directory.attention.read(target)).toBeUndefined();
    f.directory.setAttentionView(undefined);
    f.emit(a.generation, { ...event, attention: { ...event.attention!, id: "later" } });
    f.directory.setProfiles([]);
    expect(f.directory.attention.read(target)).toBeUndefined();
    f.directory.close();
  });
  it("routes identical session IDs and drafts to their original connections", async () => {
    const f = fixture();
    const [a, b] = await Promise.all([f.directory.connect("server:a"), f.directory.connect("server:b")]);
    a.drafts.set("same-session", { text: "A draft" }); b.drafts.set("same-session", { text: "B draft" });
    await f.directory.dispatch(a, { type: "select-session", sessionId: "same-session" });
    await f.directory.dispatch(b, { type: "select-session", sessionId: "same-session" });
    await f.directory.dispatch(a, { type: "submit-conversation", input: { sessionId: "same-session", text: "on A" } });
    expect(f.actions.map(value => value.location)).toEqual(["a", "b", "a"]);
    expect(a.drafts.get("same-session")?.text).toBe("A draft");
    expect(b.drafts.get("same-session")?.text).toBe("B draft");
    expect(f.directory.list()).toHaveLength(3);
    f.directory.close();
  });

  it("keeps cached conversations readable offline and rejects all new work without fallback", async () => {
    const f = fixture(); const a = await f.directory.connect("server:a");
    f.emit(a.generation, { kind: "stream-state", state: "unavailable" });
    await expect(f.directory.dispatch(a, { type: "select-session", sessionId: "same-session" })).resolves.toBe(true);
    expect(a.snapshot?.view.recentSessions[0]?.label).toBe("Server A");
    await expect(f.directory.dispatch(a, { type: "select-session", sessionId: "uncached" })).rejects.toThrow("offline");
    await expect(f.directory.dispatch(a, { type: "submit-conversation", input: { text: "do not reroute" } })).rejects.toThrow("offline");
    expect(f.actions).toEqual([]);
    await f.directory.dispatch(f.directory.get("local")!, { type: "submit-conversation", input: { text: "local still works" } });
    expect(f.actions[0]?.location).toBe("local");
    f.directory.close();
  });

  it("keeps the cached view and drafts when reconnecting fails", async () => {
    const f = fixture(); const a = await f.directory.connect("server:a");
    a.drafts.set("same-session", { text: "Still here" });
    vi.spyOn(f.bridge, "readSnapshot").mockRejectedValue(new Error("offline"));
    vi.spyOn(f.bridge, "connectServer").mockRejectedValue(new Error("offline"));
    await expect(f.directory.reconnect("server:a")).rejects.toThrow("offline");
    expect(f.directory.get("server:a")).toBe(a);
    expect(a.unavailable).toBe(true);
    expect(a.drafts.get("same-session")?.text).toBe("Still here");
    await expect(f.directory.dispatch(a, { type: "select-session", sessionId: "same-session" })).resolves.toBe(true);
    f.directory.close();
  });

  it("rejects failed snapshot envelopes without erasing the last conversation or index", async () => {
    const f = fixture(); const a = await f.directory.connect("server:a");
    const before = a.snapshot;
    const failed = { ...snapshot("Unavailable"), home: { ok: false }, conversation: {}, view: { recentSessions: [], archivedSessions: [] } } as unknown as Snapshot;
    f.states.set("a", failed);
    await expect(a.client.readSnapshot()).rejects.toThrow("unavailable");
    await expect(f.directory.reconnect("server:a")).rejects.toThrow("unavailable");
    expect(f.directory.get("server:a")).toBe(a);
    expect(a.snapshot).toBe(before);
    expect(a.index).toBe(before);
    expect(a.unavailable).toBe(true);
    await expect(f.directory.dispatch(a, { type: "select-session", sessionId: "same-session" })).resolves.toBe(true);
    f.directory.close();
  });

  it("restores only the selected conversation after replacing a connection, without replaying work", async () => {
    const f = fixture(); const a = await f.directory.connect("server:a");
    a.drafts.set("same-session", { text: "Preserved" });
    vi.spyOn(f.bridge, "readSnapshot").mockRejectedValueOnce(new Error("connection expired"));
    const replacement = await f.directory.reconnect("server:a");
    expect(replacement).not.toBe(a);
    expect(replacement.drafts.get("same-session")?.text).toBe("Preserved");
    expect(f.actions).toEqual([{ location: "a", action: { type: "select-session", sessionId: "same-session" } }]);
    expect(replacement.snapshot?.conversation.sessionId).toBe("same-session");
    f.directory.close();
  });

  it("discards cached authority and drafts when a profile points to a different server", async () => {
    const f = fixture(); const a = await f.directory.connect("server:a");
    a.drafts.set("same-session", { text: "sensitive local draft" });
    f.directory.setProfiles(f.profiles.map(profile => profile.profileId === "a" ? { ...profile, serverUrl: "https://replacement.test/", updatedAt: 2 } : profile));
    await expect(f.directory.dispatch(a, { type: "refresh" })).rejects.toThrow("changed");
    await expect(a.client.dispatchAction({ type: "refresh" })).rejects.toThrow("unavailable");
    const replacement = await f.directory.connect("server:a");
    expect(replacement).not.toBe(a);
    expect(replacement.drafts.size).toBe(0);
    f.directory.close();
  });

  it("shares connection initialization and refreshes background summaries only on invalidation", async () => {
    const f = fixture();
    const [a, same] = await Promise.all([f.directory.connect("server:a"), f.directory.connect("server:a")]);
    expect(a).toBe(same);
    f.emit(a.generation, { kind: "assistant-part-delta", sessionId: "same-session", operationId: "op", attemptId: "try", invocationId: "invoke", partId: "part", partType: "text", text: "token", at: 1, sequence: 1 });
    expect(f.reads).toEqual([]);
    f.states.set("a", snapshot("Updated A"));
    f.emit(a.generation, { kind: "snapshot-invalidated" });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.reads).toEqual(["a"]);
    expect(a.snapshot?.view.recentSessions[0]?.label).toBe("Updated A");
    f.directory.close();
    f.emit(a.generation, { kind: "snapshot-invalidated" });
    expect(f.reads).toEqual(["a"]);
  });
});


describe("Client-owned pinned conversations", () => {
  function preferences(value: Snapshot, pinnedSessions: string[] = []): Snapshot {
    return { ...value, status: { ok: true, value: { state: { preferences: { theme: "system", density: "comfortable", pinnedSessions } } } } } as unknown as Snapshot;
  }
  it("serializes rapid changes from the latest response and isolates identical IDs across servers", async () => {
    const f = fixture();
    for (const id of ["a", "b"]) f.states.set(id, preferences(f.states.get(id)!));
    vi.spyOn(f.bridge, "dispatchAction").mockImplementation(async ({ generation, action }) => {
      const location = generation === 1 ? "a" : "b";
      expect(action.type).toBe("update-preferences");
      if (action.type !== "update-preferences") throw new Error("Unexpected action");
      await Promise.resolve();
      const next = preferences(f.states.get(location)!, [...action.input.preferences.pinnedSessions!]);
      f.states.set(location, next); f.actions.push({ location, action });
      return { ok: true, action: action.type, snapshot: next };
    });
    try {
      const a = await f.directory.connect("server:a"), b = await f.directory.connect("server:b");
      await expect(Promise.all([f.directory.setPinned(a, "same", true), f.directory.setPinned(a, "second", true), f.directory.setPinned(b, "same", true)])).resolves.toEqual([true, true, true]);
      expect(a.index?.status).toMatchObject({ value: { state: { preferences: { pinnedSessions: ["same", "second"] } } } });
      expect(b.index?.status).toMatchObject({ value: { state: { preferences: { pinnedSessions: ["same"] } } } });
      await f.directory.setPinned(a, "same", false);
      expect(a.index?.status).toMatchObject({ value: { state: { preferences: { pinnedSessions: ["second"] } } } });
      expect(b.index?.status).toMatchObject({ value: { state: { preferences: { pinnedSessions: ["same"] } } } });
    } finally { f.directory.close(); }
  });
  it("refuses queued writes after owner replacement, offline state or the bounded pin limit", async () => {
    const f = fixture(); f.states.set("a", preferences(f.states.get("a")!, Array.from({ length: 256 }, (_, index) => String(index))));
    const a = await f.directory.connect("server:a");
    expect(await f.directory.setPinned(a, "too-many", true)).toBe(false);
    const pending = f.directory.setPinned(a, "0", false);
    f.emit(a.generation, { kind: "stream-state", state: "unavailable" });
    expect(await pending).toBe(false);
    f.directory.setProfiles([]);
    expect(await f.directory.setPinned(a, "0", false)).toBe(false);
    expect(f.actions).toEqual([]);
    f.directory.close();
  });

  it("syncs deduplicated live running, waiting, and unread counts to setTrayStatus on events", async () => {
    const f = fixture();
    const statuses: Array<{ readonly running: number; readonly waiting: number; readonly unread: number }> = [];
    f.bridge.setTrayStatus = async (summary) => {
      statuses.push(summary);
    };
    const initial = { ...snapshot("Selected"), eventStreamId: "stream", eventCursor: 1 };
    f.states.set("a", initial);
    const entry = await f.directory.connect("server:a");
    try {
      // Delta marks session as running
      f.emit(entry.generation, {
        kind: "assistant-part-delta",
        sessionId: "bg-1",
        operationId: "op-1",
        attemptId: "att-1",
        invocationId: "inv-1",
        partId: "part-1",
        partType: "text",
        text: "working",
        at: 2,
        sequence: 2,
        position: { streamId: "stream", sequence: 2 },
      });
      expect(statuses.at(-1)).toEqual({ running: 1, waiting: 0, unread: 0 });

      // Suspended for approval shifts to waiting + unread
      f.emit(entry.generation, {
        kind: "snapshot-invalidated",
        sessionId: "bg-1",
        operationId: "op-1",
        cause: "execution_suspended",
        attention: { id: "att-approval", state: "approval", at: 3 },
        position: { streamId: "stream", sequence: 3 },
      });
      expect(statuses.at(-1)).toEqual({ running: 0, waiting: 1, unread: 1 });

      // Viewing the target clears unread immediately
      f.directory.setAttentionView({
        key: "server:a",
        generation: entry.generation,
        scope: "session",
        id: "bg-1",
      });
      expect(statuses.at(-1)).toEqual({ running: 0, waiting: 1, unread: 0 });

      // Settling execution returns cleanly to idle zeros
      f.emit(entry.generation, {
        kind: "snapshot-invalidated",
        sessionId: "bg-1",
        operationId: "op-1",
        cause: "execution_settled",
        position: { streamId: "stream", sequence: 4 },
      });
      expect(statuses.at(-1)).toEqual({ running: 0, waiting: 0, unread: 0 });
    } finally {
      f.directory.close();
    }
  });
});
