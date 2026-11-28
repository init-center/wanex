import { contextBridge, ipcRenderer } from "electron";
import {
  DESKTOP_ASSISTANT_IPC,
  createDesktopAssistantEventRelay,
  isDesktopAllowedExternalUrl,
  isDesktopAssistantAttachmentUploadRequest,
  type DesktopAssistantEvent,
  type DesktopAssistantRendererBridge,
  type DesktopSummonMode,
} from "./assistant/bridge.js";
import { sanitizeNavigationState } from "./assistant/navigation-store.js";
import {
  DESKTOP_CARDS_IPC,
  isDesktopCardPopoutTarget,
  isDesktopCardWindowId,
  type DesktopCardsRendererBridge,
} from "./cards/bridge.js";
import {
  DESKTOP_LOCALIZATION_IPC,
  isDesktopDisplayLocale,
  type DesktopLocalizationBridge,
} from "./localization/bridge.js";
import {
  DESKTOP_MOBILE_IPC,
  type DesktopMobileAccessRendererBridge,
  type MobileAccessState,
} from "./mobile/bridge.js";
import {
  NOTIFICATION_IPC,
  isAttentionBadgeCount,
  isAttentionNotification,
  isTrayActivitySummary,
  type AttentionTarget,
} from "./notifications/bridge.js";
import {
  DESKTOP_QUICK_ASK_IPC,
  DESKTOP_REGION_CAPTURE_IPC,
  clampQuickAskHeight,
  type DesktopQuickAskPendingPayload,
  type DesktopQuickAskRendererBridge,
  type DesktopRegionCaptureRendererBridge,
} from "./quick-ask/bridge.js";
import {
  DESKTOP_SERVER_IPC,
  type DesktopServerRendererBridge,
} from "./server/bridge.js";
import {
  WORKBENCH_IPC,
  type WorkbenchBridge,
  type WorkbenchEvent,
} from "./workbench/bridge.js";

const localizationBridge: DesktopLocalizationBridge = {
  readState: () => ipcRenderer.invoke(DESKTOP_LOCALIZATION_IPC.readState),
  async setDisplayLocale(locale) {
    if (!isDesktopDisplayLocale(locale)) throw new Error("Desktop display locale is invalid");
    await ipcRenderer.invoke(DESKTOP_LOCALIZATION_IPC.setDisplayLocale, locale);
  },
};
contextBridge.exposeInMainWorld("wanexLocalization", Object.freeze(localizationBridge));

const serverBridge: DesktopServerRendererBridge = {
  listProfiles: () => ipcRenderer.invoke(DESKTOP_SERVER_IPC.listProfiles),
  saveProfile: (input) => ipcRenderer.invoke(DESKTOP_SERVER_IPC.saveProfile, input),
  async removeProfile(profileId) {
    await ipcRenderer.invoke(DESKTOP_SERVER_IPC.removeProfile, profileId);
  },
};
contextBridge.exposeInMainWorld("wanexServer", Object.freeze(serverBridge));

const assistantEventRelay = createDesktopAssistantEventRelay();
const summonListeners = new Set<(mode: DesktopSummonMode) => void>();
let pendingSummonMode: DesktopSummonMode | undefined;
ipcRenderer.on(
  DESKTOP_ASSISTANT_IPC.summon,
  (_event: Electron.IpcRendererEvent, value: DesktopSummonMode) => {
    if (summonListeners.size === 0) {
      pendingSummonMode = value;
      return;
    }
    for (const listener of [...summonListeners]) listener(value);
  },
);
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
    const receive = (_event: Electron.IpcRendererEvent, value: AttentionTarget) => {
      listener(value);
    };
    ipcRenderer.on(NOTIFICATION_IPC.activate, receive);
    return () => {
      ipcRenderer.removeListener(NOTIFICATION_IPC.activate, receive);
    };
  },
  subscribeSummon(listener) {
    summonListeners.add(listener);
    if (pendingSummonMode !== undefined) {
      const queued = pendingSummonMode;
      pendingSummonMode = undefined;
      listener(queued);
    }
    return () => {
      summonListeners.delete(listener);
    };
  },
  readNavigation: () => ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.readNavigation),
  async writeNavigation(state) {
    await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.writeNavigation, sanitizeNavigationState(state));
  },
  async disconnectServer(generation) {
    await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.disconnectServer, generation);
  },
  connectServer: (request) => ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.connectServer, request),
  readSnapshot: (generation) => ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.readSnapshot, generation),
  readConversation: (request) =>
    ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.readConversation, request),
  searchConversations: (request) =>
    ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.searchConversations, request),
  readUsageSummary: (request) =>
    ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.readUsageSummary, request),
  searchWorkspaceFiles: (request) =>
    ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.searchWorkspaceFiles, request),
  dispatchAction: (request) => ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.dispatchAction, request),
  async uploadAttachment(request) {
    if (!isDesktopAssistantAttachmentUploadRequest(request)) {
      throw new Error("Assistant attachment upload request is invalid");
    }
    return await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.uploadAttachment, request);
  },
  prepareResourceDelivery: (request) =>
    ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.prepareResourceDelivery, request),
  async releaseResourceDelivery(request) {
    await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.releaseResourceDelivery, request);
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
  (_event: Electron.IpcRendererEvent, value: DesktopAssistantEvent) => {
    assistantEventRelay.publish(value);
  },
);

