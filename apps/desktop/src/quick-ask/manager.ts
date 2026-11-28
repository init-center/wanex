import {
  isOwnedMainFrame,
  isOwnedMainFrameWebContents,
  type IpcSenderEvent,
} from "../ipc-guard.js";
import {
  DESKTOP_QUICK_ASK_IPC,
  clampQuickAskHeight,
  type DesktopQuickAskPendingPayload,
  type DesktopScreenCaptureResult,
} from "./bridge.js";

export interface DesktopQuickAskWebContentsLike {
  send(channel: string, payload: unknown): void;
  isDestroyed(): boolean;
}

export interface DesktopQuickAskWindowHandle {
  readonly webContents: DesktopQuickAskWebContentsLike;
  isDestroyed(): boolean;
  isVisible(): boolean;
  isFocused(): boolean;
  show(): void;
  focus(): void;
  hide(): void;
  destroy(): void;
  setHeight(height: number): void;
  positionOnActiveDisplay(): void;
  onClosed(listener: () => void): void;
  load(): Promise<void>;
}

export interface DesktopQuickAskIpcMain {
  handle(
    channel: string,
    listener: (event: IpcSenderEvent, ...args: unknown[]) => Promise<unknown>,
  ): void;
  removeHandler(channel: string): void;
}

export interface DesktopQuickAskManager {
  toggle(): Promise<void>;
  show(): Promise<void>;
  hide(): void;
  captureRegion(): Promise<DesktopScreenCaptureResult>;
  openWithScreenshot(): Promise<DesktopScreenCaptureResult>;
  consumePendingCapture(sender: unknown): DesktopQuickAskPendingPayload | null;
  resize(height: number, sender: unknown): boolean;
  openInMainWindow(sessionId: string | undefined, sender: unknown): boolean;
  getWebContents(): unknown | undefined;
  dispose(): void;
}

export function createDesktopQuickAskManager(options: {
  readonly createWindow: () =>
    | Promise<DesktopQuickAskWindowHandle>
    | DesktopQuickAskWindowHandle;
  readonly captureScreenRegion: () => Promise<DesktopScreenCaptureResult>;
  readonly onOpenInMainWindow: (sessionId?: string) => void;
  readonly hideDelayMs?: number;
}): DesktopQuickAskManager {
  const hideDelayMs = options.hideDelayMs ?? 120;
  let win: DesktopQuickAskWindowHandle | undefined;
  let loaded = false;
  let creating: Promise<DesktopQuickAskWindowHandle> | undefined;
  let activeCapture: Promise<DesktopScreenCaptureResult> | undefined;
  let pendingCapture: DesktopQuickAskPendingPayload | null = null;
  let disposed = false;

  async function ensureWindow(): Promise<DesktopQuickAskWindowHandle> {
    if (disposed) {
      throw new Error("Quick Ask manager has been disposed");
    }
    if (win !== undefined && !win.isDestroyed()) {
      return win;
    }
    if (creating !== undefined) {
      return await creating;
    }
    const promise = (async () => {
      const created = await options.createWindow();
      if (disposed) {
        if (!created.isDestroyed()) created.destroy();
        throw new Error("Quick Ask manager has been disposed");
      }
      win = created;
      loaded = false;
      created.onClosed(() => {
        if (win === created) {
          win = undefined;
          loaded = false;
        }
      });
      await created.load();
      if (disposed || created.isDestroyed()) {
        if (!created.isDestroyed()) created.destroy();
        throw new Error("Quick Ask window closed during startup");
      }
      loaded = true;
      return created;
    })();
    creating = promise;
    try {
      return await promise;
    } finally {
      if (creating === promise) creating = undefined;
    }
  }

  function isQuickAskSender(sender: unknown): boolean {
    return win !== undefined && !win.isDestroyed() && win.webContents === sender;
  }

  async function runCapture(): Promise<DesktopScreenCaptureResult> {
    if (activeCapture !== undefined) {
      return await activeCapture;
    }
    const promise = options.captureScreenRegion();
    activeCapture = promise;
    try {
      return await promise;
    } finally {
      if (activeCapture === promise) activeCapture = undefined;
    }
  }

  async function showWindow(): Promise<void> {
    if (disposed) return;
    const target = await ensureWindow();
    if (disposed || target.isDestroyed()) return;
    target.positionOnActiveDisplay();
    target.show();
    target.focus();
  }

  return {
    async toggle() {
      if (disposed) return;
      if (win !== undefined && !win.isDestroyed() && win.isVisible() && win.isFocused()) {
        win.hide();
        return;
      }
      await showWindow();
    },

    async show() {
      await showWindow();
    },

    hide() {
      if (win !== undefined && !win.isDestroyed() && win.isVisible()) {
        win.hide();
      }
    },

    async captureRegion() {
      if (disposed) {
        return { kind: "cancelled" };
      }
      const wasVisible = win !== undefined && !win.isDestroyed() && win.isVisible();
      if (wasVisible) {
        win!.hide();
        if (hideDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, hideDelayMs));
        }
      }
      const result = await runCapture();
      if (wasVisible && !disposed && win !== undefined && !win.isDestroyed()) {
        win.show();
        win.focus();
      }
      return result;
    },

    async openWithScreenshot() {
      if (disposed) {
        return { kind: "cancelled" };
      }
      const wasVisible = win !== undefined && !win.isDestroyed() && win.isVisible();
      if (wasVisible) {
        win!.hide();
        if (hideDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, hideDelayMs));
        }
      }
      const result = await runCapture();
      if (disposed) {
        return result;
      }
      if (result.kind === "cancelled") {
        if (wasVisible && win !== undefined && !win.isDestroyed()) {
          win.show();
          win.focus();
        }
        return result;
      }
      const alreadyLoaded = loaded && win !== undefined && !win.isDestroyed();
      pendingCapture = alreadyLoaded ? null : result;
      await showWindow();
      if (alreadyLoaded && win !== undefined && !win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(DESKTOP_QUICK_ASK_IPC.pendingCaptureEvent, result);
      }
      return result;
    },

    consumePendingCapture(sender) {
      if (!isQuickAskSender(sender)) return null;
      const payload = pendingCapture;
      pendingCapture = null;
      return payload;
    },

    resize(height, sender) {
      if (!isQuickAskSender(sender) || win === undefined || win.isDestroyed()) return false;
      win.setHeight(clampQuickAskHeight(height));
      return true;
    },

    openInMainWindow(sessionId, sender) {
      if (!isQuickAskSender(sender)) return false;
      const normalized =
        typeof sessionId === "string" && sessionId.trim().length > 0
          ? sessionId.trim()
          : undefined;
      if (win !== undefined && !win.isDestroyed() && win.isVisible()) {
        win.hide();
      }
      options.onOpenInMainWindow(normalized);
      return true;
    },

    getWebContents() {
      return win !== undefined && !win.isDestroyed() ? win.webContents : undefined;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      pendingCapture = null;
      const owned = win;
      win = undefined;
      loaded = false;
      if (owned !== undefined && !owned.isDestroyed()) {
        try {
          owned.destroy();
        } catch {
          // Best-effort cleanup on shutdown.
        }
      }
    },
  };
}

