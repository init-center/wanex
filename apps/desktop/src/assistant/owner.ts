import type { DesktopNavigationStore } from "./navigation-store.js";
import type { AssistantAgentHostClient } from "@wanex/assistant-host";
import {
  createController,
  parseRequest,
  projectSurfaceEvent,
  type ActionResult,
  type Controller,
  type Snapshot,
} from "@wanex/assistant-ui";
import type {
  AttachmentUploadRequest,
  AttachmentUploadResult,
  ClientEvent,
  PreparedResourceDelivery,
} from "@wanex/assistant-ui/client";
import type {
  DesktopServerAssistantConnection,
  DesktopServerConnectionEvent,
  DesktopServerConnectionManager,
} from "../server/connection-manager.js";
import type {
  DesktopAssistantConnection,
  DesktopAssistantEvent,
} from "./bridge.js";
import type { DesktopAssistantResourceRelay } from "./resource-relay.js";
import type { DesktopServerAttachmentTransport } from "../server/attachment-transport.js";

export interface DesktopAssistantLocationOwner {
  readNavigation: DesktopNavigationStore["read"];
  writeNavigation: DesktopNavigationStore["write"];
  connectServer(request: { readonly profileId: string }): Promise<DesktopAssistantConnection>;
  disconnectServer(generation: number): Promise<void>;
  readSnapshot(generation: number): Promise<Snapshot>;
  readConversation?(request: import("@wanex/assistant-ui").ConversationReadRequest & { readonly generation: number }): Promise<import("@wanex/assistant-ui").ConversationReadResult>;
  searchConversations?(request: import("@wanex/assistant-ui").ConversationSearchRequest & { readonly generation: number }): Promise<import("@wanex/assistant-ui").ConversationSearchResult>;
  readUsageSummary?(request: import("@wanex/assistant-ui").UsageSummaryRequest & { readonly generation: number }): Promise<import("@wanex/assistant-ui").UsageSummaryResult>;
  searchWorkspaceFiles?(request: import("@wanex/assistant-ui").WorkspaceFileSearchRequest & { readonly generation: number }): Promise<import("@wanex/assistant-ui").WorkspaceFileSearchResult>;
  dispatchAction(request: {
    readonly generation: number;
    readonly action: unknown;
    readonly requestId?: string;
  }): Promise<ActionResult>;
  uploadAttachment(request: AttachmentUploadRequest & {
    readonly generation: number;
  }): Promise<AttachmentUploadResult>;
  prepareResourceDelivery(request: {
    readonly generation: number;
    readonly resourceId: string;
    readonly sha256: string;
    readonly purpose: "preview" | "media";
    readonly sessionId?: string;
  }): Promise<PreparedResourceDelivery>;
  releaseResourceDelivery(request: {
    readonly generation: number;
    readonly delivery: Pick<PreparedResourceDelivery, "kind" | "url">;
  }): Promise<void>;
  subscribe(listener: (event: DesktopAssistantEvent) => void): () => void;
  close(): Promise<void>;
}

export interface DesktopAssistantLocationOwnerOptions {
  readonly navigation?: DesktopNavigationStore;
  readonly connections: DesktopServerConnectionManager;
  readonly attachmentTransport: DesktopServerAttachmentTransport;
  readonly createController?: typeof createController;
  readonly resourceRelay: DesktopAssistantResourceRelay;
}

interface ActiveRemoteAssistant {
  readonly generation: number;
  readonly profileId: string;
  readonly name: string;
  readonly connection: DesktopServerAssistantConnection;
  readonly controller: Controller;
  readonly removeSurfaceListener: () => void;
  readonly removeConnectionListener: () => void;
  readonly uploadControllers: Set<AbortController>;
  resumePromise: Promise<void> | undefined;
}

type AssistantSurfaceEvent = Parameters<
  Parameters<AssistantAgentHostClient["subscribeSurfaceEvents"]>[0]
>[0];

const MAX_CANDIDATE_EVENTS = 256;

