import { installWorkbenchIpc } from "./workbench/ipc.js";
import { formatWanexDesktopError } from "./errors.js";
import { runPackagedAcceptance } from "./acceptance/packaged.js";
import { resolveDesktopAcceptancePolicy } from "./acceptance/environment.js";
import { DesktopAcceptanceRuntime } from "./acceptance/runtime.js";
import { installAttentionNotifications } from "./notifications/ipc.js";
import { createDesktopNavigationStore } from "./assistant/navigation-store.js";
import { performance } from "node:perf_hooks";
import { join, parse } from "node:path";
import { homedir } from "node:os";
import { readFile, realpath, writeFile } from "node:fs/promises";
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  powerMonitor,
  protocol,
  screen,
  shell,
  systemPreferences,
  Tray,
  type Event as ElectronEvent,
} from "electron";
import {
  startAssistantWebApp,
  localSecretNamespace,
  type LocalStorageConfig,
  type AssistantWebApp,
} from "@wanex/assistant-host";
import { createWanexLocalKeychainSecretStoreFromBinding } from "@wanex/local-credential-store/binding";
import { wanexLocalCredentialPolicy } from "@wanex/local-credential-store";
import { resolveLocalSystemService } from "@wanex/assistant-host/system-service";
import {
  loadWanexDesktopCredentialBinding,
  resolveWanexDesktopCredentialArtifact,
  WANEX_DESKTOP_CREDENTIAL_ARTIFACT_FILE,
} from "./credential-artifact.js";
import {
  closeWanexDesktopOwnedResources,
  createWanexDesktopOwnedLifecycle,
  shouldShutdownAfterWindowAllClosed,
} from "./lifecycle.js";
import {
  createWanexDesktopProofFailureReceipt,
} from "./acceptance/embedded/proof-failure.js";
import {
  createWanexDesktopNavigationPolicy,
  allowsDesktopPermission,
  resolveWanexDesktopWindowChrome,
  type WanexDesktopNavigationPolicy,
  type WanexDesktopWindowChromePolicy,
} from "./window-policy.js";
import {
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  readDesktopWindowState,
  resolveDesktopWindowBounds,
  writeDesktopWindowState,
  type DesktopWindowBounds,
} from "./window-state.js";
import {
  createLunarTrayIconPng,
  installDesktopTrayAndShortcut,
  type DesktopTrayController,
} from "./tray.js";
import { DESKTOP_ASSISTANT_IPC, type DesktopSummonMode } from "./assistant/bridge.js";
import {
  createDesktopExtensionComposition,
  createDesktopExtensionProofComposition,
  createDesktopExtensionProofSelectionQueue,
  selectLocalExtensionDirectory,
} from "./extensions.js";
import {
  WANEX_DESKTOP_PLUGIN_PROOF_EXPECTED,
} from "./acceptance/embedded/proof-contract.js";
import { desktopRendererAssets } from "./renderer-assets.js";
import { createDesktopServerProfileCatalog } from "./server/profile-catalog.js";
import {
  createDesktopServerConnectionManager,
  type DesktopServerConnectionManager,
} from "./server/connection-manager.js";
import { installDesktopServerIpc } from "./server/ipc.js";
import { installDesktopMobileAccessIpc } from "./mobile/ipc.js";
import {
  createDesktopAssistantLocationOwner,
  type DesktopAssistantLocationOwner,
} from "./assistant/owner.js";
import { installDesktopAssistantIpc } from "./assistant/ipc.js";
import {
  createDesktopAssistantResourceRelay,
  DESKTOP_RESOURCE_PROTOCOL_PRIVILEGES,
  installDesktopResourceProtocol,
} from "./assistant/resource-relay.js";
import { createDesktopServerResourceTransport } from "./server/resource-transport.js";
import { createDesktopServerAttachmentTransport } from "./server/attachment-transport.js";
import {
  acquireDesktopSingleInstanceLock,
  DesktopSingleInstanceLockUnavailableError,
} from "./instance-lock.js";
import { createDesktopNativeLocalization } from "./localization/native.js";
import { installDesktopLocalizationIpc } from "./localization/ipc.js";
import { desktopProofClientLanguages, prepareDesktopProofLanguage } from "./acceptance/localization.js";
import {
  createDesktopWorkspaceTaskProfilePolicy,
  formatWorkspaceTaskProfileTrustDetail,
} from "./workspace-task-profile-trust.js";
import { DESKTOP_WORKSPACE_COMMAND_PROGRAMS } from "./workspace-command-profile.js";
import { desktopDevelopment } from "./development.js";
import { CARD_POPOUT_QUERY_PARAM } from "./cards/bridge.js";
import {
  createDesktopCardPopoutManager,
  installDesktopCardsIpc,
  type DesktopCardPopoutManager,
} from "./cards/manager.js";
import {
  DESKTOP_QUICK_ASK_IPC,
  QUICK_ASK_DEFAULT_WIDTH,
  QUICK_ASK_MIN_HEIGHT,
  QUICK_ASK_QUERY_PARAM,
  QUICK_ASK_SCREEN_MARGIN,
  resolveQuickAskBounds,
  type QuickAskCustomPosition,
} from "./quick-ask/bridge.js";
import {
  MACOS_SCREEN_PERMISSION_URL,
  captureScreenRegion,
} from "./quick-ask/capture.js";
import {
  createDesktopQuickAskManager,
  installDesktopQuickAskIpc,
  type DesktopQuickAskManager,
} from "./quick-ask/manager.js";

const processStartedAt = performance.now();
const proofReceiptPath = process.env.WANEX_DESKTOP_PROOF_RECEIPT;
const proofNormalScreenshotPath =
  process.env.WANEX_DESKTOP_PROOF_NORMAL_SCREENSHOT;
const proofNarrowScreenshotPath =
  process.env.WANEX_DESKTOP_PROOF_NARROW_SCREENSHOT;
const proofUserDataPath = process.env.WANEX_DESKTOP_PROOF_USER_DATA;
const proofProfileId = process.env.WANEX_DESKTOP_PROOF_PROFILE_ID;
const proofProviderBaseUrl = process.env.WANEX_DESKTOP_PROOF_PROVIDER_BASE_URL;
const proofProviderCredential =
  process.env.WANEX_DESKTOP_PROOF_PROVIDER_CREDENTIAL;
