import { sanitizeNavigationState } from "./navigation-store.js";
import { isDesktopServerProfileId } from "../server/profile.js";
import {
  DESKTOP_ASSISTANT_IPC,
  isDesktopAllowedExternalUrl,
  isDesktopAssistantAttachmentUploadRequest,
  type DesktopAssistantEvent,
} from "./bridge.js";
import type { DesktopAssistantLocationOwner } from "./owner.js";

export interface DesktopAssistantIpcMain {
  handle(
    channel: string,
    listener: (event: DesktopAssistantIpcEvent, value?: unknown) => Promise<unknown>,
  ): void;
  removeHandler(channel: string): void;
}

export interface DesktopAssistantIpcEvent {
  readonly sender: unknown;
}

export interface DesktopAssistantIpcWindow {
  readonly webContents: {
    send(channel: string, value: DesktopAssistantEvent): void;
  };
  isDestroyed(): boolean;
}

export function installDesktopAssistantIpc(options: {
  readonly ipcMain: DesktopAssistantIpcMain;
  readonly owner: DesktopAssistantLocationOwner;
  readonly getWindow: () => DesktopAssistantIpcWindow | undefined;
  readonly openExternalUrl: (url: string) => Promise<void>;
}): () => void {
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.readNavigation, async (event) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    return options.owner.readNavigation();
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.writeNavigation, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    await options.owner.writeNavigation(sanitizeNavigationState(value));
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.connectServer, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    const request = requireRecord(value, ["profileId"]);
    return await options.owner.connectServer({ profileId: requireProfileId(request.profileId) });
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.disconnectServer, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    await options.owner.disconnectServer(requireGeneration(value));
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.readSnapshot, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    return await options.owner.readSnapshot(requireGeneration(value));
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.readConversation, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    const request = requireRecord(value, ["generation", "sessionId"]);
    if (options.owner.readConversation === undefined) throw new Error("Conversation read is invalid");
    return options.owner.readConversation({ generation: requireGeneration(request.generation), sessionId: requireIdentity(request.sessionId, "session ID") });
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.searchConversations, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    const request = requireRecord(
      value,
      ["generation", "query"],
      ["includeArchived", "archivedOnly", "limit", "role", "sinceMs", "untilMs", "assistantId", "sourceKind", "channelId"],
    );
    if (options.owner.searchConversations === undefined) return { kind: "web.conversation-search", hits: [] };
    if (typeof request.query !== "string" || [...request.query.trim()].length > 200) {
      throw new Error("Conversation search query is invalid");
    }
    const query = request.query.trim();
    if (request.includeArchived !== undefined && typeof request.includeArchived !== "boolean") {
      throw new Error("Conversation search includeArchived is invalid");
    }
    if (request.archivedOnly !== undefined && typeof request.archivedOnly !== "boolean") {
      throw new Error("Conversation search archivedOnly is invalid");
    }
    if (request.limit !== undefined && (typeof request.limit !== "number" || !Number.isSafeInteger(request.limit) || request.limit < 1 || request.limit > 50)) {
      throw new Error("Conversation search limit is invalid");
    }
    if (request.role !== undefined && request.role !== "user" && request.role !== "assistant") {
      throw new Error("Conversation search role is invalid");
    }
    if (request.sinceMs !== undefined && (typeof request.sinceMs !== "number" || !Number.isSafeInteger(request.sinceMs))) {
      throw new Error("Conversation search sinceMs is invalid");
    }
    if (request.untilMs !== undefined && (typeof request.untilMs !== "number" || !Number.isSafeInteger(request.untilMs))) {
      throw new Error("Conversation search untilMs is invalid");
    }
    if (request.sinceMs !== undefined && request.untilMs !== undefined && request.sinceMs > request.untilMs) {
      throw new Error("Conversation search time range is invalid");
    }
    const assistantId = typeof request.assistantId === "string" ? request.assistantId.trim() : undefined;
    if (request.assistantId !== undefined && (typeof request.assistantId !== "string" || assistantId!.length === 0 || [...assistantId!].length > 200)) {
      throw new Error("Conversation search assistantId is invalid");
    }
    if (request.sourceKind !== undefined && request.sourceKind !== "desktop" && request.sourceKind !== "channel") {
      throw new Error("Conversation search sourceKind is invalid");
    }
    const channelId = typeof request.channelId === "string" ? request.channelId.trim() : undefined;
    if (request.channelId !== undefined && (typeof request.channelId !== "string" || channelId!.length === 0 || [...channelId!].length > 200)) {
      throw new Error("Conversation search channelId is invalid");
    }
    const hasFilters =
      request.archivedOnly === true ||
      request.role !== undefined ||
      request.sinceMs !== undefined ||
      request.untilMs !== undefined ||
      assistantId !== undefined ||
      request.sourceKind !== undefined ||
      channelId !== undefined;
    if (query.length === 0 && !hasFilters) {
      throw new Error("Conversation search query is invalid");
    }
    return options.owner.searchConversations({
      generation: requireGeneration(request.generation),
      query,
      ...(request.includeArchived === undefined ? {} : { includeArchived: request.includeArchived }),
      ...(request.archivedOnly === undefined ? {} : { archivedOnly: request.archivedOnly }),
      ...(request.limit === undefined ? {} : { limit: request.limit }),
      ...(request.role === undefined ? {} : { role: request.role }),
      ...(request.sinceMs === undefined ? {} : { sinceMs: request.sinceMs }),
      ...(request.untilMs === undefined ? {} : { untilMs: request.untilMs }),
      ...(assistantId === undefined ? {} : { assistantId }),
      ...(request.sourceKind === undefined ? {} : { sourceKind: request.sourceKind }),
      ...(channelId === undefined ? {} : { channelId }),
    });
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.readUsageSummary, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    const request = requireRecord(value, ["generation"], ["sinceMs", "untilMs"]);
    if (options.owner.readUsageSummary === undefined) throw new Error("Usage summary is invalid");
    if (request.sinceMs !== undefined && (typeof request.sinceMs !== "number" || !Number.isSafeInteger(request.sinceMs))) {
      throw new Error("Usage summary sinceMs is invalid");
    }
    if (request.untilMs !== undefined && (typeof request.untilMs !== "number" || !Number.isSafeInteger(request.untilMs))) {
      throw new Error("Usage summary untilMs is invalid");
    }
    return options.owner.readUsageSummary({
      generation: requireGeneration(request.generation),
      ...(request.sinceMs === undefined ? {} : { sinceMs: request.sinceMs }),
      ...(request.untilMs === undefined ? {} : { untilMs: request.untilMs }),
    });
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.searchWorkspaceFiles, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    const request = requireRecord(value, ["generation", "query"], ["sessionId", "limit"]);
    if (options.owner.searchWorkspaceFiles === undefined) throw new Error("Workspace file search is invalid");
    if (typeof request.query !== "string" || request.query.length > 256 || request.query.includes("\0")) {
      throw new Error("Workspace file search query is invalid");
    }
    if (request.sessionId !== undefined && (typeof request.sessionId !== "string" || request.sessionId.trim().length === 0)) {
      throw new Error("Workspace file search sessionId is invalid");
    }
    if (request.limit !== undefined && (typeof request.limit !== "number" || !Number.isSafeInteger(request.limit) || request.limit < 1 || request.limit > 50)) {
      throw new Error("Workspace file search limit is invalid");
    }
    return options.owner.searchWorkspaceFiles({
      generation: requireGeneration(request.generation),
      query: request.query,
      ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
      ...(request.limit === undefined ? {} : { limit: request.limit }),
    });
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.dispatchAction, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    const request = requireActionRequest(value);
    return await options.owner.dispatchAction(request);
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.uploadAttachment, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    if (!isDesktopAssistantAttachmentUploadRequest(value)) {
      throw new Error("Assistant attachment upload request is invalid");
    }
    return await options.owner.uploadAttachment(value);
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.prepareResourceDelivery, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    const request = requireRecord(
      value,
      ["generation", "resourceId", "sha256", "purpose"],
      ["sessionId"],
    );
    if (request.purpose !== "preview" && request.purpose !== "media") {
      throw new Error("Assistant Resource delivery purpose is invalid");
    }
    return await options.owner.prepareResourceDelivery({
      generation: requireGeneration(request.generation),
      resourceId: requireIdentity(request.resourceId, "resource ID"),
      sha256: requireSha256(request.sha256),
      purpose: request.purpose,
      ...(request.sessionId === undefined
        ? {}
        : { sessionId: requireIdentity(request.sessionId, "session ID") }),
    });
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.releaseResourceDelivery, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    const request = requireRecord(value, ["generation", "delivery"]);
    if (
      typeof request.delivery !== "object" ||
      request.delivery === null ||
      Array.isArray(request.delivery)
    ) {
      throw new Error("Assistant Resource delivery is invalid");
    }
    const delivery = request.delivery as Record<string, unknown>;
    if (
      Object.keys(delivery).length !== 2 ||
      delivery.kind !== "web.resource-delivery" ||
      typeof delivery.url !== "string"
    ) {
      throw new Error("Assistant Resource delivery is invalid");
    }
    await options.owner.releaseResourceDelivery({
      generation: requireGeneration(request.generation),
      delivery: { kind: "web.resource-delivery", url: delivery.url },
    });
  });
  options.ipcMain.handle(DESKTOP_ASSISTANT_IPC.openExternalUrl, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    if (!isDesktopAllowedExternalUrl(value)) {
      throw new Error("Assistant external URL is not allowed");
    }
    await options.openExternalUrl(value);
  });

  const removeOwnerListener = options.owner.subscribe((event) => {
    const owner = options.getWindow();
    if (owner === undefined || owner.isDestroyed()) return;
    owner.webContents.send(DESKTOP_ASSISTANT_IPC.event, event);
  });

  return () => {
    removeOwnerListener();
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.readNavigation);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.writeNavigation);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.connectServer);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.disconnectServer);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.readSnapshot);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.readConversation);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.searchConversations);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.readUsageSummary);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.searchWorkspaceFiles);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.dispatchAction);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.uploadAttachment);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.prepareResourceDelivery);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.releaseResourceDelivery);
    options.ipcMain.removeHandler(DESKTOP_ASSISTANT_IPC.openExternalUrl);
  };
}

