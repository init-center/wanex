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
import { readFile, writeFile } from "node:fs/promises";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  protocol,
  shell,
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
let removeAssistantIpc: (() => void) | undefined;
let removeResourceProtocol: (() => void) | undefined;
let removeAttentionIpc: (() => void) | undefined;
let removeLocalizationIpc: (() => void) | undefined;
let nativeLocalization: ReturnType<typeof createDesktopNativeLocalization> | undefined;
let window: BrowserWindow | undefined;
let windowNavigation: WanexDesktopNavigationPolicy | undefined;
let exitAllowed = false;
let exitCode = 0;
let failurePhase = "electron_startup";
const instanceLock = acquireDesktopSingleInstanceLock(app);
const lifecycle = createWanexDesktopOwnedLifecycle(async () => {
  try {
    removeWorkbenchIpc?.();
    removeWorkbenchIpc = undefined;
    window?.destroy();
    window = undefined;
    windowNavigation = undefined;
    const ownedDevelopmentRenderer = developmentRenderer;
    developmentRenderer = undefined;
    removeAttentionIpc?.();
    removeAttentionIpc = undefined;
    removeLocalizationIpc?.();
    removeLocalizationIpc = undefined;
    removeResourceProtocol?.();
    removeResourceProtocol = undefined;
    removeAssistantIpc?.();
    removeAssistantIpc = undefined;
    const ownedServerConnections = serverConnections;
    serverConnections = undefined;
    const ownedAssistantLocations = assistantLocations;
    assistantLocations = undefined;
    removeServerIpc?.();
    removeServerIpc = undefined;
    const ownedAssistant = assistant;
    assistant = undefined;
    await closeWanexDesktopOwnedResources({
      ...(ownedDevelopmentRenderer === undefined ? {} : { renderer: () => ownedDevelopmentRenderer.close() }),
      ...(ownedServerConnections === undefined
        ? {}
        : {
            serverConnections: async () => {
              await ownedAssistantLocations?.close();
              await ownedServerConnections.close();
            },
          }),
      ...(ownedAssistant === undefined
        ? {}
        : { assistant: () => ownedAssistant.close() }),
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
    storage,
    serviceBin: service.path,
    credentialStore,
    pluginComposition,
    workspace: {
      hostId: LOCAL_WORKSPACE_HOST_ID,
      selectDirectory: () => selectWorkspaceDirectory("folder"),
      selectProjectDirectory: () => selectWorkspaceDirectory("project"),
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
  });
  removeLocalizationIpc = installDesktopLocalizationIpc({
    ipcMain,
    getWindow: () => window,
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
  const hostReadyAt = performance.now();
  failurePhase = "renderer_navigation";
  developmentRenderer = await desktopDevelopment?.startRenderer(assistant.url);
  rendererUrl = developmentRenderer?.url ?? assistant.url;
  windowNavigation.bindOwnedOrigin(rendererUrl);
  removeWorkbenchIpc?.();
  removeWorkbenchIpc = installWorkbenchIpc(window, new URL(rendererUrl).origin, { environment: { ...process.env }, blockedOrigins: [new URL(assistant.url).origin], canOpenNativeDialog: acceptance === undefined });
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

function installAppLifecycle(): void {
  app.on("second-instance", () => {
    if (window === undefined || window.isDestroyed()) return;
    presentWindow(window, true);
  });
  app.on("activate", () => {
    if (
      rendererUrl !== undefined &&
      (window === undefined || window.isDestroyed())
    ) {
      const createdWindow = createAssistantWindow(
        resolveWanexDesktopWindowChrome(process.platform),
      );
      window = createdWindow.window;
      windowNavigation = createdWindow.navigation;
      windowNavigation.bindOwnedOrigin(rendererUrl);
      removeWorkbenchIpc?.();
      removeWorkbenchIpc = installWorkbenchIpc(window, new URL(rendererUrl).origin, { environment: { ...process.env }, blockedOrigins: assistant ? [new URL(assistant.url).origin] : [], canOpenNativeDialog: acceptance === undefined });
      void window.loadURL(rendererUrl).then(() => { if (window) presentWindow(window); });
    }
  });
  app.on("window-all-closed", () => {
    if (shouldShutdownAfterWindowAllClosed(process.platform, lifecycle.state)) {
      void shutdown(0);
    }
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
  const created = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 760,
    minHeight: 560,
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
    backgroundColor: "#ffffff",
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
  created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  created.webContents.on("will-navigate", (event, url) => {
    if (!navigation.allows(url)) event.preventDefault();
  });
  created.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  created.webContents.session.setPermissionRequestHandler(
    (contents, permission, callback, details) => callback((acceptancePolicy === undefined || acceptancePolicy.suite === "native") && allowsDesktopPermission(navigation, {
      permission,
      ownedContents: contents === created.webContents,
      mainFrame: details.isMainFrame,
      documentUrl: contents.getURL(),
      requestingUrl: details.requestingUrl,
    })),
  );
  created.webContents.session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    (acceptancePolicy === undefined || acceptancePolicy.suite === "native") && allowsDesktopPermission(navigation, {
      permission,
      ownedContents: contents === created.webContents,
      mainFrame: details.isMainFrame,
      documentUrl: contents?.getURL() ?? "",
      requestingUrl: details.requestingUrl,
    }));
  created.on("closed", () => {
    if (window === created) {
      window = undefined;
      windowNavigation = undefined;
    }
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
async function selectWorkspaceDirectory(kind:"folder"|"project"): Promise<string | undefined> {
  const owner = window;
  const options = requiredNativeLocalization().directoryDialog(kind);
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
  Menu.setApplicationMenu(Menu.buildFromTemplate(requiredNativeLocalization().menuTemplate(process.platform)));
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
