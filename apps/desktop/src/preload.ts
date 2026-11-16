import { NOTIFICATION_IPC, isAttentionNotification, isAttentionTarget } from "./notifications/bridge.js";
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
  isDesktopLoopbackPreviewUrl,
  isDesktopAssistantSnapshot,
  isDesktopPreparedResourceDelivery,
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
  subscribeAttentionActivation(listener) {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown) => { if (isAttentionTarget(value)) listener(value); };
    ipcRenderer.on(NOTIFICATION_IPC.activate, receive);
    return () => { ipcRenderer.removeListener(NOTIFICATION_IPC.activate, receive); };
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
    if (!isDesktopLoopbackPreviewUrl(url)) {
      throw new Error("Desktop external URL is not a loopback preview");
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
