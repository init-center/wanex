import { installWorkbenchIpc } from "./workbench/ipc.js";
import { isOwnedMainFrameWebContents, type IpcSenderEvent } from "./ipc-guard.js";
import { formatWanexDesktopError } from "./errors.js";
import {
  DesktopAcceptanceRuntime,
  WANEX_DESKTOP_PLUGIN_PROOF_EXPECTED,
  createDesktopExtensionProofComposition,
  createDesktopExtensionProofSelectionQueue,
  createWanexDesktopProofFailureReceipt,
  desktopProofClientLanguages,
  prepareDesktopProofLanguage,
  readDesktopProofEnvironment,
  resolveDesktopAcceptancePolicy,
  runPackagedAcceptance,
} from "./acceptance/main-bridge.js";
import { installAttentionNotifications } from "./notifications/ipc.js";
import { NOTIFICATION_IPC } from "./notifications/bridge.js";
import { createDesktopNavigationStore } from "./assistant/navigation-store.js";
import { performance } from "node:perf_hooks";
import { join } from "node:path";
import { homedir } from "node:os";
import { realpath } from "node:fs/promises";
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
import { wanexLocalCredentialPolicy } from "@wanex/local-credential-store";
import {
  closeWanexDesktopOwnedResources,
  createWanexDesktopOwnedLifecycle,
  shouldShutdownAfterWindowAllClosed,
} from "./lifecycle.js";
import {
  allowsDesktopPermission,
  createWanexDesktopNavigationPolicy,
  resolveWanexDesktopWindowChrome,
  resolveWindowsTitleBarOverlay,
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
  createLunarTrayIconRepresentations,
  createTaskbarBadgeOverlayPng,
  installDesktopTrayAndShortcut,
  type DesktopTrayController,
} from "./tray.js";
import { DESKTOP_ASSISTANT_IPC, type DesktopSummonMode } from "./assistant/bridge.js";
import {
  createDesktopExtensionComposition,
  selectLocalExtensionDirectory,
} from "./extensions.js";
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
import {
  createDesktopWorkspaceTaskProfilePolicy,
  formatWorkspaceTaskProfileTrustDetail,
} from "./workspace-task-profile-trust.js";
import { resolveDesktopWorkspaceCommandPrograms } from "./workspace-command-profile.js";
import { desktopDevelopment } from "./development.js";
import {
  createDesktopCardPopoutManager,
  installDesktopCardsIpc,
  type DesktopCardPopoutManager,
} from "./cards/manager.js";
import { DESKTOP_QUICK_ASK_IPC } from "./quick-ask/bridge.js";
import {
  MACOS_SCREEN_PERMISSION_URL,
  captureScreenRegion,
} from "./quick-ask/capture.js";
import {
  createDesktopQuickAskManager,
  installDesktopQuickAskIpc,
  type DesktopQuickAskManager,
} from "./quick-ask/manager.js";
import {
  createDesktopRegionCaptureCoordinator,
  type DesktopRegionCaptureCoordinator,
} from "./quick-ask/region-capture.js";
import {
  createDesktopCredentialStore,
  readProofAssistantDiagnostics,
  removeProofProviders,
  requiredProofValue,
  resolveDesktopFullAccessRoots,
  resolveDesktopSystemService,
  writeProofReceipt,
} from "./main-bootstrap.js";
import {
  createCardPopoutWindowFactory,
  createQuickAskWindowFactory,
  createRegionCaptureOverlayWindowFactory,
  openDesktopDirectoryDialog,
  presentDesktopWindow,
} from "./main-windows.js";