export function installDesktopQuickAskIpc(options: {
  readonly ipcMain: DesktopQuickAskIpcMain;
  readonly manager: DesktopQuickAskManager;
  readonly getMainWindow: () => { readonly webContents: unknown; isDestroyed(): boolean } | undefined;
  readonly openScreenPermissionSettings: () => Promise<void>;
}): () => void {
  function isQuickAskSender(event: IpcSenderEvent): boolean {
    return isOwnedMainFrameWebContents(options.manager.getWebContents(), event);
  }

  function assertAuthorized(event: IpcSenderEvent): void {
    if (!isOwnedMainFrame(options.getMainWindow(), event) && !isQuickAskSender(event)) {
      throw new Error("Unauthorized Quick Ask IPC sender");
    }
  }

  function assertQuickAskOnly(event: IpcSenderEvent): void {
    if (!isQuickAskSender(event)) {
      throw new Error("Unauthorized Quick Ask window IPC sender");
    }
  }

  options.ipcMain.handle(DESKTOP_QUICK_ASK_IPC.captureRegion, async (event) => {
    assertAuthorized(event);
    return await options.manager.captureRegion();
  });

  options.ipcMain.handle(DESKTOP_QUICK_ASK_IPC.openScreenPermissionSettings, async (event) => {
    assertAuthorized(event);
    await options.openScreenPermissionSettings();
  });

  options.ipcMain.handle(DESKTOP_QUICK_ASK_IPC.toggle, async (event) => {
    assertAuthorized(event);
    await options.manager.toggle();
  });

  options.ipcMain.handle(DESKTOP_QUICK_ASK_IPC.hide, async (event) => {
    assertQuickAskOnly(event);
    options.manager.hide();
  });

  options.ipcMain.handle(DESKTOP_QUICK_ASK_IPC.resize, async (event, height) => {
    assertQuickAskOnly(event);
    if (typeof height !== "number") return false;
    return options.manager.resize(height, event.sender);
  });

  options.ipcMain.handle(DESKTOP_QUICK_ASK_IPC.openInMainWindow, async (event, sessionId) => {
    assertQuickAskOnly(event);
    const value = typeof sessionId === "string" ? sessionId : undefined;
    return options.manager.openInMainWindow(value, event.sender);
  });

  options.ipcMain.handle(DESKTOP_QUICK_ASK_IPC.consumePendingCapture, async (event) => {
    assertQuickAskOnly(event);
    return options.manager.consumePendingCapture(event.sender);
  });

  const invokeChannels = [
    DESKTOP_QUICK_ASK_IPC.captureRegion,
    DESKTOP_QUICK_ASK_IPC.openScreenPermissionSettings,
    DESKTOP_QUICK_ASK_IPC.toggle,
    DESKTOP_QUICK_ASK_IPC.hide,
    DESKTOP_QUICK_ASK_IPC.resize,
    DESKTOP_QUICK_ASK_IPC.openInMainWindow,
    DESKTOP_QUICK_ASK_IPC.consumePendingCapture,
  ] as const;

  return () => {
    for (const channel of invokeChannels) {
      options.ipcMain.removeHandler(channel);
    }
  };
}
