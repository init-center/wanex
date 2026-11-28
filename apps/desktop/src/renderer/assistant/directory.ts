import { ConversationCache } from "./conversation-cache.js";
import { NavigationActivity } from "./navigation-activity.js";
import { ConversationAttention } from "./attention.js";
import type { AttentionTarget } from "../../notifications/bridge.js";
import { cleanRows, profileFingerprint, readHistory, writeHistory, type CachedHistory, type HistoryStorage } from "../../assistant/history-cache.js";
import type { Action, Snapshot } from "@wanex/assistant-ui";
import type { Client, ClientEvent } from "@wanex/assistant-ui/client";
import type { DesktopAssistantLocation, DesktopAssistantRendererBridge } from "../../assistant/bridge.js";
import type { DesktopServerProfile } from "../../server/profile.js";
import { createDesktopRemoteAssistantClient } from "./client.js";

type NavigationAction = Extract<Action, { type: "select-session" | "select-team-conversation" | "start-new-conversation" }>;

export interface WorkspaceEntry {
  readonly key: string;
  readonly generation: number;
  readonly location: DesktopAssistantLocation;
  readonly client: Client;
  readonly drafts: Map<string, { readonly text: string; readonly target?: string; readonly admissionKey?: string }>;
  readonly conversations: ConversationCache;
  readonly activity: NavigationActivity;
  readonly workflowDrafts: Map<string, Readonly<Record<string, string>>>;
  invalidate(snapshot?: Snapshot): void;
  snapshot: Snapshot | undefined;
  index: Snapshot | undefined;
  unavailable: boolean;
  dispose(): void;
}

/** A navigation index, never an execution authority. IDs stay inside their owning Client. */
export class AssistantDirectory {
  readonly attention = new ConversationAttention();
  setAttentionView(target: AttentionTarget | undefined): void {
    if (this.attention.view(target)) {
      this.syncAttentionBadge();
      this.changed();
    }
  }
  private lastTrayStatusKey = "0:0:0";
  private syncAttentionBadge(): void {
    void this.bridge?.setAttentionBadge?.(Math.min(999, this.attention.count())).catch(() => {});
    this.syncTrayStatus();
  }
  private syncTrayStatus(): void {
    if (!this.bridge?.setTrayStatus) return;
    let running = 0;
    let waiting = 0;
    for (const entry of this.entries.values()) {
      if (entry.unavailable) continue;
      const counts = entry.activity.counts();
      running += counts.running;
      waiting += counts.waiting;
      const activeTeams = entry.index?.view?.team?.conversations?.filter((group) => group.activeRound).length ?? 0;
      running += activeTeams;
    }
    const summary = {
      running: Math.min(999, running),
      waiting: Math.min(999, waiting),
      unread: Math.min(999, this.attention.count()),
    };
    const nextKey = `${summary.running}:${summary.waiting}:${summary.unread}`;
    if (nextKey === this.lastTrayStatusKey) return;
    this.lastTrayStatusKey = nextKey;
    void this.bridge.setTrayStatus(summary).catch(() => {});
  }
  private readonly entries = new Map<string, WorkspaceEntry>();
  private readonly pending = new Map<string, Promise<WorkspaceEntry>>();
  private readonly navigations = new Map<WorkspaceEntry, { revision: number; running?: number; tail: Promise<boolean> }>();
  private readonly pinChanges = new Map<WorkspaceEntry, Promise<boolean>>();
  private readonly listeners = new Set<() => void>();
  private readonly profiles = new Map<string, DesktopServerProfile>();
  private readonly history: Map<string, CachedHistory>;
  private readonly historyJson = new Map<string, string>();
  private readonly directoryFingerprints = new Map<string, string>();
  private closed = false;
  private revision = 0;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  readonly version = (): number => this.revision;