const proofRemoteServerUrl = process.env.WANEX_DESKTOP_PROOF_REMOTE_SERVER_URL;
const proofRemoteProfileId = process.env.WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID;
const proofRemoteProfileName =
  process.env.WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME;
const proofStep = process.env.WANEX_DESKTOP_PROOF_STEP;
const proofExtensionSelections =
  process.env.WANEX_DESKTOP_PROOF_EXTENSION_SELECTIONS;
const LOCAL_WORKSPACE_HOST_ID = "local-assistant";
const acceptancePolicy = resolveDesktopAcceptancePolicy(process.env);
const acceptance = acceptancePolicy === undefined ? undefined : new DesktopAcceptanceRuntime(acceptancePolicy, app);

if (desktopDevelopment !== undefined) {
  if (app.isPackaged) throw new Error("Desktop development cannot run as a packaged application");
  app.setPath("userData", desktopDevelopment.userDataPath);
} else if (proofUserDataPath !== undefined) {
  app.setPath("userData", proofUserDataPath);
}
app.setName("Wanex");
app.setAppUserModelId("com.wanex.assistant.desktop");
app.commandLine.appendSwitch("proxy-bypass-list", "<-loopback>");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "wanex-resource",
    privileges: DESKTOP_RESOURCE_PROTOCOL_PRIVILEGES,
  },
]);

let assistant: AssistantWebApp | undefined;
let developmentRenderer: Awaited<ReturnType<NonNullable<typeof desktopDevelopment>["startRenderer"]>> | undefined;
let rendererUrl: string | undefined;
let serverConnections: DesktopServerConnectionManager | undefined;
let assistantLocations: DesktopAssistantLocationOwner | undefined;
let removeWorkbenchIpc: (() => void) | undefined;
let removeServerIpc: (() => void) | undefined;
let removeMobileIpc: (() => void) | undefined;
let removeAssistantIpc: (() => void) | undefined;
let removeResourceProtocol: (() => void) | undefined;
let removeAttentionIpc: (() => void) | undefined;
let removeLocalizationIpc: (() => void) | undefined;
let removeCardsIpc: (() => void) | undefined;
let cardPopouts: DesktopCardPopoutManager | undefined;
let removeQuickAskIpc: (() => void) | undefined;
let quickAsk: DesktopQuickAskManager | undefined;
let removePowerMonitor: (() => void) | undefined;
let trayController: DesktopTrayController | undefined;
let nativeLocalization: ReturnType<typeof createDesktopNativeLocalization> | undefined;
let window: BrowserWindow | undefined;
let windowNavigation: WanexDesktopNavigationPolicy | undefined;
let savedWindowState: DesktopWindowBounds | undefined;
const persistWindowGeometry = acceptancePolicy === undefined && proofReceiptPath === undefined;
let exitAllowed = false;
let exitCode = 0;
let failurePhase = "electron_startup";
const instanceLock = acquireDesktopSingleInstanceLock(app);
const lifecycle = createWanexDesktopOwnedLifecycle(async () => {
  try {
    const ownedWindow = window;
    const ownedTray = trayController;
    const ownedCardPopouts = cardPopouts;
    const ownedQuickAsk = quickAsk;
    const detach = [
      removeWorkbenchIpc,
      () => { ownedCardPopouts?.closeAll(); },
      () => { ownedQuickAsk?.dispose(); },
      () => { ownedTray?.dispose(); },
      () => { if (ownedWindow && !ownedWindow.isDestroyed()) ownedWindow.destroy(); },
      removeQuickAskIpc, removeCardsIpc, removeAttentionIpc, removeLocalizationIpc, removePowerMonitor, removeResourceProtocol,
      removeAssistantIpc, removeServerIpc, removeMobileIpc,
    ].filter((close): close is () => void => close !== undefined);
    const ownedDevelopmentRenderer = developmentRenderer;
    const ownedServerConnections = serverConnections;
    const ownedAssistantLocations = assistantLocations;
    const ownedAssistant = assistant;
    // Transfer ownership before cleanup can invoke callbacks or fail.
    trayController = undefined;
    cardPopouts = undefined;
    removeCardsIpc = undefined;
    quickAsk = undefined;
    removeQuickAskIpc = undefined;
    removeWorkbenchIpc = undefined;
    window = undefined;
    windowNavigation = undefined;
    developmentRenderer = undefined;
    removeAttentionIpc = undefined;
    removeLocalizationIpc = undefined;
    removePowerMonitor = undefined;
    removeResourceProtocol = undefined;
    removeAssistantIpc = undefined;
    removeServerIpc = undefined;
    removeMobileIpc = undefined;
    serverConnections = undefined;
    assistantLocations = undefined;
    assistant = undefined;
    await closeWanexDesktopOwnedResources({
      detach,
      ...(ownedDevelopmentRenderer === undefined ? {} : { renderer: () => ownedDevelopmentRenderer.close() }),
      ...(ownedAssistantLocations === undefined ? {} : { assistantLocations: () => ownedAssistantLocations.close() }),
      ...(ownedServerConnections === undefined ? {} : { serverConnections: () => ownedServerConnections.close() }),
      ...(ownedAssistant === undefined ? {} : { assistant: () => ownedAssistant.close() }),
    });
  } finally {
    try { await acceptance?.finish(); } finally { instanceLock.release(); }
  }
});

if (!instanceLock.acquired) {
  if (proofReceiptPath === undefined) {
    app.quit();
  } else {
    void failProofBeforeStartup(
      new DesktopSingleInstanceLockUnavailableError(),
    );
  }
} else {
  installAppLifecycle();
  void start().catch(async (error: unknown) => {
    console.error(formatWanexDesktopError(error));
    const assistantDiagnostics = await readProofAssistantDiagnostics();
    await writeProofReceipt(
      createWanexDesktopProofFailureReceipt({
        error,
        failurePhase,
        ...(proofStep === undefined ? {} : { proofStep }),
        ...(assistantDiagnostics === undefined ? {} : { assistantDiagnostics }),
      }),
    );
    await shutdown(1);
  });
}

