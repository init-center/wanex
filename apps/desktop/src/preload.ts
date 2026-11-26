import {
  NOTIFICATION_IPC,
  isAttentionBadgeCount,
  isAttentionNotification,
  isAttentionTarget,
  isTrayActivitySummary,
} from "./notifications/bridge.js";
import { sanitizeNavigationState } from "./assistant/navigation-store.js";
import { contextBridge, ipcRenderer } from "electron";
import { DESKTOP_LOCALIZATION_IPC, isDesktopDisplayLocale, isDesktopLocalizationState, type DesktopLocalizationBridge } from "./localization/bridge.js";

const localizationBridge: DesktopLocalizationBridge = {
  async readState() {
    const value: unknown = await ipcRenderer.invoke(DESKTOP_LOCALIZATION_IPC.readState);
    if (!isDesktopLocalizationState(value)) throw new Error("Desktop localization state is invalid");
    return value;
  },
  async setDisplayLocale(locale) {
    if (!isDesktopDisplayLocale(locale)) throw new Error("Desktop display locale is invalid");
    await ipcRenderer.invoke(DESKTOP_LOCALIZATION_IPC.setDisplayLocale, locale);
  },
};
contextBridge.exposeInMainWorld("wanexLocalization", Object.freeze(localizationBridge));
import {
  DESKTOP_SERVER_IPC,
  isDesktopServerProfileList,
  type DesktopServerRendererBridge,
} from "./server/bridge.js";
import { isDesktopServerProfile } from "./server/profile.js";
import {
  DESKTOP_ASSISTANT_IPC,
  createDesktopAssistantEventRelay,
  isDesktopAssistantActionResult,
  isDesktopAssistantAttachmentUploadRequest,
  isDesktopAssistantAttachmentUploadResult,
  isDesktopAssistantConnection,
  isDesktopAssistantEvent,
  isDesktopAllowedExternalUrl,
  isDesktopAssistantSnapshot,
  isDesktopPreparedResourceDelivery,
  isDesktopSummonMode,
  type DesktopAssistantRendererBridge,
} from "./assistant/bridge.js";

const serverBridge: DesktopServerRendererBridge = {
  listProfiles: async () => {
    const value = await ipcRenderer.invoke(DESKTOP_SERVER_IPC.listProfiles);
    if (!isDesktopServerProfileList(value)) {
      throw new Error("Server profile list is invalid");
    }
    return value;
  },
  saveProfile: async (input) => {
    const value = await ipcRenderer.invoke(
      DESKTOP_SERVER_IPC.saveProfile,
      input,
    );
    if (!isDesktopServerProfile(value)) {
      throw new Error("Server profile is invalid");
    }
    return value;
  },
  removeProfile: async (profileId) => {
    await ipcRenderer.invoke(DESKTOP_SERVER_IPC.removeProfile, profileId);
  },
};

contextBridge.exposeInMainWorld("wanexServer", Object.freeze(serverBridge));

