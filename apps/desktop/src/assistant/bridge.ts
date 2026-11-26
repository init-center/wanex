import type { DesktopNavigationState } from "./navigation-store.js";
import type {
  Action,
  ActionResult,
  Snapshot,
} from "@wanex/assistant-ui";
import type {
  AttachmentUploadRequest,
  AttachmentUploadResult,
  ClientEvent,
  PreparedResourceDelivery,
} from "@wanex/assistant-ui/client";
import { MAX_CONVERSATION_ATTACHMENT_BYTES } from "@wanex/assistant-ui/client/contracts";

export const DESKTOP_ASSISTANT_IPC = Object.freeze({
  readNavigation: "wanex.desktop.assistant.read-navigation",
  writeNavigation: "wanex.desktop.assistant.write-navigation",
  connectServer: "wanex.desktop.assistant.connect-server",
  disconnectServer: "wanex.desktop.assistant.disconnect-server",
  readSnapshot: "wanex.desktop.assistant.read-snapshot",
  readConversation: "wanex.desktop.assistant.read-conversation",
  searchConversations: "wanex.desktop.assistant.search-conversations",
  readUsageSummary: "wanex.desktop.assistant.read-usage-summary",
  searchWorkspaceFiles: "wanex.desktop.assistant.search-workspace-files",
  dispatchAction: "wanex.desktop.assistant.dispatch-action",
  uploadAttachment: "wanex.desktop.assistant.upload-attachment",
  prepareResourceDelivery: "wanex.desktop.assistant.prepare-resource-delivery",
  releaseResourceDelivery: "wanex.desktop.assistant.release-resource-delivery",
  openExternalUrl: "wanex.desktop.assistant.open-external-url",
  event: "wanex.desktop.assistant.event",
  summon: "wanex.desktop.assistant.summon",
});

export type DesktopSummonMode = "focus" | "new" | "settings" | "shortcuts";

export function isDesktopSummonMode(value: unknown): value is DesktopSummonMode {
  return value === "focus" || value === "new" || value === "settings" || value === "shortcuts";
}

export interface DesktopAssistantServerLocation {
  readonly kind: "server";
  readonly profileId: string;
  readonly name: string;
}

export interface DesktopAssistantLocalLocation {
  readonly kind: "local";
}

export type DesktopAssistantLocation =
  | DesktopAssistantLocalLocation
  | DesktopAssistantServerLocation;

export interface DesktopAssistantConnection {
  readonly generation: number;
  readonly location: DesktopAssistantServerLocation;
  readonly snapshot: Snapshot;
}

export interface DesktopAssistantEvent {
  readonly generation: number;
  readonly event: ClientEvent;
}

export interface DesktopAssistantRendererBridge {
  notifyAttention?(value: import("../notifications/bridge.js").AttentionNotification): Promise<boolean>;
  setAttentionBadge?(count: number): Promise<void>;
  setTrayStatus?(summary: import("../notifications/bridge.js").TrayActivitySummary): Promise<void>;
  subscribeAttentionActivation?(listener: (target: import("../notifications/bridge.js").AttentionTarget) => void): () => void;
  subscribeSummon?(listener: (mode: DesktopSummonMode) => void): () => void;
  readNavigation(): Promise<DesktopNavigationState>;
  writeNavigation(state: DesktopNavigationState): Promise<void>;
  connectServer(request: { readonly profileId: string }): Promise<DesktopAssistantConnection>;
  disconnectServer(generation: number): Promise<void>;
  readSnapshot(generation: number): Promise<Snapshot>;
  readConversation?(request: import("@wanex/assistant-ui").ConversationReadRequest & { readonly generation: number }): Promise<import("@wanex/assistant-ui").ConversationReadResult>;
  searchConversations?(request: import("@wanex/assistant-ui").ConversationSearchRequest & { readonly generation: number }): Promise<import("@wanex/assistant-ui").ConversationSearchResult>;
  readUsageSummary?(request: import("@wanex/assistant-ui").UsageSummaryRequest & { readonly generation: number }): Promise<import("@wanex/assistant-ui").UsageSummaryResult>;
  searchWorkspaceFiles?(request: import("@wanex/assistant-ui").WorkspaceFileSearchRequest & { readonly generation: number }): Promise<import("@wanex/assistant-ui").WorkspaceFileSearchResult>;
  dispatchAction(request: {
    readonly generation: number;
    readonly action: Action;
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
  openExternalUrl(url: string): Promise<void>;
  subscribe(generation: number, listener: (event: DesktopAssistantEvent) => void): () => void;
}

export interface DesktopAssistantEventRelay {
  publish(event: DesktopAssistantEvent): void;
  subscribe(generation: number, listener: (event: DesktopAssistantEvent) => void): () => void;
}

export function createDesktopAssistantEventRelay(
  capacity = 256,
): DesktopAssistantEventRelay {
  if (!Number.isSafeInteger(capacity) || capacity < 2) {
    throw new Error("Assistant event relay capacity is invalid");
  }
  const listeners = new Map<number, Set<(event: DesktopAssistantEvent) => void>>();
  let pending: DesktopAssistantEvent[] = [];
  let overflowGeneration = -1;
  return {
    publish(event) {
      if (!listeners.has(event.generation)) {
        if (pending.length >= capacity) {
          const generations = new Set([...pending.map(value => value.generation), event.generation]);
          // A scalar watermark also bounds memory across repeated disconnected generations.
          for (const generation of generations) overflowGeneration = Math.max(overflowGeneration, generation);
          pending = [];
          return;
        }
        pending.push(event);
        return;
      }
      deliver(event);
    },
    subscribe(generation, listener) {
      const group = listeners.get(generation) ?? new Set<(event: DesktopAssistantEvent) => void>();
      group.add(listener);
      listeners.set(generation, group);
      const replay: DesktopAssistantEvent[] = generation <= overflowGeneration
        ? [{ generation, event: { kind: "snapshot-invalidated" } }]
        : pending.filter(event => event.generation === generation);
      pending = pending.filter(event => event.generation !== generation);
      for (const event of replay) {
        try {
          listener(event);
        } catch {
          // One Renderer listener cannot affect later event delivery.
        }
      }
      return () => { group.delete(listener); if (group.size === 0) listeners.delete(generation); };
    },
  };

  function deliver(event: DesktopAssistantEvent): void {
    for (const listener of listeners.get(event.generation) ?? []) {
      try {
        listener(event);
      } catch {
        // One Renderer listener cannot affect later event delivery.
      }
    }
  }
}

export function isDesktopAssistantConnection(
  value: unknown,
): value is DesktopAssistantConnection {
  if (!isRecord(value) || !validGeneration(value.generation)) return false;
  return isServerLocation(value.location) && isSnapshot(value.snapshot);
}

export function isDesktopAssistantEvent(
  value: unknown,
): value is DesktopAssistantEvent {
  return isRecord(value) &&
    validGeneration(value.generation) &&
    isClientEvent(value.event);
}

export function isDesktopLoopbackPreviewUrl(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    Buffer.byteLength(value, "utf8") > 2048 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" &&
      url.hostname === "127.0.0.1" &&
      url.port.length > 0 &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      url.hash.length === 0;
  } catch {
    return false;
  }
}

export function isDesktopAllowedExternalUrl(value: unknown): value is string {
  if (isDesktopLoopbackPreviewUrl(value)) return true;
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    Buffer.byteLength(value, "utf8") > 2048 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname.length > 0 &&
      url.username.length === 0 &&
      url.password.length === 0;
  } catch {
    return false;
  }
}