async function readProofAssistantDiagnostics(): Promise<unknown | undefined> {
  const activeAssistant = assistant;
  if (proofStep !== "lifecycle" || activeAssistant === undefined) {
    return undefined;
  }
  const observed = activeAssistant.controller.snapshot();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const refreshed = await Promise.race([
      activeAssistant.controller.refresh(),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          timedOut = true;
          reject(new Error("Assistant diagnostics timed out"));
        }, 2_000);
      }),
    ]);
    return { refreshState: "succeeded", observed, refreshed };
  } catch (error) {
    desktopProofDiagnostic("read-assistant-diagnostics", error);
    return {
      refreshState: timedOut ? "timed_out" : "failed",
      observed,
    };
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

async function failProofBeforeStartup(error: Error): Promise<void> {
  console.error(formatWanexDesktopError(error));
  try {
    await writeProofReceipt(
      createWanexDesktopProofFailureReceipt({
        error,
        failurePhase: "single_instance_lock",
        ...(proofStep === undefined ? {} : { proofStep }),
      }),
    );
  } finally {
    app.exit(1);
  }
}

async function start(): Promise<void> {
  await app.whenReady();
  const appReadyAt = performance.now();
  nativeLocalization = createDesktopNativeLocalization(desktopProofClientLanguages([
    ...app.getPreferredSystemLanguages(), app.getLocale(),
  ], proofReceiptPath !== undefined));
  updateNativeMenu();
  if (persistWindowGeometry) {
    savedWindowState = await readDesktopWindowState(app.getPath("userData"));
    trayController = installDesktopTrayAndShortcut({
      labels: requiredNativeLocalization().trayText(),
      isWindowVisible: () => window !== undefined && !window.isDestroyed() && window.isVisible(),
      createTray: () => {
        const icon = nativeImage.createFromBuffer(createLunarTrayIconPng(18));
        if (process.platform === "darwin") icon.setTemplateImage(true);
        return new Tray(icon);
      },
      buildMenu: (template) => Menu.buildFromTemplate(template),
      registerShortcut: (accelerator, listener) => globalShortcut.register(accelerator, listener),
      unregisterShortcut: (accelerator) => globalShortcut.unregister(accelerator),
      onSummon: (toggleIfFocused) => summonAssistantWindow(toggleIfFocused, "focus"),
      onQuickAsk: () => {
        void quickAsk?.toggle();
      },
      onScreenshotAsk: () => {
        void quickAsk?.openWithScreenshot();
      },
      onNewConversation: () => summonAssistantWindow(false, "new"),
      onOpenSettings: () => summonAssistantWindow(false, "settings"),
      onHide: () => {
        if (window !== undefined && !window.isDestroyed()) window.hide();
      },
      onQuit: () => {
        void shutdown(0);
      },
    });
  }
  const windowChrome = resolveWanexDesktopWindowChrome(process.platform);
  const createdWindow = createAssistantWindow(windowChrome);
  window = createdWindow.window;
  windowNavigation = createdWindow.navigation;
  const storage: LocalStorageConfig = {
    kind: "profile",
    rootDir: app.getPath("userData"),
    profileId:
      desktopDevelopment?.profileId ?? (proofReceiptPath === undefined
        ? process.env.WANEX_DESKTOP_PROFILE_ID ?? "default"
        : requiredProofValue(proofProfileId, "profile ID")),
    mode: "persistent",
  };
  failurePhase = "startup_prerequisites";
  const prerequisitesStartedAt = performance.now();
  let artifactVerifiedAt = prerequisitesStartedAt;
  let credentialResolvedAt = prerequisitesStartedAt;
  const [service, credentialStore] = await Promise.all([
    resolveDesktopSystemService().then((resolved) => {
      artifactVerifiedAt = performance.now();
      return resolved;
    }),
    createDesktopCredentialStore(storage).then((resolved) => {
      credentialResolvedAt = performance.now();
      return resolved;
    }),
  ]);
  const prerequisitesReadyAt = performance.now();
  const proofSelection = createDesktopExtensionProofSelectionQueue({
    proofEnabled: proofReceiptPath !== undefined,
    serializedSelections: proofExtensionSelections,
  });
  const remoteProfileProofValues = [
    proofRemoteServerUrl,
    proofRemoteProfileId,
    proofRemoteProfileName,
  ];
  const remoteProofStep =
    proofStep === "relaunch-remote-assistant" ||
    proofStep === "relaunch-remote-assistant-restore" ||
    proofStep === "relaunch-remote-media" ||
    proofStep === "relaunch-remote-media-restore";
  if (remoteProfileProofValues.some((value) => value !== undefined) && !remoteProofStep) {
    throw new Error(
      "Desktop remote proof values are only valid for a remote proof step",
    );
  }
  if (
    remoteProofStep &&
    remoteProfileProofValues.some((value) => value === undefined)
  ) {
    throw new Error(
      "Desktop remote proof requires Server URL and Profile values",
    );
  }
  const pluginCompositionOptions = {
    userDataDir: app.getPath("userData"),
    selectLocalPackage:
      proofSelection ??
      (async () =>
        await selectLocalExtensionDirectory(async () => {
          const options = requiredNativeLocalization().directoryDialog("extension");
          const owner = window;
          return await openDirectoryDialog(options, owner);
        })),
  };
  const pluginComposition =
    proofStep === "relaunch-plugin-install"
      ? createDesktopExtensionProofComposition({
          ...pluginCompositionOptions,
          proofEnabled: proofReceiptPath !== undefined,
          failHostCreationOnce: {
            pluginId: WANEX_DESKTOP_PLUGIN_PROOF_EXPECTED.pluginId,
            version: WANEX_DESKTOP_PLUGIN_PROOF_EXPECTED.v2Version,
          },
        })
      : createDesktopExtensionComposition(pluginCompositionOptions);
  failurePhase = "assistant_host_startup";
  assistant = await startAssistantWebApp({
    browserAssets: desktopRendererAssets,
    ...(process.env.WANEX_TAVILY_API_KEY ? { tavilyApiKey: process.env.WANEX_TAVILY_API_KEY } : {}),
    ...(process.env.WANEX_TRANSCRIPTION_MODEL ? { defaultTranscriptionModelId: process.env.WANEX_TRANSCRIPTION_MODEL } : {}),
    ...(process.env.WANEX_MEMORY_EMBEDDINGS_URL ? { memoryEmbedding: {
      url: process.env.WANEX_MEMORY_EMBEDDINGS_URL,
      model: process.env.WANEX_MEMORY_EMBEDDINGS_MODEL ?? "Qwen3-Embedding-0.6B",
      ...(process.env.WANEX_MEMORY_RERANK_URL ? { rerankUrl: process.env.WANEX_MEMORY_RERANK_URL } : {}),
    } } : {}),
    weatherProxyEnvironment: {
      HTTPS_PROXY: process.env.HTTPS_PROXY,
      https_proxy: process.env.https_proxy,
      NO_PROXY: process.env.NO_PROXY,
      no_proxy: process.env.no_proxy,
    },
    userSkillsDirectory: join(homedir(), ".agents", "skills"),
    storage,
    serviceBin: service.path,
    credentialStore,
    pluginComposition,
    workspace: {
      hostId: LOCAL_WORKSPACE_HOST_ID,
      selectDirectory: selectWorkspaceDirectory,
      fullAccessRoots: [parse(homedir()).root],
      ...(process.platform === "darwin"
        ? {
            executionEnvironment: "macos-seatbelt" as const,
            commandPrograms: [...DESKTOP_WORKSPACE_COMMAND_PROGRAMS],
          }
        : {}),
      taskProfilePolicy: createDesktopWorkspaceTaskProfilePolicy({
        filePath: join(
          app.getPath("userData"),
          "workspace-task-profile-trust-v2.json",
        ),
        confirm: async (request) => {
          const labels = requiredNativeLocalization().taskProfileTrustText();
          const message = {
            type: "warning" as const,
            title: labels.title,
            message: labels.message,
            detail: formatWorkspaceTaskProfileTrustDetail(
              request,
              labels.detail,
            ),
            buttons: [labels.trustButton, labels.cancelButton],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
          };
          const owner = window;
          const result = acceptance !== undefined ? acceptance.messageBox(message)
            : owner === undefined || owner.isDestroyed() ? await dialog.showMessageBox(message) : await dialog.showMessageBox(owner, message);
          return result.response === 0;
        },
      }),
    },
    web: {
      hostname: "127.0.0.1",
      port: 0,
      windowChrome: windowChrome.documentChrome,
    },
  });
  await prepareDesktopProofLanguage(assistant.controller, proofReceiptPath !== undefined);
  const handlePowerResume = () => {
    assistant?.wakeSchedules();
  };
  powerMonitor.on("resume", handlePowerResume);
  powerMonitor.on("unlock-screen", handlePowerResume);
  removePowerMonitor = () => {
    powerMonitor.removeListener("resume", handlePowerResume);
    powerMonitor.removeListener("unlock-screen", handlePowerResume);
  };
  const initialSnapshot = assistant.controller.snapshot();
  const preferences = initialSnapshot.settings.ok ? initialSnapshot.settings.value.state.preferences
    : initialSnapshot.status.ok ? initialSnapshot.status.value.state.preferences : undefined;
  requiredNativeLocalization().restorePreference(preferences?.language);
  updateNativeMenu();
  removeAttentionIpc = installAttentionNotifications({
    ipcMain, getWindow: () => window,
    locale: () => requiredNativeLocalization().state.locale,
    supported: () => acceptance !== undefined || Notification.isSupported(),
    create: options => acceptance !== undefined ? acceptance.createNotification() : new Notification(options),
    setBadgeCount: (count) => {
      if (acceptance !== undefined) return;
      try {
        if (process.platform === "darwin") app.dock?.setBadge(count > 0 ? String(count) : "");
        else app.setBadgeCount(count);
      } catch {
        // Badge APIs vary by desktop environment; ignore unsupported hosts.
      }
    },
    setTrayStatus: (summary) => {
      if (acceptance !== undefined) return;
      trayController?.refreshStatus(summary);
    },
  });
  removeLocalizationIpc = installDesktopLocalizationIpc({
    ipcMain,
    getWindow: () => window,
    isReadAuthorized: (event) => {
      const qaContents = quickAsk?.getWebContents() as { readonly mainFrame?: unknown } | undefined;
      return qaContents !== undefined && event.sender === qaContents && event.senderFrame === qaContents.mainFrame;
    },
    readState: () => requiredNativeLocalization().state,
    setDisplayLocale: (locale) => {
      const localization = requiredNativeLocalization();
      if (localization.state.locale === locale) return;
      localization.setDisplayLocale(locale);
      updateNativeMenu();
    },
  });
  const serverCredentialPolicy = wanexLocalCredentialPolicy({
    namespace: localSecretNamespace(storage),
    scheme: credentialStore.scheme,
  });
  const serverProfiles = createDesktopServerProfileCatalog({
    configuration: assistant.configuration,
    credentialStore,
    credentialResolver: credentialStore,
    ownsCredentialRef: serverCredentialPolicy.ownsRef,
    createCredentialRef: ({ profileId, revisionId }) =>
      serverCredentialPolicy.createRef({
        connectionId: `server-profile:${profileId}`,
        revisionId,
      }),
  });
  await serverProfiles.reconcileCredentialRetirement();
  serverConnections = createDesktopServerConnectionManager({
    profiles: serverProfiles,
    clientId: "wanex-desktop",
  });
  const resourceTransport = createDesktopServerResourceTransport({
    profiles: serverProfiles,
  });
  const attachmentTransport = createDesktopServerAttachmentTransport({
    profiles: serverProfiles,
  });
  const resourceRelay = createDesktopAssistantResourceRelay({
    transport: resourceTransport,
  });
  removeResourceProtocol = installDesktopResourceProtocol(
    protocol,
    resourceRelay,
  );
  assistantLocations = createDesktopAssistantLocationOwner({
    navigation: createDesktopNavigationStore(assistant.configuration),
    connections: serverConnections,
    attachmentTransport,
    resourceRelay,
  });
  removeAssistantIpc = installDesktopAssistantIpc({
    ipcMain,
    owner: assistantLocations,
    getWindow: () => window,
    openExternalUrl: async (url) => {
      if (acceptance !== undefined) acceptance.recordExternal();
      else await shell.openExternal(url);
    },
  });
  removeServerIpc = installDesktopServerIpc({
    ipcMain,
    profiles: serverProfiles,
    connections: serverConnections,
    getWindow: () => window,
  });
  removeMobileIpc = installDesktopMobileAccessIpc({
    ipcMain,
    mobileAccess: assistant.mobileAccess,
    getWindow: () => window,
  });
  const hostReadyAt = performance.now();
  failurePhase = "renderer_navigation";
  developmentRenderer = await desktopDevelopment?.startRenderer(assistant.url);
  rendererUrl = developmentRenderer?.url ?? assistant.url;
  windowNavigation.bindOwnedOrigin(rendererUrl);
  removeWorkbenchIpc?.();
  removeWorkbenchIpc = installWorkbenchIpc(window, new URL(rendererUrl).origin, workbenchIpcOptions());
  cardPopouts?.closeAll();
  removeCardsIpc?.();
  cardPopouts = createDesktopCardPopoutManager({
    onReturnToApp: () => {
      if (window && !window.isDestroyed()) {
        presentWindow(window, true);
      }
    },
    async createWindow(windowId, target) {
      if (rendererUrl === undefined || windowNavigation === undefined) {
        throw new Error("Desktop renderer is not ready for detached cards");
      }
      const popoutDark =
        target.theme === "dark"
          ? true
          : target.theme === "light"
            ? false
            : nativeTheme.shouldUseDarkColors;
      const popout = new BrowserWindow({
        width: 560,
        height: 640,
        minWidth: 360,
        minHeight: 360,
        show: false,
        frame: false,
        hasShadow: true,
        roundedCorners: true,
        autoHideMenuBar: true,
        title: target.title,
        backgroundColor: popoutDark ? "#151619" : "#ffffff",
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          preload: join(__dirname, "preload.cjs"),
        },
      });
      const nav = windowNavigation;
      popout.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      popout.webContents.on("will-navigate", (event, url) => {
        if (!nav.allows(url)) event.preventDefault();
      });
      popout.webContents.on("will-attach-webview", (event) => event.preventDefault());
      const popoutUrl = new URL(rendererUrl);
      popoutUrl.searchParams.set(CARD_POPOUT_QUERY_PARAM, windowId);
      return {
        webContents: popout.webContents,
        isDestroyed: () => popout.isDestroyed(),
        isMinimized: () => popout.isMinimized(),
        restore: () => popout.restore(),
        show: () => popout.show(),
        focus: () => popout.focus(),
        close: () => popout.close(),
        setAlwaysOnTop: (flag) => popout.setAlwaysOnTop(flag),
        isPointerInside: () => {
          if (popout.isDestroyed() || !popout.isVisible()) return false;
          const point = screen.getCursorScreenPoint();
          const bounds = popout.getBounds();
          return (
            point.x >= bounds.x &&
            point.x < bounds.x + bounds.width &&
            point.y >= bounds.y &&
            point.y < bounds.y + bounds.height
          );
        },
        onClosed: (listener) => {
          popout.on("closed", listener);
        },
        load: async () => {
          await popout.loadURL(popoutUrl.toString());
          if (!popout.isDestroyed()) {
            popout.show();
            popout.focus();
          }
        },
      };
    },
  });
  removeCardsIpc = installDesktopCardsIpc({
    ipcMain,
    manager: cardPopouts,
    getMainWindow: () => window,
  });
  quickAsk?.dispose();
  removeQuickAskIpc?.();
  quickAsk = createDesktopQuickAskManager({
    captureScreenRegion: async () => {
      if (acceptance !== undefined || proofReceiptPath !== undefined) {
        return { kind: "cancelled" };
      }
      return await captureScreenRegion({
        getMediaAccessStatus: (mediaType) => systemPreferences.getMediaAccessStatus(mediaType),
        captureFallback: async () => {
          const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
          const scale = display.scaleFactor || 1;
          const sources = await desktopCapturer.getSources({
            types: ["screen"],
            thumbnailSize: {
              width: Math.max(1, Math.round(display.size.width * scale)),
              height: Math.max(1, Math.round(display.size.height * scale)),
            },
          });
          const match =
            sources.find((source) => source.display_id === String(display.id)) ?? sources[0];
          if (match === undefined) return null;
          const png = match.thumbnail.toPNG();
          return png.byteLength > 0 ? new Uint8Array(png) : null;
        },
      });
    },
    onOpenInMainWindow: (sessionId) => {
      openSessionInMainWindow(sessionId);
    },
    async createWindow() {
      if (rendererUrl === undefined || windowNavigation === undefined) {
        throw new Error("Desktop renderer is not ready for Quick Ask");
      }
      const qaWindow = new BrowserWindow({
        width: QUICK_ASK_DEFAULT_WIDTH,
        height: QUICK_ASK_MIN_HEIGHT,
        resizable: false,
        movable: true,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        alwaysOnTop: true,
        ...(process.platform === "darwin" ? {} : { skipTaskbar: true }),
        show: false,
        frame: false,
        hasShadow: true,
        roundedCorners: true,
        autoHideMenuBar: true,
        title: "Wanex Quick Ask",
        backgroundColor: nativeTheme.shouldUseDarkColors ? "#151619" : "#ffffff",
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          preload: join(__dirname, "preload.cjs"),
        },
      });
      if (process.platform === "darwin") {
        // Never transform process type on macOS — omitting skipTransformProcessType
        // turns the entire Electron app into a UIElement, hiding the Dock icon and Menu Bar.
        qaWindow.setVisibleOnAllWorkspaces(true, { skipTransformProcessType: true });
      }
      const nav = windowNavigation;
      qaWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      qaWindow.webContents.on("will-navigate", (event, url) => {
        if (!nav.allows(url)) event.preventDefault();
      });
      qaWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
      qaWindow.on("close", (event) => {
        if (lifecycle.state === "open" && !qaWindow.isDestroyed()) {
          event.preventDefault();
          qaWindow.hide();
        }
      });
      let customPosition: QuickAskCustomPosition | undefined;
      let programmaticMove = false;
      const applyBounds = (bounds: { x: number; y: number; width: number; height: number }) => {
        programmaticMove = true;
        try {
          qaWindow.setBounds(bounds, false);
        } finally {
          programmaticMove = false;
        }
      };
      qaWindow.on("moved", () => {
        if (programmaticMove || qaWindow.isDestroyed()) return;
        const bounds = qaWindow.getBounds();
        const display = screen.getDisplayMatching(bounds);
        customPosition = { displayId: display.id, x: bounds.x, y: bounds.y };
      });
      const positionOnActiveDisplay = () => {
        if (qaWindow.isDestroyed()) return;
        const mainFocused =
          window !== undefined &&
          !window.isDestroyed() &&
          window.isVisible() &&
          !window.isMinimized() &&
          window.isFocused();
        const anchorBounds = mainFocused ? window!.getBounds() : undefined;
        const display =
          anchorBounds !== undefined
            ? screen.getDisplayMatching(anchorBounds)
            : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
        const bounds = qaWindow.getBounds();
        applyBounds(
          resolveQuickAskBounds({
            display: { id: display.id, ...display.workArea },
            currentHeight: bounds.height,
            ...(customPosition === undefined ? {} : { customPosition }),
            ...(anchorBounds === undefined ? {} : { anchorBounds }),
          }),
        );
      };
      const quickAskUrl = new URL(rendererUrl);
      quickAskUrl.searchParams.set(QUICK_ASK_QUERY_PARAM, "1");
      return {
        webContents: qaWindow.webContents,
        isDestroyed: () => qaWindow.isDestroyed(),
        isVisible: () => !qaWindow.isDestroyed() && qaWindow.isVisible(),
        isFocused: () => !qaWindow.isDestroyed() && qaWindow.isFocused(),
        show: () => qaWindow.show(),
        focus: () => qaWindow.focus(),
        hide: () => qaWindow.hide(),
        destroy: () => qaWindow.destroy(),
        setHeight: (height) => {
          if (qaWindow.isDestroyed()) return;
          const bounds = qaWindow.getBounds();
          const workArea = screen.getDisplayMatching(bounds).workArea;
          const nextHeight = Math.min(
            height,
            Math.max(QUICK_ASK_MIN_HEIGHT, workArea.height - QUICK_ASK_SCREEN_MARGIN * 2),
          );
          const maxY = workArea.y + workArea.height - nextHeight - QUICK_ASK_SCREEN_MARGIN;
          const nextY = Math.max(workArea.y + QUICK_ASK_SCREEN_MARGIN, Math.min(bounds.y, maxY));
          applyBounds({ x: bounds.x, y: nextY, width: bounds.width, height: nextHeight });
        },
        positionOnActiveDisplay,
        onClosed: (listener) => {
          qaWindow.on("closed", listener);
        },
        load: async () => {
          positionOnActiveDisplay();
          await qaWindow.loadURL(quickAskUrl.toString());
        },
      };
    },
  });
  removeQuickAskIpc = installDesktopQuickAskIpc({
    ipcMain,
    manager: quickAsk,
    getMainWindow: () => window,
    openScreenPermissionSettings: async () => {
      if (acceptance !== undefined) acceptance.recordExternal();
      else if (process.platform === "darwin") await shell.openExternal(MACOS_SCREEN_PERMISSION_URL);
    },
  });
  await window.loadURL(rendererUrl);
  const rendererReadyAt = performance.now();

  if (proofReceiptPath !== undefined) {
    failurePhase = "renderer_proof";
    await runPackagedAcceptance({
      activeWindow: window, processStartedAt, proofStep, proofProviderBaseUrl, proofProviderCredential,
      proofRemoteServerUrl, proofRemoteProfileId, proofRemoteProfileName, proofNormalScreenshotPath, proofNarrowScreenshotPath,
      acceptance, lifecycle, removeProofProviders, writeProofReceipt,
      setPhase: value => { failurePhase = value; }, finish: () => { exitAllowed = true; app.exit(0); },
      timings: {
      appReadyAt,
      prerequisitesStartedAt,
      artifactVerifiedAt,
      credentialResolvedAt,
      prerequisitesReadyAt,
      hostReadyAt,
      rendererReadyAt,
      ...(service.targetId === undefined ? {} : { targetId: service.targetId }),
      },
    });
    return;
  }
  presentWindow(window);
  if (developmentRenderer !== undefined) console.log(`Wanex desktop development: ${developmentRenderer.url}`);
}