const assistantEventRelay = createDesktopAssistantEventRelay();
const assistantBridge: DesktopAssistantRendererBridge = {
  async notifyAttention(value) {
    if (!isAttentionNotification(value)) throw new Error("Invalid notification");
    return (await ipcRenderer.invoke(NOTIFICATION_IPC.show, value)) === true;
  },
  async setAttentionBadge(count) {
    if (!isAttentionBadgeCount(count)) throw new Error("Invalid badge count");
    await ipcRenderer.invoke(NOTIFICATION_IPC.badge, count);
  },
  async setTrayStatus(summary) {
    if (!isTrayActivitySummary(summary)) throw new Error("Invalid tray status");
    await ipcRenderer.invoke(NOTIFICATION_IPC.status, summary);
  },
  subscribeAttentionActivation(listener) {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => { if (isAttentionTarget(value)) listener(value); };
    ipcRenderer.on(NOTIFICATION_IPC.activate, receive);
    return () => { ipcRenderer.removeListener(NOTIFICATION_IPC.activate, receive); };
  },
  subscribeSummon(listener) {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => { if (isDesktopSummonMode(value)) listener(value); };
    ipcRenderer.on(DESKTOP_ASSISTANT_IPC.summon, receive);
    return () => { ipcRenderer.removeListener(DESKTOP_ASSISTANT_IPC.summon, receive); };
  },
  readNavigation: async () => sanitizeNavigationState(await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.readNavigation)),
  writeNavigation: async state => { await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.writeNavigation, sanitizeNavigationState(state)); },
  disconnectServer: async (generation) => { await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.disconnectServer, generation); },
  connectServer: async (request) => {
    const value = await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.connectServer, request);
    if (!isDesktopAssistantConnection(value)) throw new Error("Assistant server connection is invalid");
    return value;
  },
  readSnapshot: async (generation) => {
    const value = await ipcRenderer.invoke(
      DESKTOP_ASSISTANT_IPC.readSnapshot,
      generation,
    );
    if (!isDesktopAssistantSnapshot(value)) {
      throw new Error("Assistant snapshot is invalid");
    }
    return value;
  },
  readConversation: async request => {
    const value = await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.readConversation, request);
    if (value?.kind !== "web.conversation-read" || value.sessionId !== request.sessionId || value.conversation?.sessionId !== request.sessionId) throw new Error("Conversation read is invalid");
    return value;
  },
  searchConversations: async request => {
    const value = await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.searchConversations, request);
    if (value?.kind !== "web.conversation-search" || !Array.isArray(value.hits)) throw new Error("Conversation search is invalid");
    return value;
  },
  readUsageSummary: async request => {
    const value = await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.readUsageSummary, request);
    if (value?.kind !== "web.usage-summary" || !value.summary) throw new Error("Usage summary is invalid");
    return value;
  },
  searchWorkspaceFiles: async request => {
    const value = await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.searchWorkspaceFiles, request);
    if (value?.kind !== "web.workspace-file-search" || !Array.isArray(value.hits)) throw new Error("Workspace file search is invalid");
    return value;
  },
  dispatchAction: async (request) => {
    const value = await ipcRenderer.invoke(
      DESKTOP_ASSISTANT_IPC.dispatchAction,
      request,
    );
    if (!isDesktopAssistantActionResult(value)) {
      throw new Error("Assistant action result is invalid");
    }
    return value;
  },
  uploadAttachment: async (request) => {
    if (!isDesktopAssistantAttachmentUploadRequest(request)) {
      throw new Error("Assistant attachment upload request is invalid");
    }
    const value = await ipcRenderer.invoke(
      DESKTOP_ASSISTANT_IPC.uploadAttachment,
      request,
    );
    if (!isDesktopAssistantAttachmentUploadResult(value)) {
      throw new Error("Assistant attachment upload result is invalid");
    }
    return value;
  },
  prepareResourceDelivery: async (request) => {
    const value = await ipcRenderer.invoke(
      DESKTOP_ASSISTANT_IPC.prepareResourceDelivery,
      request,
    );
    if (!isDesktopPreparedResourceDelivery(value)) {
      throw new Error("Assistant Resource delivery is invalid");
    }
    return value;
  },
  releaseResourceDelivery: async (request) => {
    await ipcRenderer.invoke(
      DESKTOP_ASSISTANT_IPC.releaseResourceDelivery,
      request,
    );
  },
  async openExternalUrl(url) {
    if (!isDesktopAllowedExternalUrl(url)) {
      throw new Error("Desktop external URL is not allowed");
    }
    await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.openExternalUrl, url);
  },
  subscribe(generation, listener) {
    return assistantEventRelay.subscribe(generation, listener);
  },
};

contextBridge.exposeInMainWorld("wanexAssistant", Object.freeze(assistantBridge));

ipcRenderer.on(
  DESKTOP_ASSISTANT_IPC.event,
  (_event: Electron.IpcRendererEvent, value: unknown) => {
    if (isDesktopAssistantEvent(value)) assistantEventRelay.publish(value);
  },
);

// Only the trusted app frame receives this bridge; browser views have no preload.
import { WORKBENCH_IPC, isWorkbenchEvent, type WorkbenchBridge } from "./workbench/bridge.js";
const workbenchBridge: WorkbenchBridge = {
  request: value => ipcRenderer.invoke(WORKBENCH_IPC.request, value),
  subscribe(listener) {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => { if (isWorkbenchEvent(value)) listener(value); };
    ipcRenderer.on(WORKBENCH_IPC.event, receive);
    return () => ipcRenderer.removeListener(WORKBENCH_IPC.event, receive);
  },
};
contextBridge.exposeInMainWorld("wanexWorkbench", Object.freeze(workbenchBridge));

import {
  DESKTOP_CARDS_IPC,
  isDesktopCardPopoutState,
  isDesktopCardPopoutTarget,
  isDesktopCardWindowId,
  type DesktopCardsRendererBridge,
} from "./cards/bridge.js";
const cardsBridge: DesktopCardsRendererBridge = {
  async openPopout(target) {
    if (!isDesktopCardPopoutTarget(target)) {
      throw new Error("Invalid detached card target");
    }
    const value: unknown = await ipcRenderer.invoke(DESKTOP_CARDS_IPC.open, target);
    if (!isDesktopCardPopoutState(value)) {
      throw new Error("Detached card window state is invalid");
    }
    return value;
  },
  async readPopout(windowId) {
    if (!isDesktopCardWindowId(windowId)) return null;
    const value: unknown = await ipcRenderer.invoke(DESKTOP_CARDS_IPC.read, windowId);
    return value === null ? null : isDesktopCardPopoutState(value) ? value : null;
  },
  async setAlwaysOnTop(windowId, alwaysOnTop) {
    if (!isDesktopCardWindowId(windowId) || typeof alwaysOnTop !== "boolean") return null;
    const value: unknown = await ipcRenderer.invoke(
      DESKTOP_CARDS_IPC.setAlwaysOnTop,
      windowId,
      alwaysOnTop,
    );
    return value === null ? null : isDesktopCardPopoutState(value) ? value : null;
  },
  async isPointerInside(windowId) {
    if (!isDesktopCardWindowId(windowId)) return false;
    const value: unknown = await ipcRenderer.invoke(DESKTOP_CARDS_IPC.isPointerInside, windowId);
    return value === true;
  },
  async returnToApp(windowId) {
    if (!isDesktopCardWindowId(windowId)) return;
    await ipcRenderer.invoke(DESKTOP_CARDS_IPC.returnToApp, windowId);
  },
  async closePopout(windowId) {
    if (!isDesktopCardWindowId(windowId)) return;
    await ipcRenderer.invoke(DESKTOP_CARDS_IPC.close, windowId);
  },
  async closeForSession(sessionId) {
    if (typeof sessionId !== "string" || sessionId.trim().length === 0) return;
    await ipcRenderer.invoke(DESKTOP_CARDS_IPC.closeForSession, sessionId);
  },
};
contextBridge.exposeInMainWorld("wanexCards", Object.freeze(cardsBridge));