function requireActionRequest(value: unknown): {
  readonly generation: number;
  readonly action: unknown;
  readonly requestId?: string;
} {
  const request = requireRecord(value, ["generation", "action"], ["requestId"]);
  const requestId = request.requestId;
  if (requestId !== undefined && !isBoundedIdentity(requestId)) {
    throw new Error("Assistant request ID is invalid");
  }
  return {
    generation: requireGeneration(request.generation),
    action: request.action,
    ...(requestId === undefined ? {} : { requestId }),
  };
}

function requireRecord(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Assistant request is invalid");
  }
  const record = value as Readonly<Record<string, unknown>>;
  const allowed = new Set([...required, ...optional]);
  if (
    required.some((key) => !Object.hasOwn(record, key)) ||
    Object.keys(record).some((key) => !allowed.has(key))
  ) {
    throw new Error("Assistant request is invalid");
  }
  return record;
}

function requireGeneration(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error("Assistant location generation is invalid");
  }
  return value as number;
}

function requireProfileId(value: unknown): string {
  if (!isDesktopServerProfileId(value)) {
    throw new Error("Assistant server profile ID is invalid");
  }
  return value;
}

function requireIdentity(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) {
    throw new Error(`Assistant ${label} is invalid`);
  }
  return value;
}

function requireSha256(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) {
    throw new Error("Assistant Resource SHA-256 is invalid");
  }
  return value;
}

function isBoundedIdentity(value: unknown): value is string {
  return typeof value === "string" &&
    value.length > 0 &&
    Buffer.byteLength(value, "utf8") <= 256 &&
    !/[\u0000-\u001f\u007f]/u.test(value);
}

function assertActiveRenderer(
  owner: DesktopAssistantIpcWindow | undefined,
  sender: unknown,
): asserts owner is DesktopAssistantIpcWindow {
  if (
    owner === undefined ||
    owner.isDestroyed() ||
    sender !== owner.webContents
  ) {
    throw new Error(
      "Assistant request did not originate from the active Desktop window",
    );
  }
}