function desktopProofDiagnostic(operation: string, error?: unknown): void {
  if (error === undefined) {
    console.error(`[wanex-desktop-proof] ${operation}`);
    return;
  }
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`[wanex-desktop-proof] ${operation}: ${detail}`);
}

function workbenchIpcOptions() {
  return {
    environment: { ...process.env },
    blockedOrigins: assistant ? [new URL(assistant.url).origin] : [],
    canOpenNativeDialog: acceptance === undefined,
    resolveAuthorizedDirectory: async (candidatePath: string, sessionId?: string): Promise<string | undefined> => {
      if (assistant === undefined) return undefined;
      try {
        const [target, listed] = await Promise.all([
          realpath(candidatePath),
          assistant.shell.workspaceFolders.listWorkspaceFolders(sessionId === undefined ? {} : { sessionId }),
        ]);
        for (const folder of listed.folders) {
          const granted = await realpath(folder.displayPath).catch(() => undefined);
          if (granted === target) return target;
        }
      } catch {
        return undefined;
      }
      return undefined;
    },
  };
}

function openSessionInMainWindow(sessionId?: string): void {
  if (lifecycle.state !== "open") return;
  if (window !== undefined && !window.isDestroyed()) {
    presentWindow(window, true);
    if (!window.webContents.isDestroyed()) {
      window.webContents.send(DESKTOP_QUICK_ASK_IPC.openSessionEvent, sessionId ?? null);
    }
    trayController?.refreshMenu();
    return;
  }
  if (rendererUrl === undefined) return;
  const createdWindow = createAssistantWindow(
    resolveWanexDesktopWindowChrome(process.platform),
  );
  window = createdWindow.window;
  windowNavigation = createdWindow.navigation;
  windowNavigation.bindOwnedOrigin(rendererUrl);
  removeWorkbenchIpc?.();
  removeWorkbenchIpc = installWorkbenchIpc(window, new URL(rendererUrl).origin, workbenchIpcOptions());
  const targetWindow = window;
  void targetWindow.loadURL(rendererUrl).then(() => {
    if (lifecycle.state === "open" && window === targetWindow && !targetWindow.isDestroyed()) {
      presentWindow(targetWindow, true);
      if (!targetWindow.webContents.isDestroyed()) {
        targetWindow.webContents.send(DESKTOP_QUICK_ASK_IPC.openSessionEvent, sessionId ?? null);
      }
      trayController?.refreshMenu();
    }
  }, (error: unknown) => {
    if (lifecycle.state === "open" && window === targetWindow && !targetWindow.isDestroyed()) console.error(formatWanexDesktopError(error));
  });
}

