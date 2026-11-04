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