  constructor(local: Client, private readonly bridge: DesktopAssistantRendererBridge | undefined, private readonly storage?: HistoryStorage) {
    this.history = readHistory(storage);
    for (const [k, value] of this.history) {
      this.historyJson.set(k, JSON.stringify(value));
    }
    this.entries.set("local", this.observe("local", { kind: "local" }, local));
  }

  get preferredLocation(): string { return this.storage?.preferredLocation ?? "local"; }
  rememberLocation(key: string): void { this.storage?.rememberLocation?.(key); }

  list(): readonly WorkspaceEntry[] { return [...this.entries.values()]; }
  get(key: string): WorkspaceEntry | undefined { return this.entries.get(key); }

  summaries(): readonly { key: string; location: DesktopAssistantLocation; recent: Snapshot["view"]["recentSessions"]; archived: Snapshot["view"]["archivedSessions"]; unavailable: boolean }[] {
    const keys = new Set(["local", ...this.profiles.keys()]);
    return [...keys].map(key => {
      const entry = this.entries.get(key);
      const profile = this.profiles.get(key);
      const saved = this.history.get(key);
      return {
        key, location: entry?.location ?? { kind: "server" as const, profileId: profile!.profileId, name: profile!.name },
        recent: entry?.index?.view.recentSessions ?? saved?.recent ?? [],
        archived: entry?.index?.view.archivedSessions ?? saved?.archived ?? [],
        unavailable: entry === undefined || entry.unavailable,
      };
    });
  }

  setProfiles(profiles: readonly DesktopServerProfile[]): void {
    const next = new Map(profiles.map(profile => [`server:${profile.profileId}`, profile]));
    for (const [key, profile] of this.profiles) {
      const replacement = next.get(key);
      if (replacement === undefined || replacement.updatedAt !== profile.updatedAt || replacement.serverUrl !== profile.serverUrl) {
        this.entries.get(key)?.dispose();
        this.entries.delete(key);
      }
    }
    for (const [key, saved] of this.history) {
      const profile = next.get(key);
      if (key !== "local" && (profile === undefined || saved.fingerprint !== profileFingerprint(profile))) this.history.delete(key);
    }
    writeHistory(this.storage, this.history);
    this.profiles.clear();
    for (const [key, profile] of next) this.profiles.set(key, profile);
    this.syncTrayStatus();
    this.changed();
  }

  async connect(key: string, replacing?: WorkspaceEntry): Promise<WorkspaceEntry> {
    if (this.closed) throw new Error("Conversation directory is closed");
    const current = this.entries.get(key);
    if (current !== undefined && current !== replacing) return current;
    const pending = this.pending.get(key);
    if (pending !== undefined) return pending;
    const profile = this.profiles.get(key);
    if (profile === undefined || this.bridge === undefined) throw new Error("Conversation location is unavailable");
    const operation = (async () => {
      const connection = await this.bridge!.connectServer({ profileId: profile.profileId });
      if (!connection.snapshot.home.ok) throw new Error("Conversation location is unavailable");
      if (this.closed || this.profiles.get(key)?.updatedAt !== profile.updatedAt || this.profiles.get(key)?.serverUrl !== profile.serverUrl) throw new Error("Conversation location changed");
      const source = createDesktopRemoteAssistantClient(this.bridge!, connection);
      let snapshot = connection.snapshot;
      if (replacing !== undefined) {
        const selection = replacing.snapshot?.view.selection;
        const sessionId = replacing.snapshot?.conversation.sessionId;
        const action: Action | undefined = selection?.kind === "team"
          ? { type: "select-team-conversation", conversationId: selection.conversationId }
          : sessionId === undefined ? undefined : { type: "select-session", sessionId };
        if (action !== undefined) {
          const result = await source.dispatchAction(action);
          if (!result.ok || !result.snapshot.home.ok) throw new Error("Conversation location is unavailable");
          snapshot = result.snapshot;
        }
      }
      if (this.closed || this.profiles.get(key)?.updatedAt !== profile.updatedAt || this.profiles.get(key)?.serverUrl !== profile.serverUrl) throw new Error("Conversation location changed");
      const entry = this.observe(key, connection.location, source, snapshot, connection.generation);
      if (replacing !== undefined) {
        if (this.entries.get(key) !== replacing) { entry.dispose(); throw new Error("Conversation location changed"); }
        for (const [scope, text] of replacing.drafts) entry.drafts.set(scope, text);
        for (const [scope, draft] of replacing.workflowDrafts) entry.workflowDrafts.set(scope, draft);
        replacing.dispose();
      }
      this.entries.set(key, entry);
      this.history.set(key, { fingerprint: profileFingerprint(profile), recent: cleanRows(snapshot.view.recentSessions), archived: cleanRows(snapshot.view.archivedSessions) });
      writeHistory(this.storage, this.history);
      this.changed();
      return entry;
    })();
    this.pending.set(key, operation);
    try { return await operation; }
    finally { if (this.pending.get(key) === operation) this.pending.delete(key); }
  }