function summonAssistantWindow(toggleIfFocused: boolean, mode: DesktopSummonMode = "focus"): void {
  if (lifecycle.state !== "open") return;
  if (window !== undefined && !window.isDestroyed()) {
    if (toggleIfFocused && window.isVisible() && window.isFocused()) {
      window.hide();
      trayController?.refreshMenu();
      return;
    }
    presentWindow(window, true);
    if (!window.webContents.isDestroyed()) {
      window.webContents.send(DESKTOP_ASSISTANT_IPC.summon, mode);
    }
    trayController?.refreshMenu();
    return;
  }
  if (rendererUrl === undefined) return;
  const createdWindow = createAssistantWindow(
    resolveWanexDesktopWindowChrome(process.platform),
  );
  window = createdWindow.window;
  windowNavigation = createdWindow.navigation;
  windowNavigation.bindOwnedOrigin(rendererUrl);
  removeWorkbenchIpc?.();
  removeWorkbenchIpc = installWorkbenchIpc(window, new URL(rendererUrl).origin, workbenchIpcOptions());
  const targetWindow = window;
  void targetWindow.loadURL(rendererUrl).then(() => {
    if (lifecycle.state === "open" && window === targetWindow && !targetWindow.isDestroyed()) {
      presentWindow(targetWindow, true);
      if (!targetWindow.webContents.isDestroyed()) {
        targetWindow.webContents.send(DESKTOP_ASSISTANT_IPC.summon, mode);
      }
      trayController?.refreshMenu();
    }
  }, (error: unknown) => {
    if (lifecycle.state === "open" && window === targetWindow && !targetWindow.isDestroyed()) console.error(formatWanexDesktopError(error));
  });
}