const processStartedAt = performance.now();
const proofEnv = readDesktopProofEnvironment(process.env);
const proofReceiptPath = proofEnv.receiptPath;
const proofNormalScreenshotPath = proofEnv.normalScreenshotPath;
const proofNarrowScreenshotPath = proofEnv.narrowScreenshotPath;
const proofUserDataPath = proofEnv.userDataPath;
const proofProfileId = proofEnv.profileId;
const proofProviderBaseUrl = proofEnv.providerBaseUrl;
const proofProviderCredential = proofEnv.providerCredential;
const proofRemoteServerUrl = proofEnv.remoteServerUrl;
const proofRemoteProfileId = proofEnv.remoteProfileId;
const proofRemoteProfileName = proofEnv.remoteProfileName;
const proofStep = proofEnv.step;
const proofExtensionSelections = proofEnv.extensionSelections;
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
let resolvedServiceBin: string | undefined;
let unreadBadgeCount = 0;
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
let regionCapture: DesktopRegionCaptureCoordinator | undefined;
let removeThemeListener: (() => void) | undefined;
let removePowerMonitor: (() => void) | undefined;
let trayController: DesktopTrayController | undefined;
let nativeLocalization: ReturnType<typeof createDesktopNativeLocalization> | undefined;
let window: BrowserWindow | undefined;
let sessionNavigation: WanexDesktopNavigationPolicy = createWanexDesktopNavigationPolicy();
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
    const ownedRegionCapture = regionCapture;
    const detach = [
      removeWorkbenchIpc,
      () => { ownedRegionCapture?.dispose(); },
      () => { ownedCardPopouts?.closeAll(); },
      () => { ownedQuickAsk?.dispose(); },
      () => { ownedTray?.dispose(); },
      () => { if (ownedWindow && !ownedWindow.isDestroyed()) ownedWindow.destroy(); },
      removeThemeListener, removeQuickAskIpc, removeCardsIpc, removeAttentionIpc, removeLocalizationIpc, removePowerMonitor, removeResourceProtocol,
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
    regionCapture = undefined;
    removeThemeListener = undefined;
    removeQuickAskIpc = undefined;
    removeWorkbenchIpc = undefined;
    window = undefined;
    rendererUrl = undefined;
    sessionNavigation = createWanexDesktopNavigationPolicy();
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
    resolvedServiceBin = undefined;
    unreadBadgeCount = 0;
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
    const assistantDiagnostics = await readProofAssistantDiagnostics({
      ...(proofStep === undefined ? {} : { proofStep }),
      ...(assistant === undefined ? {} : { assistant }),
    });
    await writeProofReceipt(
      proofReceiptPath,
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

async function failProofBeforeStartup(error: Error): Promise<void> {
  console.error(formatWanexDesktopError(error));
  try {
    await writeProofReceipt(
      proofReceiptPath,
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
  const createPlatformTrayIcon = () => {
    const reps = createLunarTrayIconRepresentations(
      process.platform,
      nativeTheme.shouldUseDarkColors,
    );
    const icon = nativeImage.createEmpty();
    icon.addRepresentation({
      scaleFactor: 1,
      width: reps.size1x,
      height: reps.size1x,
      buffer: reps.x1,
    });
    icon.addRepresentation({
      scaleFactor: 2,
      width: reps.size1x * 2,
      height: reps.size1x * 2,
      buffer: reps.x2,
    });
    if (process.platform === "darwin") icon.setTemplateImage(true);
    return icon;
  };
  if (persistWindowGeometry) {
    savedWindowState = await readDesktopWindowState(app.getPath("userData"));
    trayController = installDesktopTrayAndShortcut({
      labels: requiredNativeLocalization().trayText(),
      isWindowVisible: () => window !== undefined && !window.isDestroyed() && window.isVisible(),
      createTray: () => new Tray(createPlatformTrayIcon()),
      buildMenu: (template) => Menu.buildFromTemplate(template),
      registerShortcut: (accelerator, listener) => globalShortcut.register(accelerator, listener),
      unregisterShortcut: (accelerator) => globalShortcut.unregister(accelerator),
      onSummon: (toggleIfFocused) => summonAssistantWindow(toggleIfFocused, "focus"),
      onQuickAsk: () => {
        void quickAsk?.toggle().catch((error: unknown) => {
          console.error(formatWanexDesktopError(error));
        });
      },
      onScreenshotAsk: () => {
        void quickAsk?.openWithScreenshot().catch((error: unknown) => {
          console.error(formatWanexDesktopError(error));
        });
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
  const windowChrome = resolveWanexDesktopWindowChrome(
    process.platform,
    nativeTheme.shouldUseDarkColors,
  );
  const createdWindow = createAssistantWindow(windowChrome);
  window = createdWindow.window;
  if (process.platform !== "darwin") {
    const handleNativeThemeUpdated = () => {
      trayController?.refreshIcon(createPlatformTrayIcon());
      if (process.platform === "win32" && window !== undefined && !window.isDestroyed()) {
        try {
          window.setTitleBarOverlay(
            resolveWindowsTitleBarOverlay(nativeTheme.shouldUseDarkColors),
          );
        } catch {
          // Ignore unsupported title bar overlay updates.
        }
      }
    };
    nativeTheme.on("updated", handleNativeThemeUpdated);
    removeThemeListener = () => {
      nativeTheme.removeListener("updated", handleNativeThemeUpdated);
    };
  }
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
    resolveDesktopSystemService({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      platform: process.platform,
      env: process.env,
    }).then((resolved) => {
      artifactVerifiedAt = performance.now();
      return resolved;
    }),
    createDesktopCredentialStore({
      storage,
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      ...(process.env.WANEX_DESKTOP_CREDENTIAL_DIR === undefined
        ? {}
        : { credentialDir: process.env.WANEX_DESKTOP_CREDENTIAL_DIR }),
    }).then((resolved) => {
      credentialResolvedAt = performance.now();
      return resolved;
    }),
  ]);
  const prerequisitesReadyAt = performance.now();
  resolvedServiceBin = service.path;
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
      fullAccessRoots: resolveDesktopFullAccessRoots(),
      executionEnvironment: "platform-sandbox" as const,
      commandPrograms: [...resolveDesktopWorkspaceCommandPrograms(process.platform)],
      taskProfilePolicy: createDesktopWorkspaceTaskProfilePolicy({
        getConfiguration: () => {
          if (assistant === undefined) {
            throw new Error("Assistant configuration is not ready");
          }
          return assistant.configuration;
        },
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
    onActivate: (target) => {
      presentAndDeliverToMainWindow(NOTIFICATION_IPC.activate, target);
    },
    setBadgeCount: (count) => {
      unreadBadgeCount = count;
      if (acceptance !== undefined) return;
      applyDesktopBadgeCount(count);
    },
    setTrayStatus: (summary) => {
      if (acceptance !== undefined) return;
      trayController?.refreshStatus(summary);
    },
  });
  removeLocalizationIpc = installDesktopLocalizationIpc({
    ipcMain,
    getWindow: () => window,
    isReadAuthorized: isOwnedSecondaryMainFrame,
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
    isOpenExternalAuthorized: isOwnedSecondaryMainFrame,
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
  sessionNavigation.bindOwnedOrigin(rendererUrl);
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
    createWindow: createCardPopoutWindowFactory({
      preloadDir: __dirname,
      getRendererUrl: () => rendererUrl,
      getWindowNavigation: () => sessionNavigation,
    }),
  });
  removeCardsIpc = installDesktopCardsIpc({
    ipcMain,
    manager: cardPopouts,
    getMainWindow: () => window,
  });
  regionCapture?.dispose();
  regionCapture = createDesktopRegionCaptureCoordinator({
    ipcMain,
    createOverlayWindow: createRegionCaptureOverlayWindowFactory({
      preloadDir: __dirname,
      getRendererUrl: () => rendererUrl,
      getWindowNavigation: () => sessionNavigation,
    }),
  });
  quickAsk?.dispose();
  removeQuickAskIpc?.();
  quickAsk = createDesktopQuickAskManager({
    captureScreenRegion: async () => {
      if (acceptance !== undefined || proofReceiptPath !== undefined) {
        return { kind: "cancelled" };
      }
      const captureAllDisplays = async () => {
        const displays = screen.getAllDisplays();
        const activeDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
        if (displays.length === 0) return [];
        const maxWidth = Math.max(
          1,
          ...displays.map((d) => Math.round(d.size.width * (d.scaleFactor || 1))),
        );
        const maxHeight = Math.max(
          1,
          ...displays.map((d) => Math.round(d.size.height * (d.scaleFactor || 1))),
        );
        const sources = await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: maxWidth, height: maxHeight },
        });
        const matched: Array<{
          readonly display: Electron.Display;
          readonly thumbnail: Electron.NativeImage;
          readonly primary: boolean;
        }> = [];
        for (const display of displays) {
          const source =
            sources.find((item) => item.display_id === String(display.id)) ??
            (displays.length === 1 ? sources[0] : undefined);
          if (source === undefined) continue;
          const png = source.thumbnail.toPNG();
          if (png.byteLength === 0) continue;
          matched.push({
            display,
            thumbnail: source.thumbnail,
            primary: display.id === activeDisplay.id,
          });
        }
        if (matched.length === 0 && sources[0] !== undefined) {
          const png = sources[0].thumbnail.toPNG();
          if (png.byteLength > 0) {
            matched.push({ display: activeDisplay, thumbnail: sources[0].thumbnail, primary: true });
          }
        }
        return matched;
      };
      return await captureScreenRegion({
        getMediaAccessStatus: (mediaType) => systemPreferences.getMediaAccessStatus(mediaType),
        captureRegionOverlay: async () => {
          const capturedDisplays = await captureAllDisplays();
          if (capturedDisplays.length === 0 || regionCapture === undefined) {
            return { kind: "unavailable" };
          }
          const selected = await regionCapture.selectRegion({
            displays: capturedDisplays.map(({ display, thumbnail, primary }) => {
              const png = thumbnail.toPNG();
              const imageSize = thumbnail.getSize();
              return {
                display: {
                  x: display.bounds.x,
                  y: display.bounds.y,
                  width: display.bounds.width,
                  height: display.bounds.height,
                  scaleFactor: display.scaleFactor || 1,
                },
                frameBytes: new Uint8Array(png),
                imageWidth: imageSize.width,
                imageHeight: imageSize.height,
                crop: (rect) => new Uint8Array(thumbnail.crop(rect).toPNG()),
                primary,
              };
            }),
          });
          return selected === null ? { kind: "cancelled" } : { kind: "captured", bytes: selected };
        },
        captureFallback: async () => {
          const capturedDisplays = await captureAllDisplays();
          const primary =
            capturedDisplays.find((item) => item.primary) ?? capturedDisplays[0];
          if (primary === undefined) return null;
          const png = primary.thumbnail.toPNG();
          return png.byteLength > 0 ? new Uint8Array(png) : null;
        },
      });
    },
    onOpenInMainWindow: (sessionId) => {
      openSessionInMainWindow(sessionId);
    },
    createWindow: createQuickAskWindowFactory({
      preloadDir: __dirname,
      getRendererUrl: () => rendererUrl,
      getWindowNavigation: () => sessionNavigation,
      getMainWindow: () => window,
      isLifecycleOpen: () => lifecycle.state === "open",
    }),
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
      acceptance, lifecycle,
      removeProofProviders: () => removeProofProviders(assistant),
      writeProofReceipt: (value) => writeProofReceipt(proofReceiptPath, value),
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

function workbenchIpcOptions() {
  return {
    environment: { ...process.env },
    ...(resolvedServiceBin === undefined ? {} : { serviceBin: resolvedServiceBin }),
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

function presentAndDeliverToMainWindow(
  channel: string,
  payload: unknown,
  toggleIfFocused = false,
): void {
  if (lifecycle.state !== "open") return;
  if (window !== undefined && !window.isDestroyed()) {
    if (toggleIfFocused && window.isVisible() && window.isFocused()) {
      window.hide();
      trayController?.refreshMenu();
      return;
    }
    presentWindow(window, true);
    if (!window.webContents.isDestroyed()) {
      window.webContents.send(channel, payload);
    }
    trayController?.refreshMenu();
    return;
  }
  if (rendererUrl === undefined) return;
  const createdWindow = createAssistantWindow(
    resolveWanexDesktopWindowChrome(process.platform, nativeTheme.shouldUseDarkColors),
  );
  window = createdWindow.window;
  if (acceptance === undefined && unreadBadgeCount > 0 && process.platform === "win32") {
    applyDesktopBadgeCount(unreadBadgeCount);
  }
  removeWorkbenchIpc?.();
  removeWorkbenchIpc = installWorkbenchIpc(window, new URL(rendererUrl).origin, workbenchIpcOptions());
  const targetWindow = window;
  void targetWindow.loadURL(rendererUrl).then(
    () => {
      if (lifecycle.state === "open" && window === targetWindow && !targetWindow.isDestroyed()) {
        presentWindow(targetWindow, true);
        if (!targetWindow.webContents.isDestroyed()) {
          targetWindow.webContents.send(channel, payload);
        }
        trayController?.refreshMenu();
      }
    },
    (error: unknown) => {
      if (lifecycle.state === "open" && window === targetWindow && !targetWindow.isDestroyed()) {
        console.error(formatWanexDesktopError(error));
      }
    },
  );
}

function openSessionInMainWindow(sessionId?: string): void {
  presentAndDeliverToMainWindow(DESKTOP_QUICK_ASK_IPC.openSessionEvent, sessionId ?? null);
}

function summonAssistantWindow(toggleIfFocused: boolean, mode: DesktopSummonMode = "focus"): void {
  presentAndDeliverToMainWindow(DESKTOP_ASSISTANT_IPC.summon, mode, toggleIfFocused);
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

function isOwnedDesktopWebContents(candidate: unknown): boolean {
  if (candidate === undefined) return false;
  if (window !== undefined && !window.isDestroyed() && candidate === window.webContents) {
    return true;
  }
  if (candidate === quickAsk?.getWebContents()) return true;
  if (regionCapture?.ownsWebContents(candidate) === true) return true;
  return cardPopouts?.ownsWebContents(candidate) === true;
}

function isOwnedSecondaryMainFrame(event: IpcSenderEvent): boolean {
  return (
    isOwnedMainFrameWebContents(quickAsk?.getWebContents(), event) ||
    (regionCapture?.ownsWebContents(event.sender) === true &&
      isOwnedMainFrameWebContents(event.sender, event)) ||
    (cardPopouts?.ownsWebContents(event.sender) === true &&
      isOwnedMainFrameWebContents(event.sender, event))
  );
}

function createAssistantWindow(chrome: WanexDesktopWindowChromePolicy): {
  readonly window: BrowserWindow;
} {
  const navigation = sessionNavigation;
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
    ...(chrome.titleBarStyle === undefined ? {} : { titleBarStyle: chrome.titleBarStyle }),
    ...(chrome.trafficLightPosition === undefined
      ? {}
      : { trafficLightPosition: chrome.trafficLightPosition }),
    ...(chrome.titleBarOverlay === undefined ? {} : { titleBarOverlay: chrome.titleBarOverlay }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0c0d0f" : "#f1f1ee",
    webPreferences: {
      backgroundThrottling: acceptancePolicy?.mode !== "background",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: join(__dirname, "preload.cjs"),
    },
  });
  if (chrome.documentChrome === "integrated-macos" || chrome.documentChrome === "integrated-windows") {
    created.on("page-title-updated", (event) => event.preventDefault());
  }
  if (persistWindowGeometry) {
    if (resolvedBounds.maximized) created.maximize();
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const captureBounds = (): DesktopWindowBounds => {
      const maximized = created.isMaximized();
      const raw = maximized ? created.getNormalBounds() : created.getBounds();
      return {
        x: raw.x,
        y: raw.y,
        width: raw.width,
        height: raw.height,
        ...(maximized ? { maximized: true } : {}),
      };
    };
    const scheduleSave = (): void => {
      if (created.isDestroyed() || created.isMinimized()) return;
      savedWindowState = captureBounds();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = undefined;
        if (savedWindowState !== undefined) {
          void writeDesktopWindowState(app.getPath("userData"), savedWindowState);
        }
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
      console.error(
        `[wanex-desktop] renderer process gone (${details.reason}, exitCode=${details.exitCode})`,
      );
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
  created.webContents.on("will-attach-webview", (event) => event.preventDefault());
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
          ownedContents: contents === created.webContents || isOwnedDesktopWebContents(contents),
          mainFrame: details.isMainFrame,
          documentUrl: contents.getURL(),
          requestingUrl: details.requestingUrl,
          ...(mediaTypes === undefined ? {} : { mediaTypes }),
        });
      if (allowed && permission === "media" && acceptancePolicy === undefined) {
        if (process.platform === "darwin") {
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
        if (process.platform === "win32") {
          try {
            const status = systemPreferences.getMediaAccessStatus("microphone");
            if (status === "denied" || status === "restricted") {
              callback(false);
              return;
            }
          } catch {
            // Fall through when the OS API is unavailable.
          }
        }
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
        ownedContents: contents === created.webContents || isOwnedDesktopWebContents(contents),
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
    }
    trayController?.refreshMenu();
  });
  return { window: created };
}

function presentWindow(owner: BrowserWindow, focus = false): void {
  presentDesktopWindow(owner, acceptance, focus);
}

async function openDirectoryDialog(options: Electron.OpenDialogOptions, owner: BrowserWindow | undefined) {
  return await openDesktopDirectoryDialog(options, owner, acceptance);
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

function applyDesktopBadgeCount(count: number): void {
  try {
    if (process.platform === "darwin") {
      app.dock?.setBadge(count > 0 ? String(count) : "");
    } else if (process.platform === "win32") {
      if (window !== undefined && !window.isDestroyed()) {
        window.setOverlayIcon(
          count > 0 ? nativeImage.createFromBuffer(createTaskbarBadgeOverlayPng(count, 16)) : null,
          count > 0 ? requiredNativeLocalization().badgeUnread(count) : "",
        );
      }
    } else {
      app.setBadgeCount(count);
    }
  } catch {
    // Badge APIs vary by desktop environment; ignore unsupported hosts.
  }
}

function updateNativeMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      requiredNativeLocalization().menuTemplate(process.platform, {
        onNewConversation: () => summonAssistantWindow(false, "new"),
        onQuickAsk: () => {
          void quickAsk?.toggle().catch((error: unknown) => {
            console.error(formatWanexDesktopError(error));
          });
        },
        onScreenshotAsk: () => {
          void quickAsk?.openWithScreenshot().catch((error: unknown) => {
            console.error(formatWanexDesktopError(error));
          });
        },
        onOpenSettings: () => summonAssistantWindow(false, "settings"),
        onOpenShortcuts: () => summonAssistantWindow(false, "shortcuts"),
      }),
    ),
  );
  trayController?.refreshMenu(requiredNativeLocalization().trayText());
  if (acceptance === undefined && unreadBadgeCount > 0 && process.platform === "win32") {
    applyDesktopBadgeCount(unreadBadgeCount);
  }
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
