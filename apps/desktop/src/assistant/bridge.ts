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

function optionalBoundedText(value: unknown, max: number): boolean {
  return value === undefined ||
    (typeof value === "string" &&
      value.length > 0 &&
      Buffer.byteLength(value, "utf8") <= max &&
      !/[\u0000-\u001f\u007f]/u.test(value));
}

function validGeneration(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