function installAppLifecycle(): void {
  app.on("second-instance", () => {
    summonAssistantWindow(false);
  });
  app.on("activate", () => {
    summonAssistantWindow(false);
  });
  app.on("window-all-closed", () => {
    if (shouldShutdownAfterWindowAllClosed(process.platform, lifecycle.state, trayController !== undefined)) {
      void shutdown(0);
    }
  });
  app.on("child-process-gone", (_event, details) => {
    if (details.reason === "clean-exit") return;
    console.error(`[wanex-desktop] child process gone (${details.type}, ${details.reason}, exitCode=${details.exitCode})`);
  });
  app.on("before-quit", (event: ElectronEvent) => {
    if (exitAllowed || lifecycle.state === "closed") return;
    event.preventDefault();
    void shutdown(exitCode);
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      void shutdown(0);
    });
  }
}

function createAssistantWindow(chrome: WanexDesktopWindowChromePolicy): {
  readonly window: BrowserWindow;
  readonly navigation: WanexDesktopNavigationPolicy;
} {
  const navigation = createWanexDesktopNavigationPolicy();
  const resolvedBounds = persistWindowGeometry
    ? resolveDesktopWindowBounds(
        savedWindowState,
        screen.getAllDisplays().map((display) => display.workArea),
      )
    : { width: 1280, height: 800 };
  const created = new BrowserWindow({
    width: resolvedBounds.width,
    height: resolvedBounds.height,
    ...(resolvedBounds.x === undefined || resolvedBounds.y === undefined
      ? {}
      : { x: resolvedBounds.x, y: resolvedBounds.y }),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    ...(acceptancePolicy?.mode === "background" ? { focusable: false, skipTaskbar: true } : {}),
    autoHideMenuBar: true,
    title: chrome.title,
    ...(chrome.titleBarStyle === undefined
      ? {}
      : { titleBarStyle: chrome.titleBarStyle }),
    ...(chrome.trafficLightPosition === undefined
      ? {}
      : { trafficLightPosition: chrome.trafficLightPosition }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0c0d0f" : "#f1f1ee",
    webPreferences: {
      backgroundThrottling: acceptancePolicy?.mode !== "background",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: join(__dirname, "preload.cjs"),
    },
  });
  if (chrome.documentChrome === "integrated-macos") {
    created.on("page-title-updated", (event) => event.preventDefault());
  }
  if (persistWindowGeometry) {
    if (resolvedBounds.maximized) created.maximize();
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const captureBounds = (): DesktopWindowBounds => {
      const maximized = created.isMaximized();
      const raw = maximized ? created.getNormalBounds() : created.getBounds();
      return { x: raw.x, y: raw.y, width: raw.width, height: raw.height, ...(maximized ? { maximized: true } : {}) };
    };
    const scheduleSave = (): void => {
      if (created.isDestroyed() || created.isMinimized()) return;
      savedWindowState = captureBounds();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = undefined;
        if (savedWindowState !== undefined) void writeDesktopWindowState(app.getPath("userData"), savedWindowState);
      }, 300);
    };
    created.on("resize", scheduleSave);
    created.on("move", scheduleSave);
    created.on("maximize", scheduleSave);
    created.on("unmaximize", scheduleSave);
    created.on("close", () => {
      clearTimeout(saveTimer);
      saveTimer = undefined;
      if (!created.isDestroyed() && !created.isMinimized()) {
        savedWindowState = captureBounds();
        void writeDesktopWindowState(app.getPath("userData"), savedWindowState);
      }
    });
    const recentRecoveries: number[] = [];
    created.webContents.on("render-process-gone", (_event, details) => {
      console.error(`[wanex-desktop] renderer process gone (${details.reason}, exitCode=${details.exitCode})`);
      if (details.reason === "clean-exit" || created.isDestroyed() || rendererUrl === undefined) return;
      const now = Date.now();
      while (recentRecoveries.length > 0 && now - recentRecoveries[0]! > 60_000) recentRecoveries.shift();
      if (recentRecoveries.length >= 3) {
        if (acceptance === undefined) {
          const text = requiredNativeLocalization().crashText();
          void dialog
            .showMessageBox(created, {
              type: "error",
              title: text.title,
              message: text.title,
              detail: text.message,
              buttons: [text.reload, text.quit],
              defaultId: 0,
              cancelId: 1,
            })
            .then(({ response }) => {
              if (response === 0 && !created.isDestroyed() && rendererUrl !== undefined) {
                recentRecoveries.length = 0;
                void created.loadURL(rendererUrl).catch((error: unknown) => {
                  console.error(formatWanexDesktopError(error));
                });
              } else if (response === 1) {
                void shutdown(0);
              }
            })
            .catch(() => {});
        }
        return;
      }
      recentRecoveries.push(now);
      void created.loadURL(rendererUrl).catch((error: unknown) => {
        console.error(formatWanexDesktopError(error));
      });
    });
  }
  created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  created.webContents.on("will-navigate", (event, url) => {
    if (!navigation.allows(url)) event.preventDefault();
  });
  created.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  created.webContents.session.setPermissionRequestHandler(
    (contents, permission, callback, details) => {
      const mediaTypes =
        "mediaTypes" in details && Array.isArray(details.mediaTypes)
          ? details.mediaTypes
          : undefined;
      const allowed =
        (acceptancePolicy === undefined || acceptancePolicy.suite === "native") &&
        allowsDesktopPermission(navigation, {
          permission,
          ownedContents:
            contents === created.webContents || contents === quickAsk?.getWebContents(),
          mainFrame: details.isMainFrame,
          documentUrl: contents.getURL(),
          requestingUrl: details.requestingUrl,
          ...(mediaTypes === undefined ? {} : { mediaTypes }),
        });
      if (allowed && permission === "media" && process.platform === "darwin" && acceptancePolicy === undefined) {
        const status = systemPreferences.getMediaAccessStatus("microphone");
        if (status === "not-determined") {
          void systemPreferences.askForMediaAccess("microphone").then(
            (granted) => callback(granted),
            () => callback(false),
          );
          return;
        }
        callback(status === "granted");
        return;
      }
      callback(allowed);
    },
  );
  created.webContents.session.setPermissionCheckHandler((contents, permission, _origin, details) => {
    const mediaTypes =
      "mediaType" in details && typeof details.mediaType === "string"
        ? [details.mediaType]
        : undefined;
    return (
      (acceptancePolicy === undefined || acceptancePolicy.suite === "native") &&
      allowsDesktopPermission(navigation, {
        permission,
        ownedContents:
          contents === created.webContents || contents === quickAsk?.getWebContents(),
        mainFrame: details.isMainFrame,
        documentUrl: contents?.getURL() ?? "",
        requestingUrl: details.requestingUrl,
        ...(mediaTypes === undefined ? {} : { mediaTypes }),
      })
    );
  });
  created.on("show", () => {
    trayController?.refreshMenu();
  });
  created.on("hide", () => {
    trayController?.refreshMenu();
  });
  created.on("closed", () => {
    if (window === created) {
      cardPopouts?.closeAll();
      window = undefined;
      windowNavigation = undefined;
    }
    trayController?.refreshMenu();
  });
  return { window: created, navigation };
}