// Only the trusted app frame receives this bridge; browser views have no preload.
const workbenchBridge: WorkbenchBridge = {
  request: (value) => ipcRenderer.invoke(WORKBENCH_IPC.request, value),
  subscribe(listener) {
    const receive = (_event: Electron.IpcRendererEvent, value: WorkbenchEvent) => {
      listener(value);
    };
    ipcRenderer.on(WORKBENCH_IPC.event, receive);
    return () => ipcRenderer.removeListener(WORKBENCH_IPC.event, receive);
  },
};
contextBridge.exposeInMainWorld("wanexWorkbench", Object.freeze(workbenchBridge));

const cardsBridge: DesktopCardsRendererBridge = {
  async openPopout(target) {
    if (!isDesktopCardPopoutTarget(target)) {
      throw new Error("Invalid detached card target");
    }
    return await ipcRenderer.invoke(DESKTOP_CARDS_IPC.open, target);
  },
  async readPopout(windowId) {
    if (!isDesktopCardWindowId(windowId)) return null;
    return await ipcRenderer.invoke(DESKTOP_CARDS_IPC.read, windowId);
  },
  async setAlwaysOnTop(windowId, alwaysOnTop) {
    if (!isDesktopCardWindowId(windowId) || typeof alwaysOnTop !== "boolean") return null;
    return await ipcRenderer.invoke(DESKTOP_CARDS_IPC.setAlwaysOnTop, windowId, alwaysOnTop);
  },
  async isPointerInside(windowId) {
    if (!isDesktopCardWindowId(windowId)) return false;
    return (await ipcRenderer.invoke(DESKTOP_CARDS_IPC.isPointerInside, windowId)) === true;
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

const openSessionListeners = new Set<(sessionId: string | undefined) => void>();
let pendingOpenSession: { readonly hasValue: true; readonly sessionId: string | undefined } | undefined;
ipcRenderer.on(
  DESKTOP_QUICK_ASK_IPC.openSessionEvent,
  (_event: Electron.IpcRendererEvent, value: string | null | undefined) => {
    const normalized = typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
    if (openSessionListeners.size === 0) {
      pendingOpenSession = { hasValue: true, sessionId: normalized };
      return;
    }
    for (const listener of [...openSessionListeners]) listener(normalized);
  },
);

const quickAskBridge: DesktopQuickAskRendererBridge = {
  captureRegion: () => ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.captureRegion),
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
  consumePendingCapture: () => ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.consumePendingCapture),
  subscribePendingCapture(listener) {
    const receive = (_event: Electron.IpcRendererEvent, value: DesktopQuickAskPendingPayload) => {
      listener(value);
    };
    ipcRenderer.on(DESKTOP_QUICK_ASK_IPC.pendingCaptureEvent, receive);
    return () => {
      ipcRenderer.removeListener(DESKTOP_QUICK_ASK_IPC.pendingCaptureEvent, receive);
    };
  },
  subscribeOpenSession(listener) {
    openSessionListeners.add(listener);
    if (pendingOpenSession !== undefined) {
      const queued = pendingOpenSession.sessionId;
      pendingOpenSession = undefined;
      listener(queued);
    }
    return () => {
      openSessionListeners.delete(listener);
    };
  },
};
contextBridge.exposeInMainWorld("wanexQuickAsk", Object.freeze(quickAskBridge));

const regionCaptureBridge: DesktopRegionCaptureRendererBridge = {
  readFrame: () => ipcRenderer.invoke(DESKTOP_REGION_CAPTURE_IPC.readFrame),
  async complete(selection) {
    await ipcRenderer.invoke(DESKTOP_REGION_CAPTURE_IPC.complete, selection);
  },
};
contextBridge.exposeInMainWorld("wanexRegionCapture", Object.freeze(regionCaptureBridge));

const mobileBridge: DesktopMobileAccessRendererBridge = {
  readState: () => ipcRenderer.invoke(DESKTOP_MOBILE_IPC.readState),
  async setEnabled(enabled) {
    if (typeof enabled !== "boolean") throw new Error("Mobile access flag is invalid");
    return await ipcRenderer.invoke(DESKTOP_MOBILE_IPC.setEnabled, enabled);
  },
  createPairing(hostAddress) {
    const normalized =
      typeof hostAddress === "string" && hostAddress.trim().length > 0
        ? hostAddress.trim()
        : undefined;
    return ipcRenderer.invoke(DESKTOP_MOBILE_IPC.createPairing, normalized);
  },
  async revokeDevice(deviceId) {
    if (typeof deviceId !== "string" || deviceId.trim().length === 0) {
      throw new Error("Mobile device ID is invalid");
    }
    return await ipcRenderer.invoke(DESKTOP_MOBILE_IPC.revokeDevice, deviceId.trim());
  },
  subscribeChanged(listener) {
    const receive = (_event: Electron.IpcRendererEvent, value: MobileAccessState) => {
      listener(value);
    };
    ipcRenderer.on(DESKTOP_MOBILE_IPC.changedEvent, receive);
    return () => {
      ipcRenderer.removeListener(DESKTOP_MOBILE_IPC.changedEvent, receive);
    };
  },
};
contextBridge.exposeInMainWorld("wanexMobile", Object.freeze(mobileBridge));