  async reconnect(key: string): Promise<WorkspaceEntry> {
    const previous = this.entries.get(key);
    if (previous === undefined) return this.connect(key);
    try { await previous.client.readSnapshot(); previous.invalidate(previous.snapshot); return previous; }
    catch {
      if (key === "local" || this.bridge === undefined) throw new Error("Conversation location is unavailable");
      if (this.entries.get(key) !== previous) throw new Error("Conversation location changed");
      await this.bridge.disconnectServer(previous.generation);
      // Keep the old read-only view and drafts until the replacement is usable.
      return this.connect(key, previous);
    }
  }

  async navigate(entry: WorkspaceEntry, action: NavigationAction): Promise<boolean> {
    const queue = this.navigations.get(entry) ?? { revision: 0, tail: Promise.resolve(true) };
    const revision = ++queue.revision;
    this.navigations.set(entry, queue);
    const operation = queue.tail.catch(() => false).then(async () => {
      if (revision !== queue.revision || this.closed || this.entries.get(entry.key) !== entry) return false;
      queue.running = revision;
      try {
        const accepted = await this.dispatch(entry, action);
        return revision === queue.revision && accepted;
      } catch (error) {
        if (revision !== queue.revision) return false;
        throw error;
      }
    });
    queue.tail = operation;
    try { return await operation; }
    finally {
      if (queue.tail === operation) {
        this.navigations.delete(entry);
        entry.invalidate(entry.snapshot);
      }
    }
  }

  async dispatch(entry: WorkspaceEntry, action: Action): Promise<boolean> {
    if (this.entries.get(entry.key) !== entry) throw new Error("Conversation location changed");
    if (entry.unavailable) {
      const cached = action.type === "select-session" ? entry.conversations.get(action.sessionId) : action.type === "select-team-conversation" ? entry.conversations.get(`team:${action.conversationId}`) : undefined;
      if (cached === undefined) throw new Error("Conversation location is offline");
      // A cached view never grants authority to run tools or send new work.
      entry.snapshot = cached;
      this.changed();
      return true;
    }
    const result = await entry.client.dispatchAction(action);
    if (!result.ok) throw new Error(result.message);
    if (entry.snapshot === result.snapshot && !this.navigations.has(entry)) entry.invalidate(result.snapshot);
    return true;
  }

  async setPinned(entry: WorkspaceEntry, sessionId: string, pinned: boolean): Promise<boolean> {
    // Read inside the queue: rapid updates to different rows must merge the
    // owning Client's latest preferences, never a render-time copy.
    const previous = this.pinChanges.get(entry) ?? Promise.resolve(true);
    const operation = previous.catch(() => false).then(async () => {
      if (this.closed || this.entries.get(entry.key) !== entry || entry.unavailable) return false;
      const status = entry.index?.status;
      if (!status?.ok || !status.value) return false;
      const ids = status.value.state.preferences.pinnedSessions ?? [];
      if (pinned === ids.includes(sessionId)) return true;
      if (pinned && ids.length >= 256) return false;
      return this.dispatch(entry, { type: "update-preferences", input: { preferences: {
        pinnedSessions: pinned ? [...ids, sessionId] : ids.filter(id => id !== sessionId),
      } } });
    });
    this.pinChanges.set(entry, operation);
    try { return await operation; }
    finally { if (this.pinChanges.get(entry) === operation) this.pinChanges.delete(entry); }
  }