function presentWindow(owner: BrowserWindow, focus = false): void {
  if (acceptance !== undefined) { acceptance.present(owner, focus); return; }
  if (owner.isMinimized()) owner.restore();
  owner.show();
  if (focus) owner.focus();
}

async function openDirectoryDialog(options: Electron.OpenDialogOptions, owner: BrowserWindow | undefined) {
  if (acceptance !== undefined) return acceptance.openDialog(options);
  return owner === undefined || owner.isDestroyed() ? dialog.showOpenDialog(options) : dialog.showOpenDialog(owner, options);
}

/** Trusted native picker for folders the user adds to a conversation. */
async function selectWorkspaceDirectory(): Promise<string | undefined> {
  const owner = window;
  const options = requiredNativeLocalization().directoryDialog("folder");
  const result = await openDirectoryDialog(options, owner);
  if (result.canceled || result.filePaths.length !== 1) return undefined;
  const selected = result.filePaths[0];
  return selected === undefined || selected.length === 0 ? undefined : selected;
}

function requiredNativeLocalization(): ReturnType<typeof createDesktopNativeLocalization> {
  if (nativeLocalization === undefined) throw new Error("Desktop native localization is not ready");
  return nativeLocalization;
}

function updateNativeMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      requiredNativeLocalization().menuTemplate(process.platform, {
        onNewConversation: () => summonAssistantWindow(false, "new"),
        onQuickAsk: () => { void quickAsk?.toggle(); },
        onScreenshotAsk: () => { void quickAsk?.openWithScreenshot(); },
        onOpenSettings: () => summonAssistantWindow(false, "settings"),
        onOpenShortcuts: () => summonAssistantWindow(false, "shortcuts"),
      }),
    ),
  );
  trayController?.refreshMenu(requiredNativeLocalization().trayText());
}