export function createDesktopAssistantLocationOwner(
  options: DesktopAssistantLocationOwnerOptions,
): DesktopAssistantLocationOwner {
  const createUiController = options.createController ?? createController;
  const listeners = new Set<(event: DesktopAssistantEvent) => void>();
  let generation = 0;
  const active = new Map<number, ActiveRemoteAssistant>();
  const pending = new Map<string, Promise<DesktopAssistantConnection>>();
  let closed = false;

  return Object.freeze({
    readNavigation: async () => options.navigation?.read() ?? { history: "[]", preferredLocation: "local" },
    writeNavigation: async (state: Parameters<DesktopNavigationStore["write"]>[0]) => { await options.navigation?.write(state); },
    connectServer,
    async disconnectServer(connectionGeneration: number) {
      assertOpen();
      const selected = active.get(connectionGeneration);
      if (selected === undefined) return;
      publish(connectionGeneration, { kind: "stream-state", state: "unavailable" });
      active.delete(connectionGeneration);
      retire(selected);
      await options.resourceRelay.retireGeneration(connectionGeneration);
      await options.connections.closeProfile(selected.profileId);
    },
    readSnapshot,
    async readConversation(request: import("@wanex/assistant-ui").ConversationReadRequest & { readonly generation: number }) {
      const selected = requireActive(request.generation);
      const parsed = parseRequest({ kind: "web.request", operation: "readConversation", input: { sessionId: request.sessionId } });
      if (!parsed.ok || parsed.request.operation !== "readConversation" || selected.controller.readConversation === undefined) throw new Error("Conversation read is invalid");
      const result = await selected.controller.readConversation(parsed.request.input);
      requireSameActive(selected);
      return result;
    },
    async searchConversations(request: import("@wanex/assistant-ui").ConversationSearchRequest & { readonly generation: number }) {
      const selected = requireActive(request.generation);
      const parsed = parseRequest({
        kind: "web.request",
        operation: "searchConversations",
        input: {
          query: request.query,
          ...(request.includeArchived === undefined ? {} : { includeArchived: request.includeArchived }),
          ...(request.limit === undefined ? {} : { limit: request.limit }),
        },
      });
      if (!parsed.ok || parsed.request.operation !== "searchConversations") throw new Error("Conversation search is invalid");
      if (selected.controller.searchConversations === undefined) return { kind: "web.conversation-search" as const, hits: [] };
      const result = await selected.controller.searchConversations(parsed.request.input);
      requireSameActive(selected);
      return result;
    },
    async readUsageSummary(request: import("@wanex/assistant-ui").UsageSummaryRequest & { readonly generation: number }) {
      const selected = requireActive(request.generation);
      const parsed = parseRequest({
        kind: "web.request",
        operation: "readUsageSummary",
        input: {
          ...(request.sinceMs === undefined ? {} : { sinceMs: request.sinceMs }),
          ...(request.untilMs === undefined ? {} : { untilMs: request.untilMs }),
        },
      });
      if (!parsed.ok || parsed.request.operation !== "readUsageSummary" || selected.controller.readUsageSummary === undefined) throw new Error("Usage summary is invalid");
      const result = await selected.controller.readUsageSummary(parsed.request.input);
      requireSameActive(selected);
      return result;
    },
    async searchWorkspaceFiles(request: import("@wanex/assistant-ui").WorkspaceFileSearchRequest & { readonly generation: number }) {
      const selected = requireActive(request.generation);
      const parsed = parseRequest({
        kind: "web.request",
        operation: "searchWorkspaceFiles",
        input: {
          query: request.query,
          ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
          ...(request.limit === undefined ? {} : { limit: request.limit }),
        },
      });
      if (!parsed.ok || parsed.request.operation !== "searchWorkspaceFiles") throw new Error("Workspace file search is invalid");
      if (selected.controller.searchWorkspaceFiles === undefined) {
        return { kind: "web.workspace-file-search" as const, query: request.query, hits: [], truncated: false };
      }
      const result = await selected.controller.searchWorkspaceFiles(parsed.request.input);
      requireSameActive(selected);
      return result;
    },
    dispatchAction,
    uploadAttachment,
    prepareResourceDelivery,
    releaseResourceDelivery,
    subscribe(listener: (event: DesktopAssistantEvent) => void) {
      assertOpen();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const connection of active.values()) retire(connection);
      active.clear();
      await Promise.allSettled(pending.values());
      listeners.clear();
      await options.resourceRelay.close();
      await options.navigation?.flush();
    },
  });

  async function connectServer(request: { readonly profileId: string }): Promise<DesktopAssistantConnection> {
    assertOpen();
    const existing = [...active.values()].find(value => value.profileId === request.profileId);
    if (existing !== undefined) return connectionSnapshot(existing);
    const inflight = pending.get(request.profileId);
    if (inflight !== undefined) return inflight;
    const operation = openServer(request.profileId);
    pending.set(request.profileId, operation);
    try { return await operation; }
    finally { if (pending.get(request.profileId) === operation) pending.delete(request.profileId); }
  }

  async function connectionSnapshot(selected: ActiveRemoteAssistant): Promise<DesktopAssistantConnection> {
    return {
      generation: selected.generation,
      location: { kind: "server", profileId: selected.profileId, name: selected.name },
      snapshot: await readSnapshot(selected.generation),
    };
  }

  async function openServer(profileId: string): Promise<DesktopAssistantConnection> {
    const connection = await options.connections.connectAssistant(profileId);
    const client = connection.client;
    if (client === undefined) throw new Error("Server Assistant is unavailable");

    const queuedEvents: AssistantSurfaceEvent[] = [];
    let candidateNeedsCanonicalRead = false;
    let candidateActive = false;
    let candidateGeneration = -1;
    const removeSurfaceListener = client.subscribeSurfaceEvents((event) => {
      if (!candidateActive) {
        if (queuedEvents.length >= MAX_CANDIDATE_EVENTS) {
          queuedEvents.shift();
          candidateNeedsCanonicalRead = true;
        }
        queuedEvents.push(event);
        return;
      }
      emitProjected(candidateGeneration, event);
    });
    const removeConnectionListener = connection.subscribe((event) => {
      if (!candidateActive) {
        if (event.kind === "canonical-read-required") {
          candidateNeedsCanonicalRead = true;
        }
        return;
      }
      handleConnectionEvent(candidateGeneration, connection, event);
    });

    try {
      const controller = await createUiController({
        client,
        attachmentUploadAvailable: true,
      });
      if (candidateNeedsCanonicalRead) {
        queuedEvents.length = 0;
        candidateNeedsCanonicalRead = false;
        await controller.refresh();
        if (candidateNeedsCanonicalRead) {
          throw new Error("Assistant location changed too quickly to activate");
        }
      }
      assertOpen();
      if (connection.state === "closed") throw new Error("Server connection was removed");
      const nextGeneration = generation + 1;
      candidateGeneration = nextGeneration;
      candidateActive = true;
      active.set(nextGeneration, {
        generation: nextGeneration,
        profileId,
        name: connection.profile.name,
        connection,
        controller,
        removeSurfaceListener,
        removeConnectionListener,
        uploadControllers: new Set(),
        resumePromise: undefined,
      });
      generation = nextGeneration;
      for (const event of queuedEvents) {
        if (event.sequence > controller.snapshot().eventCursor) {
          emitProjected(nextGeneration, event);
        }
      }
      return {
        generation: nextGeneration,
        location: {
          kind: "server",
          profileId: connection.profile.profileId,
          name: connection.profile.name,
        },
        snapshot: controller.snapshot(),
      };
    } catch (error) {
      removeSurfaceListener();
      removeConnectionListener();
      throw error;
    }
  }

  async function readSnapshot(requestGeneration: number): Promise<Snapshot> {
    const selected = requireActive(requestGeneration);
    await resumeEventsIfUnavailable(selected);
    requireSameActive(selected);
    const snapshot = await selected.controller.refresh();
    requireSameActive(selected);
    return snapshot;
  }

  async function resumeEventsIfUnavailable(
    selected: ActiveRemoteAssistant,
  ): Promise<void> {
    if (selected.connection.state !== "unavailable") return;
    if (selected.resumePromise === undefined) {
      const operation = selected.connection.reconnectEvents();
      const resumed = operation.finally(() => {
        if (selected.resumePromise === resumed) {
          selected.resumePromise = undefined;
        }
      });
      selected.resumePromise = resumed;
    }
    await selected.resumePromise;
  }

  async function dispatchAction(request: {
    readonly generation: number;
    readonly action: unknown;
    readonly requestId?: string;
  }): Promise<ActionResult> {
    const selected = requireActive(request.generation);
    const parsed = parseRequest({
      kind: "web.request",
      operation: "dispatchAction",
      ...(request.requestId === undefined ? {} : { requestId: request.requestId }),
      action: request.action,
    });
    if (!parsed.ok || parsed.request.operation !== "dispatchAction") {
      throw new Error("Assistant action is invalid");
    }
    const result = await selected.controller.dispatchAction(
      parsed.request.action,
      parsed.request.requestId === undefined
        ? undefined
        : { requestId: parsed.request.requestId },
    );
    requireSameActive(selected);
    return result;
  }

  async function uploadAttachment(
    request: AttachmentUploadRequest & { readonly generation: number },
  ): Promise<AttachmentUploadResult> {
    const selected = requireActive(request.generation);
    const abort = new AbortController();
    selected.uploadControllers.add(abort);
    try {
      const uploaded = await options.attachmentTransport.upload({
        binding: {
          profileId: selected.profileId,
          serverUrl: selected.connection.profile.serverUrl,
        },
        attachment: {
          content: request.content,
          mediaType: request.mediaType,
          ...(request.label === undefined ? {} : { label: request.label }),
          ...(request.sessionId === undefined
            ? {}
            : { sessionId: request.sessionId }),
          ...(request.kind === undefined ? {} : { kind: request.kind }),
        },
        signal: abort.signal,
      });
      requireSameActive(selected);
      const snapshot = await selected.controller.refresh();
      requireSameActive(selected);
      if (!snapshot.attachments.ok) {
        throw new Error("Remote attachment state is unavailable");
      }
      const canonical = snapshot.attachments.value.attachments.find(
        ({ resourceId }) => resourceId === uploaded.resourceId,
      );
      if (canonical === undefined || !sameAttachmentEvidence(canonical, uploaded)) {
        throw new Error("Remote attachment state does not match the upload");
      }
      return {
        kind: "web.attachment-uploaded",
        attachment: canonical,
        attachments: snapshot.attachments.value,
        snapshot,
      };
    } finally {
      selected.uploadControllers.delete(abort);
    }
  }

  async function prepareResourceDelivery(request: {
    readonly generation: number;
    readonly resourceId: string;
    readonly sha256: string;
    readonly purpose: "preview" | "media";
    readonly sessionId?: string;
  }): Promise<PreparedResourceDelivery> {
    const selected = requireActive(request.generation);
    const client = selected.connection.client;
    if (client === undefined) throw new Error("Server Assistant is unavailable");
    const remote = await client.prepareResourceDelivery({
      resourceId: request.resourceId,
      expectedSha256: request.sha256,
      purpose: request.purpose,
      ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
    });
    try {
      requireSameActive(selected);
      return options.resourceRelay.prepare({
        generation: selected.generation,
        binding: {
          profileId: selected.profileId,
          serverUrl: selected.connection.profile.serverUrl,
        },
        delivery: remote,
        revoke: async () => client.revokeResourceDelivery(remote.token),
      });
    } catch (error) {
      await client.revokeResourceDelivery(remote.token).catch(() => {});
      throw error;
    }
  }

  async function releaseResourceDelivery(request: {
    readonly generation: number;
    readonly delivery: Pick<PreparedResourceDelivery, "kind" | "url">;
  }): Promise<void> {
    await options.resourceRelay.release(request);
  }

  function emitProjected(
    eventGeneration: number,
    event: AssistantSurfaceEvent,
  ): void {
    const projected = projectSurfaceEvent(event);
    if (projected !== undefined) publish(eventGeneration, projected);
  }

  function handleConnectionEvent(
    eventGeneration: number,
    connection: DesktopServerAssistantConnection,
    event: DesktopServerConnectionEvent,
  ): void {
    const selected = active.get(eventGeneration);
    if (selected === undefined) return;
    if (event.kind === "state-changed" && event.state === "closed") {
      publish(eventGeneration, { kind: "stream-state", state: "unavailable" });
      active.delete(eventGeneration);
      retire(selected);
      void options.resourceRelay.retireGeneration(eventGeneration).catch(() => {});
      return;
    }
    if (event.kind === "state-changed") {
      if (event.state === "connected") {
        publish(eventGeneration, { kind: "stream-state", state: "open" });
        return;
      }
      if (event.state === "connecting") {
        publish(eventGeneration, { kind: "stream-state", state: "connecting" });
        return;
      }
      if (event.state === "reconnecting") {
        publish(eventGeneration, { kind: "stream-state", state: "reconnecting" });
      } else {
        publish(eventGeneration, { kind: "stream-state", state: "unavailable" });
        abortUploads(selected);
        void options.resourceRelay.retireGeneration(eventGeneration).catch(() => {});
      }
      return;
    }
    if (event.reason === "unavailable") {
      publish(eventGeneration, { kind: "stream-state", state: "unavailable" });
      abortUploads(selected);
      void options.resourceRelay.retireGeneration(eventGeneration).catch(() => {});
      return;
    }
    void selected.controller.refresh().then(
      () => {
        if (active.get(eventGeneration) === selected) {
          publish(eventGeneration, { kind: "stream-state", state: "open" });
          publish(eventGeneration, { kind: "snapshot-invalidated" });
        }
      },
      () => {
        if (active.get(eventGeneration) === selected && connection.state !== "closed") {
          publish(eventGeneration, { kind: "stream-state", state: "unavailable" });
        }
      },
    );
  }

  function publish(eventGeneration: number, event: ClientEvent): void {
    if (!active.has(eventGeneration) || closed) return;
    const envelope = { generation: eventGeneration, event };
    for (const listener of listeners) {
      try {
        listener(envelope);
      } catch {
        // One window observer cannot affect trusted Assistant ownership.
      }
    }
  }

  function requireActive(requestGeneration: number): ActiveRemoteAssistant {
    assertOpen();
    const selected = active.get(requestGeneration);
    if (selected === undefined || selected.generation !== requestGeneration) {
      throw new Error("Assistant location generation is stale");
    }
    return selected;
  }

  function requireSameActive(selected: ActiveRemoteAssistant): void {
    if (active.get(selected.generation) !== selected || closed) {
      throw new Error("Assistant location generation is stale");
    }
  }

  function assertOpen(): void {
    if (closed) throw new Error("Assistant location owner is closed");
  }
}

function retire(active: ActiveRemoteAssistant | undefined): void {
  abortUploads(active);
  active?.removeSurfaceListener();
  active?.removeConnectionListener();
}

function abortUploads(active: ActiveRemoteAssistant | undefined): void {
  if (active === undefined) return;
  for (const controller of active.uploadControllers) controller.abort();
  active.uploadControllers.clear();
}

function sameAttachmentEvidence(
  left: AttachmentUploadResult["attachment"],
  right: AttachmentUploadResult["attachment"],
): boolean {
  return left.resourceId === right.resourceId &&
    left.sha256 === right.sha256 &&
    left.sizeBytes === right.sizeBytes &&
    left.resourceKind === right.resourceKind &&
    left.mediaType === right.mediaType;
}
