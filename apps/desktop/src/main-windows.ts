import { join } from "node:path";
import { BrowserWindow, dialog, nativeTheme, screen } from "electron";
import type { DesktopAcceptanceRuntime } from "./acceptance/main-bridge.js";
import { CARD_POPOUT_QUERY_PARAM } from "./cards/bridge.js";
import type { DesktopCardPopoutManager } from "./cards/manager.js";
import {
  QUICK_ASK_DEFAULT_WIDTH,
  QUICK_ASK_MIN_HEIGHT,
  QUICK_ASK_QUERY_PARAM,
  QUICK_ASK_SCREEN_MARGIN,
  REGION_CAPTURE_QUERY_PARAM,
  resolveQuickAskBounds,
  type QuickAskCustomPosition,
} from "./quick-ask/bridge.js";
import type { DesktopQuickAskManager } from "./quick-ask/manager.js";
import type {
  DesktopRegionCaptureDisplayBounds,
  DesktopRegionCaptureWindowHandle,
} from "./quick-ask/region-capture.js";
import type { WanexDesktopNavigationPolicy } from "./window-policy.js";

export function presentDesktopWindow(
  owner: BrowserWindow,
  acceptance: DesktopAcceptanceRuntime | undefined,
  focus = false,
): void {
  if (acceptance !== undefined) {
    acceptance.present(owner, focus);
    return;
  }
  if (owner.isMinimized()) owner.restore();
  owner.show();
  if (focus) owner.focus();
}

export async function openDesktopDirectoryDialog(
  options: Electron.OpenDialogOptions,
  owner: BrowserWindow | undefined,
  acceptance: DesktopAcceptanceRuntime | undefined,
) {
  if (acceptance !== undefined) return acceptance.openDialog(options);
  return owner === undefined || owner.isDestroyed()
    ? dialog.showOpenDialog(options)
    : dialog.showOpenDialog(owner, options);
}

export function createCardPopoutWindowFactory(options: {
  readonly preloadDir: string;
  readonly getRendererUrl: () => string | undefined;
  readonly getWindowNavigation: () => WanexDesktopNavigationPolicy | undefined;
}): Parameters<typeof import("./cards/manager.js").createDesktopCardPopoutManager>[0]["createWindow"] {
  return async (windowId, target) => {
    const rendererUrl = options.getRendererUrl();
    if (rendererUrl === undefined) {
      throw new Error("Desktop renderer is not ready for detached cards");
    }
    const ownedOrigin = new URL(rendererUrl).origin;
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
        preload: join(options.preloadDir, "preload.cjs"),
      },
    });
    popout.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    popout.webContents.on("will-navigate", (event, url) => {
      const allowed =
        options.getWindowNavigation()?.allows(url) ??
        (() => {
          try {
            return new URL(url).origin === ownedOrigin;
          } catch {
            return false;
          }
        })();
      if (!allowed) event.preventDefault();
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
  };
}

export function createQuickAskWindowFactory(options: {
  readonly preloadDir: string;
  readonly getRendererUrl: () => string | undefined;
  readonly getWindowNavigation: () => WanexDesktopNavigationPolicy | undefined;
  readonly getMainWindow: () => BrowserWindow | undefined;
  readonly isLifecycleOpen: () => boolean;
}): Parameters<typeof import("./quick-ask/manager.js").createDesktopQuickAskManager>[0]["createWindow"] {
  return async () => {
    const rendererUrl = options.getRendererUrl();
    const nav = options.getWindowNavigation();
    if (rendererUrl === undefined || nav === undefined) {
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
        preload: join(options.preloadDir, "preload.cjs"),
      },
    });
    if (process.platform === "darwin") {
      // Never transform process type on macOS — omitting skipTransformProcessType
      // turns the entire Electron app into a UIElement, hiding the Dock icon and Menu Bar.
      qaWindow.setVisibleOnAllWorkspaces(true, { skipTransformProcessType: true });
    } else {
      try {
        qaWindow.setVisibleOnAllWorkspaces(true);
      } catch {
        // Virtual-desktop pinning is unsupported on some window managers.
      }
    }
    qaWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    qaWindow.webContents.on("will-navigate", (event, url) => {
      if (!nav.allows(url)) event.preventDefault();
    });
    qaWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
    qaWindow.on("close", (event) => {
      if (options.isLifecycleOpen() && !qaWindow.isDestroyed()) {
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
      const mainWindow = options.getMainWindow();
      const mainFocused =
        mainWindow !== undefined &&
        !mainWindow.isDestroyed() &&
        mainWindow.isVisible() &&
        !mainWindow.isMinimized() &&
        mainWindow.isFocused();
      const anchorBounds = mainFocused ? mainWindow.getBounds() : undefined;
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
  };
}

export function createRegionCaptureOverlayWindowFactory(options: {
  readonly preloadDir: string;
  readonly getRendererUrl: () => string | undefined;
  readonly getWindowNavigation: () => WanexDesktopNavigationPolicy | undefined;
}): (bounds: DesktopRegionCaptureDisplayBounds) => Promise<DesktopRegionCaptureWindowHandle> {
  return async (bounds) => {
    const rendererUrl = options.getRendererUrl();
    const nav = options.getWindowNavigation();
    if (rendererUrl === undefined || nav === undefined) {
      throw new Error("Desktop renderer is not ready for region capture");
    }
    const overlay = new BrowserWindow({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(1, Math.round(bounds.width)),
      height: Math.max(1, Math.round(bounds.height)),
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      autoHideMenuBar: true,
      backgroundColor: "#0c0d0f",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: join(options.preloadDir, "preload.cjs"),
      },
    });
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    overlay.webContents.on("will-navigate", (event, url) => {
      if (!nav.allows(url)) event.preventDefault();
    });
    overlay.webContents.on("will-attach-webview", (event) => event.preventDefault());
    const overlayUrl = new URL(rendererUrl);
    overlayUrl.searchParams.set(REGION_CAPTURE_QUERY_PARAM, "1");
    return {
      webContents: overlay.webContents,
      isDestroyed: () => overlay.isDestroyed(),
      show: () => overlay.show(),
      focus: () => overlay.focus(),
      destroy: () => overlay.destroy(),
      onClosed: (listener) => {
        overlay.on("closed", listener);
      },
      load: async () => {
        await overlay.loadURL(overlayUrl.toString());
      },
    };
  };
}

export type { DesktopCardPopoutManager, DesktopQuickAskManager };