export function isDesktopAssistantActionResult(
  value: unknown,
): value is ActionResult {
  return isRecord(value) &&
    typeof value.ok === "boolean" &&
    typeof value.action === "string" &&
    isSnapshot(value.snapshot);
}

export function isDesktopAssistantAttachmentUploadResult(
  value: unknown,
): value is AttachmentUploadResult {
  if (
    !isRecord(value) ||
    value.kind !== "web.attachment-uploaded" ||
    !isAttachment(value.attachment) ||
    !isRecord(value.attachments) ||
    value.attachments.kind !== "assistant.conversation-attachments" ||
    !Array.isArray(value.attachments.attachments) ||
    !value.attachments.attachments.every(isAttachment) ||
    !isSnapshot(value.snapshot)
  ) return false;
  const attachment = value.attachment;
  return value.attachments.attachments.some(
    (candidate) => candidate.resourceId === attachment.resourceId,
  );
}

export function isDesktopAssistantAttachmentUploadRequest(
  value: unknown,
): value is AttachmentUploadRequest & { readonly generation: number } {
  if (!isRecord(value)) return false;
  const allowed = [
    "generation",
    "content",
    "mediaType",
    "label",
    "sessionId",
    "kind",
  ];
  if (
    Object.keys(value).some((key) => !allowed.includes(key)) ||
    !validGeneration(value.generation) ||
    !(value.content instanceof Uint8Array) ||
    value.content.byteLength === 0 ||
    value.content.byteLength > MAX_CONVERSATION_ATTACHMENT_BYTES ||
    typeof value.mediaType !== "string" ||
    !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/u.test(value.mediaType) ||
    !optionalBoundedText(value.label, 255) ||
    !optionalBoundedText(value.sessionId, 512) ||
    (value.kind !== undefined &&
      value.kind !== "file" &&
      value.kind !== "image" &&
      value.kind !== "video" &&
      value.kind !== "audio" &&
      value.kind !== "document")
  ) return false;
  return true;
}

export function isDesktopAssistantSnapshot(value: unknown): value is Snapshot {
  return isSnapshot(value);
}