  async setGroupPinned(entry: WorkspaceEntry, conversationId: string, pinned: boolean): Promise<boolean> {
    const previous = this.pinChanges.get(entry) ?? Promise.resolve(true);
    const operation = previous.catch(() => false).then(async () => {
      if (this.closed || this.entries.get(entry.key) !== entry || entry.unavailable) return false;
      const status = entry.index?.status;
      if (!status?.ok || !status.value) return false;
      const ids = status.value.state.preferences.pinnedGroups ?? [];
      if (pinned === ids.includes(conversationId)) return true;
      if (pinned && ids.length >= 256) return false;
      return this.dispatch(entry, { type: "update-preferences", input: { preferences: {
        pinnedGroups: pinned ? [...ids, conversationId] : ids.filter(id => id !== conversationId),
      } } });
    });
    this.pinChanges.set(entry, operation);
    try { return await operation; }
    finally { if (this.pinChanges.get(entry) === operation) this.pinChanges.delete(entry); }
  }

  close(): void {
    this.closed = true;
    for (const entry of this.entries.values()) entry.dispose();
    this.entries.clear();
    this.listeners.clear();
  }

  private changed(): void {
    if (this.closed) return;
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }

  private observe(key: string, location: DesktopAssistantLocation, source: Client, initial?: Snapshot, generation = 0): WorkspaceEntry {
    let disposed = false;
    let readRevision = 0;
    let adoptedRevision = 0;
    let refreshing: Promise<void> | undefined;
    let refreshAgain = false;
    let actionReads = 0;
    let invalidations: Extract<ClientEvent, { kind: "snapshot-invalidated" }>[] = [];
    const listeners = new Set<(event: ClientEvent) => void>();
    const isNavigating = () => this.navigations.has(entry);
    const currentRead = () => {
      const navigation = this.navigations.get(entry);
      const revision = navigation?.revision;
      return () => !disposed && (navigation === undefined
        ? !this.navigations.has(entry)
        : this.navigations.get(entry) === navigation && navigation.revision === revision && navigation.running === revision);
    };
    const covered = (event: Extract<ClientEvent, { kind: "snapshot-invalidated" }>) =>
      event.position !== undefined && entry.snapshot?.eventStreamId === event.position.streamId && entry.snapshot.eventCursor >= event.position.sequence;
    const emit = (event: ClientEvent) => {
      for (const listener of listeners) listener(event);
      if (event.kind === "snapshot-invalidated" && listeners.size === 0) refresh();
    };
    const flush = () => {
      if (disposed || actionReads > 0 || this.navigations.has(entry)) return;
      const pending = invalidations;
      invalidations = [];
      for (const event of pending) if (!covered(event)) emit(event);
    };
    const adopt = (snapshot: Snapshot, revision: number): Snapshot => {
      // Controllers encode transport failures in snapshots instead of rejecting.
      // Such a projection must never replace the last readable conversation/index.
      if (!snapshot.home.ok) throw new Error("Conversation location is unavailable");
      if (!disposed && revision >= adoptedRevision) {
        adoptedRevision = revision;
        entry.activity.snapshot(snapshot);
        entry.snapshot = snapshot;
        entry.index = snapshot;
        const profile = this.profiles.get(key);
        const saved = { fingerprint: profile === undefined ? "local" : profileFingerprint(profile), recent: cleanRows(snapshot.view.recentSessions), archived: cleanRows(snapshot.view.archivedSessions) };
        const savedJson = JSON.stringify(saved);
        const historyChanged = this.historyJson.get(key) !== savedJson;
        if (historyChanged) {
          this.historyJson.set(key, savedJson);
          this.history.set(key, saved); writeHistory(this.storage, this.history);
        }
        const scope = snapshot.view.selection?.kind === "team" ? `team:${snapshot.view.selection.conversationId}` : snapshot.conversation.sessionId;
        if (scope !== undefined) {
          entry.conversations.set(scope, snapshot);
        }
        const wasUnavailable = entry.unavailable;
        entry.unavailable = false;
        this.syncTrayStatus();
        const nextFingerprint = JSON.stringify({
          savedJson,
          selection: snapshot.view?.selection,
          sessionId: snapshot.conversation?.sessionId,
          pinnedGroups: snapshot.status?.ok ? snapshot.status.value?.state?.preferences?.pinnedGroups : undefined,
          groups: (snapshot.team?.conversations ?? []).map(g => [g.conversationId, g.title, g.activeRound, g.updatedAt]),
          activity: entry.activity.counts(),
        });
        if (historyChanged || wasUnavailable || this.directoryFingerprints.get(key) !== nextFingerprint) {
          this.directoryFingerprints.set(key, nextFingerprint);
          this.changed();
        }
      }
      return snapshot;
    };
    const read = async (): Promise<Snapshot> => {
      if (disposed) throw new Error("Conversation location changed");
      const revision = ++readRevision;
      const current = currentRead();
      try { const snapshot = await source.readSnapshot(); return current() ? adopt(snapshot, revision) : entry.snapshot ?? snapshot; }
      catch (error) { if (current()) { entry.unavailable = true; this.syncTrayStatus(); this.changed(); } throw error; }
    };
    const refresh = (): void => {
      if (refreshing !== undefined) { refreshAgain = true; return; }
      refreshing = read().then(() => {}, () => {}).finally(() => {
        refreshing = undefined;
        if (refreshAgain && !disposed) { refreshAgain = false; refresh(); }
      });
    };
    const client: Client = {
      ...source,
      supportsNativeNotifications: this.bridge?.notifyAttention !== undefined,
      async readInitialSnapshot() {
        if (disposed) throw new Error("Conversation location changed");
        if (entry.snapshot !== undefined) return entry.snapshot;
        const revision = ++readRevision;
        return adopt(await (source.readInitialSnapshot?.() ?? source.readSnapshot()), revision);
      },
      readSnapshot: read,
      async dispatchAction(action, options) {
        if (disposed || entry.unavailable) throw new Error("Conversation location is unavailable");
        if (isNavigating() && action.type !== "select-session" && action.type !== "select-team-conversation" && action.type !== "start-new-conversation") throw new Error("Conversation selection is changing");
        const revision = ++readRevision;
        const current = currentRead();
        actionReads += 1;
        try {
          const result = await source.dispatchAction(action, options);
          if (result.ok && action.type === "delete-archived-session") {
            entry.conversations.delete(action.input.sessionId);
            entry.drafts.delete(action.input.sessionId);
            entry.workflowDrafts.delete(action.input.sessionId);
          }
          if (current()) adopt(result.snapshot, revision);
          if (result.snapshotRefresh !== undefined) invalidations.push({ kind: "snapshot-invalidated" });
          return result;
        } finally { actionReads -= 1; flush(); }
      },
      ...(source.uploadAttachment === undefined ? {} : { async uploadAttachment(request: Parameters<NonNullable<Client["uploadAttachment"]>>[0]) {
        if (disposed || entry.unavailable) throw new Error("Conversation location is unavailable");
        if (isNavigating()) throw new Error("Conversation selection is changing");
        const revision = ++readRevision;
        const result = await source.uploadAttachment!(request);
        adopt(result.snapshot, revision);
        return result;
      } }),
      subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    };
    const entry: WorkspaceEntry = {
      key, generation, location, client, drafts: new Map(), workflowDrafts: new Map(), conversations: new ConversationCache(), activity: new NavigationActivity(),
      invalidate: snapshot => {
        if (disposed) return;
        if (snapshot !== undefined) emit({ kind: "snapshot-updated", snapshot });
        else emit({ kind: "snapshot-invalidated" });
        flush();
      }, snapshot: initial, index: initial, unavailable: false,
      dispose: () => { disposed = true; this.attention.forget(key, generation); this.syncAttentionBadge(); remove(); listeners.clear(); },
    };
    const initialScope = initial?.view.selection?.kind === "team" ? `team:${initial.view.selection.conversationId}` : initial?.conversation.sessionId;
    if (initial !== undefined) entry.activity.snapshot(initial);
    if (initial !== undefined && initialScope !== undefined) entry.conversations.set(initialScope, initial);
    const remove = source.subscribe?.(event => {
      if (disposed) return;
      const notice = this.attention.accept(key, generation, event);
      if (notice) {
        this.syncAttentionBadge();
        this.changed();
        const snapshot = entry.snapshot;
        const preferences = snapshot?.settings?.ok ? snapshot.settings.value?.renderer?.preferences : snapshot?.status?.ok ? snapshot.status.value?.state?.preferences : undefined;
        if (preferences?.backgroundNotifications === true) {
          const meta = resolveAttentionMeta(entry.index ?? snapshot, notice.target);
          void this.bridge?.notifyAttention?.({
            ...notice,
            ...(meta.title === undefined ? {} : { title: meta.title }),
            ...(meta.scheduled ? { scheduled: true } : {}),
          }).catch(() => {});
        }
      }
      if (event.kind === "stream-state") {
        entry.unavailable = event.state === "unavailable" || event.state === "reconnecting";
        this.syncTrayStatus();
        this.changed();
      }
      if (entry.activity.event(event)) {
        this.syncTrayStatus();
        this.changed();
      }
      // The visible UI owns its reads. Off-screen entries only refresh on invalidation,
      // never on token deltas or a polling timer.
      if (event.kind === "snapshot-invalidated") {
        if (covered(event)) return;
        if (actionReads > 0 || this.navigations.has(entry)) {
          // Keep bounded fallback evidence; unknown/gap events still force a read.
          if (invalidations.length < 128) invalidations.push(event);
          else invalidations = [{ kind: "snapshot-invalidated" }];
          return;
        }
      }
      emit(event);
    }) ?? (() => {});
    return entry;
  }
}

function resolveAttentionMeta(
  snapshot: Snapshot | undefined,
  target: AttentionTarget,
): { readonly title?: string; readonly scheduled: boolean } {
  if (snapshot === undefined) return { scheduled: false };
  let raw: string | undefined;
  let scheduled = false;
  if (target.scope === "session") {
    const row = snapshot.view.recentSessions.find(item => item.sessionId === target.id)
      ?? snapshot.view.archivedSessions.find(item => item.sessionId === target.id);
    if (row && row.label !== row.sessionId) raw = row.label;
    const schedule = snapshot.view.settings.schedules.schedules.find(
      item => item.status.lastOutcome?.sessionId === target.id,
    );
    scheduled = row?.kind === "schedule" || schedule !== undefined;
    if (!raw && schedule?.title) raw = schedule.title;
  } else {
    raw = snapshot.view.team.conversations.find(item => item.conversationId === target.id)?.title;
  }
  if (!raw) return { scheduled };
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]+/gu, " ").replace(/\s+/gu, " ").trim();
  if (cleaned.length === 0) return { scheduled };
  const title = cleaned.length > 120 ? `${cleaned.slice(0, 119).trimEnd()}…` : cleaned;
  return { title, scheduled };
}