import {
  DESKTOP_QUICK_ASK_IPC,
  clampQuickAskHeight,
  isDesktopQuickAskPendingPayload,
  isDesktopScreenCaptureResult,
  type DesktopQuickAskRendererBridge,
} from "./quick-ask/bridge.js";
const quickAskBridge: DesktopQuickAskRendererBridge = {
  async captureRegion() {
    const value: unknown = await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.captureRegion);
    if (!isDesktopScreenCaptureResult(value)) {
      throw new Error("Screen capture result is invalid");
    }
    return value;
  },
  async openScreenPermissionSettings() {
    await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.openScreenPermissionSettings);
  },
  async toggle() {
    await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.toggle);
  },
  async hide() {
    await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.hide);
  },
  async resize(height) {
    if (typeof height !== "number" || !Number.isFinite(height)) return;
    await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.resize, clampQuickAskHeight(height));
  },
  async openInMainWindow(sessionId) {
    const normalized =
      typeof sessionId === "string" && sessionId.trim().length > 0
        ? sessionId.trim()
        : undefined;
    await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.openInMainWindow, normalized);
  },
  async consumePendingCapture() {
    const value: unknown = await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.consumePendingCapture);
    return value === null ? null : isDesktopQuickAskPendingPayload(value) ? value : null;
  },
  subscribePendingCapture(listener) {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
      if (isDesktopQuickAskPendingPayload(value)) listener(value);
    };
    ipcRenderer.on(DESKTOP_QUICK_ASK_IPC.pendingCaptureEvent, receive);
    return () => {
      ipcRenderer.removeListener(DESKTOP_QUICK_ASK_IPC.pendingCaptureEvent, receive);
    };
  },
  subscribeOpenSession(listener) {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
      if (value === undefined || value === null) listener(undefined);
      else if (typeof value === "string" && value.trim().length > 0) listener(value.trim());
    };
    ipcRenderer.on(DESKTOP_QUICK_ASK_IPC.openSessionEvent, receive);
    return () => {
      ipcRenderer.removeListener(DESKTOP_QUICK_ASK_IPC.openSessionEvent, receive);
    };
  },
};
contextBridge.exposeInMainWorld("wanexQuickAsk", Object.freeze(quickAskBridge));

import {
  DESKTOP_MOBILE_IPC,
  isMobileAccessState,
  isMobilePairingChallenge,
  type DesktopMobileAccessRendererBridge,
} from "./mobile/bridge.js";
const mobileBridge: DesktopMobileAccessRendererBridge = {
  async readState() {
    const value: unknown = await ipcRenderer.invoke(DESKTOP_MOBILE_IPC.readState);
    if (!isMobileAccessState(value)) throw new Error("Mobile access state is invalid");
    return value;
  },
  async setEnabled(enabled) {
    if (typeof enabled !== "boolean") throw new Error("Mobile access flag is invalid");
    const value: unknown = await ipcRenderer.invoke(DESKTOP_MOBILE_IPC.setEnabled, enabled);
    if (!isMobileAccessState(value)) throw new Error("Mobile access state is invalid");
    return value;
  },
  async createPairing(hostAddress) {
    const normalized =
      typeof hostAddress === "string" && hostAddress.trim().length > 0
        ? hostAddress.trim()
        : undefined;
    const value: unknown = await ipcRenderer.invoke(DESKTOP_MOBILE_IPC.createPairing, normalized);
    if (!isMobilePairingChallenge(value)) throw new Error("Mobile pairing challenge is invalid");
    return value;
  },
  async revokeDevice(deviceId) {
    if (typeof deviceId !== "string" || deviceId.trim().length === 0) {
      throw new Error("Mobile device ID is invalid");
    }
    const value: unknown = await ipcRenderer.invoke(
      DESKTOP_MOBILE_IPC.revokeDevice,
      deviceId.trim(),
    );
    if (!isMobileAccessState(value)) throw new Error("Mobile access state is invalid");
    return value;
  },
  subscribeChanged(listener) {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
      if (isMobileAccessState(value)) listener(value);
    };
    ipcRenderer.on(DESKTOP_MOBILE_IPC.changedEvent, receive);
    return () => {
      ipcRenderer.removeListener(DESKTOP_MOBILE_IPC.changedEvent, receive);
    };
  },
};
contextBridge.exposeInMainWorld("wanexMobile", Object.freeze(mobileBridge));