async function resolveDesktopSystemService() {
  if (!app.isPackaged) {
    return await resolveLocalSystemService({
      kind: "installed",
      env: process.env,
    });
  }
  const nativeDir = join(process.resourcesPath, "native");
  const manifest = JSON.parse(
    await readFile(join(nativeDir, "runtime-artifacts.json"), "utf8"),
  ) as unknown;
  return await resolveLocalSystemService({
    kind: "artifact",
    manifest,
    artifactDir: nativeDir,
    checkExecutable: process.platform !== "win32",
  });
}

async function createDesktopCredentialStore(storage: LocalStorageConfig) {
  const artifactDir = app.isPackaged
    ? join(process.resourcesPath, "credentials")
    : process.env.WANEX_DESKTOP_CREDENTIAL_DIR;
  if (artifactDir === undefined) {
    throw new Error(
      "desktop credential artifact is required outside packaged proof mode",
    );
  }
  const manifest = JSON.parse(
    await readFile(
      join(artifactDir, WANEX_DESKTOP_CREDENTIAL_ARTIFACT_FILE),
      "utf8",
    ),
  ) as unknown;
  const artifact = await resolveWanexDesktopCredentialArtifact({
    manifest,
    artifactDir,
  });
  const binding = await loadWanexDesktopCredentialBinding({ artifact });
  return createWanexLocalKeychainSecretStoreFromBinding({
    namespace: localSecretNamespace(storage),
    binding,
  });
}

async function shutdown(code: number): Promise<void> {
  exitCode = code;
  try {
    await lifecycle.close();
  } catch (error) {
    exitCode = 1;
    console.error(formatWanexDesktopError(error));
  } finally {
    exitAllowed = true;
    app.exit(exitCode);
  }
}

async function removeProofProviders(): Promise<void> {
  const activeAssistant = assistant;
  if (activeAssistant === undefined) {
    throw new Error("desktop proof Assistant is missing during cleanup");
  }
  const configured = await activeAssistant.providers.listProviders();
  for (const provider of configured.providers) {
    await activeAssistant.providers.removeProvider({
      connectionId: provider.connectionId,
    });
  }
}

function requiredProofValue(value: string | undefined, label: string): string {
  if (value === undefined || value.trim().length === 0) {
    throw new Error(`desktop proof ${label} is required`);
  }
  return value;
}

async function writeProofReceipt(value: unknown): Promise<void> {
  if (proofReceiptPath === undefined) return;
  await writeFile(
    proofReceiptPath,
    `${JSON.stringify(value, null, 2)}\n`,
    "utf8",
  );
}