export function isDesktopPreparedResourceDelivery(
  value: unknown,
): value is PreparedResourceDelivery {
  if (!isRecord(value)) return false;
  const sizeBytes = value.sizeBytes;
  const expiresAt = value.expiresAt;
  const keys = Object.keys(value).sort();
  const required = [
    "expiresAt",
    "kind",
    "mediaType",
    "purpose",
    "resourceId",
    "resourceKind",
    "sha256",
    "sizeBytes",
    "url",
  ];
  if (value.sessionId !== undefined) required.push("sessionId");
  if (keys.length !== required.length ||
      keys.some((key, index) => key !== required.sort()[index])) return false;
  if (
    value.kind !== "web.resource-delivery" ||
    typeof value.url !== "string" ||
    !isLocalResourceCapabilityUrl(value.url) ||
    typeof value.resourceId !== "string" ||
    value.resourceId.length === 0 ||
    typeof value.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/u.test(value.sha256) ||
    (value.resourceKind !== "image" &&
      value.resourceKind !== "audio" &&
      value.resourceKind !== "video" &&
      value.resourceKind !== "document" &&
      value.resourceKind !== "artifact" &&
      value.resourceKind !== "file" &&
      value.resourceKind !== "log" &&
      value.resourceKind !== "patch") ||
    typeof value.mediaType !== "string" ||
    value.mediaType.length === 0 ||
    (value.purpose !== "preview" && value.purpose !== "media") ||
    typeof sizeBytes !== "number" ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes <= 0 ||
    typeof expiresAt !== "number" ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= 0 ||
    (value.sessionId !== undefined &&
      (typeof value.sessionId !== "string" || value.sessionId.length === 0))
  ) return false;
  return true;
}

function isServerLocation(value: unknown): value is DesktopAssistantServerLocation {
  return isRecord(value) &&
    value.kind === "server" &&
    typeof value.profileId === "string" &&
    value.profileId.length > 0 &&
    typeof value.name === "string" &&
    value.name.length > 0;
}

function isSnapshot(value: unknown): value is Snapshot {
  return isRecord(value) &&
    value.kind === "web.snapshot" &&
    typeof value.generatedAt === "number" &&
    Number.isSafeInteger(value.eventCursor) &&
    isRecord(value.view);
}

function isClientEvent(value: unknown): value is ClientEvent {
  if (!isRecord(value)) return false;
  if (value.kind === "stream-state") {
    return Object.keys(value).length === 2 &&
      (value.state === "connecting" ||
        value.state === "open" ||
        value.state === "reconnecting" ||
        value.state === "unavailable");
  }
  if (value.kind === "snapshot-invalidated") {
    return optionalString(value.operationId) && optionalString(value.sessionId) &&
      (value.position === undefined || (isRecord(value.position) && typeof value.position.streamId === "string" && value.position.streamId.length > 0 && Number.isSafeInteger(value.position.sequence) && Number(value.position.sequence) >= 0)) &&
      (value.cause === undefined || ["execution_settled", "execution_suspended", "execution_progress", "queue_changed"].includes(String(value.cause))) && optionalString(value.completedInvocationId) && optionalString(value.conversationId) &&
      (value.attention === undefined || (isRecord(value.attention) && Number.isSafeInteger(value.attention.at) && Number(value.attention.at) >= 0 && typeof value.attention.id === "string" && value.attention.id.length > 0 && value.attention.id.length <= 256 && ["completed", "approval", "failed", "review"].includes(String(value.attention.state))));
  }
  return value.kind === "assistant-part-delta" &&
    (value.position === undefined || (isRecord(value.position) && typeof value.position.streamId === "string" && value.position.streamId.length > 0 && value.position.sequence === value.sequence)) &&
    typeof value.operationId === "string" &&
    value.operationId.length > 0 &&
    typeof value.sessionId === "string" &&
    value.sessionId.length > 0 &&
    typeof value.attemptId === "string" && value.attemptId.length > 0 &&
    typeof value.invocationId === "string" && value.invocationId.length > 0 &&
    typeof value.partId === "string" && value.partId.length > 0 &&
    (value.partType === "text" || value.partType === "reasoning") &&
    typeof value.at === "number" && Number.isFinite(value.at) &&
    typeof value.text === "string" &&
    (typeof value.sequence === "number" &&
        Number.isSafeInteger(value.sequence) &&
        value.sequence >= 0);
}

function optionalString(value: unknown): boolean {
  return value === undefined || (typeof value === "string" && value.length > 0);
}

function optionalBoundedText(value: unknown, max: number): boolean {
  return value === undefined ||
    (typeof value === "string" &&
      value.length > 0 &&
      Buffer.byteLength(value, "utf8") <= max &&
      !/[\u0000-\u001f\u007f]/u.test(value));
}

function isAttachment(value: unknown): value is AttachmentUploadResult["attachment"] {
  return isRecord(value) &&
    value.kind === "assistant.attachment" &&
    typeof value.resourceId === "string" &&
    value.resourceId.length > 0 &&
    typeof value.sha256 === "string" &&
    /^[a-f0-9]{64}$/u.test(value.sha256) &&
    typeof value.sizeBytes === "number" &&
    Number.isSafeInteger(value.sizeBytes) &&
    value.sizeBytes > 0 &&
    value.state === "available";
}

function validGeneration(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocalResourceCapabilityUrl(value: string): boolean {
  if (value.length === 0 || value.length > 2_048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "wanex-resource:" &&
      url.hostname === "delivery" &&
      url.port.length === 0 &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      url.search.length === 0 &&
      url.hash.length === 0 &&
      /^\/wrc_[A-Za-z0-9_-]{43}$/u.test(url.pathname);
  } catch {
    return false;
  }
}
