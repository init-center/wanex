import { contextBridge, ipcRenderer } from "electron";
import {
  DESKTOP_ASSISTANT_IPC,
  createDesktopAssistantEventRelay,
  type DesktopAssistantEvent,
  type DesktopAssistantRendererBridge,
  type DesktopSummonMode,
} from "./assistant/bridge.js";
import {
  CARD_POPOUT_QUERY_PARAM,
  DESKTOP_CARDS_IPC,
  type DesktopCardsRendererBridge,
} from "./cards/bridge.js";
import {
  DESKTOP_LOCALIZATION_IPC,
  type DesktopLocalizationBridge,
} from "./localization/bridge.js";
import {
  DESKTOP_MOBILE_IPC,
  type DesktopMobileAccessRendererBridge,
  type MobileAccessState,
} from "./mobile/bridge.js";
import {
  NOTIFICATION_IPC,
  type AttentionTarget,
} from "./notifications/bridge.js";
import {
  DESKTOP_QUICK_ASK_IPC,
  DESKTOP_REGION_CAPTURE_IPC,
  QUICK_ASK_QUERY_PARAM,
  REGION_CAPTURE_QUERY_PARAM,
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

type DesktopWindowRole = "main" | "card-popout" | "quick-ask" | "region-capture";

function resolveDesktopWindowRole(): DesktopWindowRole {
  const search = typeof globalThis.location?.search === "string"
    ? globalThis.location.search
    : "";
  const params = new URLSearchParams(search);
  if (params.has(CARD_POPOUT_QUERY_PARAM)) return "card-popout";
  if (params.get(REGION_CAPTURE_QUERY_PARAM) === "1") return "region-capture";
  if (params.get(QUICK_ASK_QUERY_PARAM) === "1") return "quick-ask";
  return "main";
}

const role = resolveDesktopWindowRole();

// All Desktop windows may read the current localization state; only main may mutate display locale.
const localizationBridge: DesktopLocalizationBridge = {
  readState: () => ipcRenderer.invoke(DESKTOP_LOCALIZATION_IPC.readState),
  async setDisplayLocale(locale) {
    await ipcRenderer.invoke(DESKTOP_LOCALIZATION_IPC.setDisplayLocale, locale);
  },
};
contextBridge.exposeInMainWorld(
  "wanexLocalization",
  Object.freeze(
    role === "main"
      ? localizationBridge
      : { readState: localizationBridge.readState },
  ),
);

if (role === "region-capture") {
  const regionCaptureBridge: DesktopRegionCaptureRendererBridge = {
    readFrame: () => ipcRenderer.invoke(DESKTOP_REGION_CAPTURE_IPC.readFrame),
    async complete(selection) {
      await ipcRenderer.invoke(DESKTOP_REGION_CAPTURE_IPC.complete, selection);
    },
  };
  contextBridge.exposeInMainWorld("wanexRegionCapture", Object.freeze(regionCaptureBridge));
} else if (role === "card-popout") {
  const popoutCardsBridge: Pick<
    DesktopCardsRendererBridge,
    "readPopout" | "setAlwaysOnTop" | "returnToApp" | "closePopout"
  > = {
    readPopout: (windowId) => ipcRenderer.invoke(DESKTOP_CARDS_IPC.read, windowId),
    setAlwaysOnTop: (windowId, alwaysOnTop) =>
      ipcRenderer.invoke(DESKTOP_CARDS_IPC.setAlwaysOnTop, windowId, alwaysOnTop),
    async returnToApp(windowId) {
      await ipcRenderer.invoke(DESKTOP_CARDS_IPC.returnToApp, windowId);
    },
    async closePopout(windowId) {
      await ipcRenderer.invoke(DESKTOP_CARDS_IPC.close, windowId);
    },
  };
  contextBridge.exposeInMainWorld("wanexCards", Object.freeze(popoutCardsBridge));
  contextBridge.exposeInMainWorld(
    "wanexAssistant",
    Object.freeze({
      async openExternalUrl(url: string) {
        await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.openExternalUrl, url);
      },
    }),
  );
} else if (role === "quick-ask") {
  const quickAskBridge: Pick<
    DesktopQuickAskRendererBridge,
    | "captureRegion"
    | "openScreenPermissionSettings"
    | "toggle"
    | "hide"
    | "resize"
    | "openInMainWindow"
    | "consumePendingCapture"
    | "subscribePendingCapture"
  > = {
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
      await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.resize, height);
    },
    async openInMainWindow(sessionId) {
      await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.openInMainWindow, sessionId);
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
  };
  contextBridge.exposeInMainWorld("wanexQuickAsk", Object.freeze(quickAskBridge));
  contextBridge.exposeInMainWorld(
    "wanexAssistant",
    Object.freeze({
      async openExternalUrl(url: string) {
        await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.openExternalUrl, url);
      },
    }),
  );
} else {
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
      return (await ipcRenderer.invoke(NOTIFICATION_IPC.show, value)) === true;
    },
    async setAttentionBadge(count) {
      await ipcRenderer.invoke(NOTIFICATION_IPC.badge, count);
    },
    async setTrayStatus(summary) {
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
      await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.writeNavigation, state);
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
    uploadAttachment: (request) =>
      ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.uploadAttachment, request),
    prepareResourceDelivery: (request) =>
      ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.prepareResourceDelivery, request),
    async releaseResourceDelivery(request) {
      await ipcRenderer.invoke(DESKTOP_ASSISTANT_IPC.releaseResourceDelivery, request);
    },
    async openExternalUrl(url) {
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

  // Only the trusted main app frame receives this bridge; browser views have no preload.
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

  const mainCardsBridge: Pick<DesktopCardsRendererBridge, "openPopout" | "closeForSession"> = {
    openPopout: (target) => ipcRenderer.invoke(DESKTOP_CARDS_IPC.open, target),
    async closeForSession(sessionId) {
      await ipcRenderer.invoke(DESKTOP_CARDS_IPC.closeForSession, sessionId);
    },
  };
  contextBridge.exposeInMainWorld("wanexCards", Object.freeze(mainCardsBridge));

  const openSessionListeners = new Set<(sessionId: string | undefined) => void>();
  let pendingOpenSession:
    | { readonly hasValue: true; readonly sessionId: string | undefined }
    | undefined;
  ipcRenderer.on(
    DESKTOP_QUICK_ASK_IPC.openSessionEvent,
    (_event: Electron.IpcRendererEvent, value: string | null | undefined) => {
      const normalized =
        typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
      if (openSessionListeners.size === 0) {
        pendingOpenSession = { hasValue: true, sessionId: normalized };
        return;
      }
      for (const listener of [...openSessionListeners]) listener(normalized);
    },
  );

  const mainQuickAskBridge: Pick<
    DesktopQuickAskRendererBridge,
    "captureRegion" | "openScreenPermissionSettings" | "toggle" | "subscribeOpenSession"
  > = {
    captureRegion: () => ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.captureRegion),
    async openScreenPermissionSettings() {
      await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.openScreenPermissionSettings);
    },
    async toggle() {
      await ipcRenderer.invoke(DESKTOP_QUICK_ASK_IPC.toggle);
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
  contextBridge.exposeInMainWorld("wanexQuickAsk", Object.freeze(mainQuickAskBridge));

  const mobileBridge: DesktopMobileAccessRendererBridge = {
    readState: () => ipcRenderer.invoke(DESKTOP_MOBILE_IPC.readState),
    setEnabled: (enabled) => ipcRenderer.invoke(DESKTOP_MOBILE_IPC.setEnabled, enabled),
    createPairing: (hostAddress) => ipcRenderer.invoke(DESKTOP_MOBILE_IPC.createPairing, hostAddress),
    revokeDevice: (deviceId) => ipcRenderer.invoke(DESKTOP_MOBILE_IPC.revokeDevice, deviceId),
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
}
