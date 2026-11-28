import {
  isOwnedMainFrameWebContents,
  type IpcSenderEvent,
} from "../ipc-guard.js";
import {
  DESKTOP_REGION_CAPTURE_IPC,
  type DesktopRegionCaptureFrame,
  type DesktopRegionCaptureRect,
} from "./bridge.js";

const MIN_SELECTION_PX = 6;

export interface DesktopRegionCaptureDisplayBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
}

export interface DesktopRegionCaptureWindowHandle {
  readonly webContents: unknown;
  isDestroyed(): boolean;
  show(): void;
  focus(): void;
  destroy(): void;
  onClosed(listener: () => void): void;
  load(): Promise<void>;
}

export interface DesktopRegionCaptureIpcMain {
  handle(
    channel: string,
    listener: (event: IpcSenderEvent, ...args: unknown[]) => Promise<unknown>,
  ): void;
  removeHandler(channel: string): void;
}

export function normalizeRegionSelectionRect(
  value: unknown,
  displayWidth: number,
  displayHeight: number,
): DesktopRegionCaptureRect | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const rawX = candidate.x;
  const rawY = candidate.y;
  const rawW = candidate.width;
  const rawH = candidate.height;
  if (
    typeof rawX !== "number" ||
    typeof rawY !== "number" ||
    typeof rawW !== "number" ||
    typeof rawH !== "number" ||
    !Number.isFinite(rawX) ||
    !Number.isFinite(rawY) ||
    !Number.isFinite(rawW) ||
    !Number.isFinite(rawH)
  ) {
    return null;
  }
  const maxW = Math.max(1, Math.floor(displayWidth));
  const maxH = Math.max(1, Math.floor(displayHeight));
  const x0 = Math.max(0, Math.min(maxW, Math.round(rawX)));
  const y0 = Math.max(0, Math.min(maxH, Math.round(rawY)));
  const x1 = Math.max(0, Math.min(maxW, Math.round(rawX + rawW)));
  const y1 = Math.max(0, Math.min(maxH, Math.round(rawY + rawH)));
  const width = x1 - x0;
  const height = y1 - y0;
  if (width < MIN_SELECTION_PX || height < MIN_SELECTION_PX) {
    return null;
  }
  return { x: x0, y: y0, width, height };
}

export function scaleRegionSelectionToImageRect(
  selection: DesktopRegionCaptureRect,
  displayWidth: number,
  displayHeight: number,
  imageWidth: number,
  imageHeight: number,
): DesktopRegionCaptureRect {
  const safeDisplayW = Math.max(1, displayWidth);
  const safeDisplayH = Math.max(1, displayHeight);
  const safeImageW = Math.max(1, Math.floor(imageWidth));
  const safeImageH = Math.max(1, Math.floor(imageHeight));
  const scaleX = safeImageW / safeDisplayW;
  const scaleY = safeImageH / safeDisplayH;
  const x = Math.max(0, Math.min(safeImageW - 1, Math.round(selection.x * scaleX)));
  const y = Math.max(0, Math.min(safeImageH - 1, Math.round(selection.y * scaleY)));
  const width = Math.max(1, Math.min(safeImageW - x, Math.round(selection.width * scaleX)));
  const height = Math.max(1, Math.min(safeImageH - y, Math.round(selection.height * scaleY)));
  return { x, y, width, height };
}

export interface DesktopRegionCaptureCoordinator {
  selectRegion(request: {
    readonly display: DesktopRegionCaptureDisplayBounds;
    readonly frameBytes: Uint8Array;
    readonly imageWidth: number;
    readonly imageHeight: number;
    readonly crop: (rect: DesktopRegionCaptureRect) => Uint8Array;
  }): Promise<Uint8Array | null>;
  getWebContents(): unknown | undefined;
  dispose(): void;
}

/**
 * Owns the transient fullscreen region-selection overlay used on Windows/Linux
 * (giving interactive region-crop parity with macOS `screencapture -i -x`).
 * Injected IPC and window factories are borrowed; the overlay window is owned.
 */
export function createDesktopRegionCaptureCoordinator(options: {
  readonly ipcMain: DesktopRegionCaptureIpcMain;
  readonly createOverlayWindow: (
    bounds: DesktopRegionCaptureDisplayBounds,
  ) => Promise<DesktopRegionCaptureWindowHandle> | DesktopRegionCaptureWindowHandle;
}): DesktopRegionCaptureCoordinator {
  let disposed = false;
  let active:
    | {
        readonly frame: DesktopRegionCaptureFrame;
        readonly imageWidth: number;
        readonly imageHeight: number;
        readonly crop: (rect: DesktopRegionCaptureRect) => Uint8Array;
        window: DesktopRegionCaptureWindowHandle | undefined;
        settled: boolean;
        resolve: (result: Uint8Array | null) => void;
      }
    | undefined;

  function settleActive(result: Uint8Array | null): void {
    const current = active;
    if (current === undefined || current.settled) return;
    current.settled = true;
    active = undefined;
    const win = current.window;
    current.window = undefined;
    if (win !== undefined && !win.isDestroyed()) {
      try {
        win.destroy();
      } catch {
        // Best-effort teardown.
      }
    }
    current.resolve(result);
  }

  function isOverlaySender(event: IpcSenderEvent): boolean {
    const win = active?.window;
    if (win === undefined || win.isDestroyed()) return false;
    return isOwnedMainFrameWebContents(win.webContents, event);
  }

  options.ipcMain.handle(DESKTOP_REGION_CAPTURE_IPC.readFrame, async (event) => {
    if (!isOverlaySender(event)) {
      throw new Error("Unauthorized region capture IPC sender");
    }
    return active?.frame ?? null;
  });

  options.ipcMain.handle(DESKTOP_REGION_CAPTURE_IPC.complete, async (event, rawSelection) => {
    if (!isOverlaySender(event)) {
      throw new Error("Unauthorized region capture IPC sender");
    }
    const current = active;
    if (current === undefined || current.settled) return;
    const normalized = normalizeRegionSelectionRect(
      rawSelection,
      current.frame.width,
      current.frame.height,
    );
    if (normalized === null) {
      settleActive(null);
      return;
    }
    const imageRect = scaleRegionSelectionToImageRect(
      normalized,
      current.frame.width,
      current.frame.height,
      current.imageWidth,
      current.imageHeight,
    );
    try {
      const cropped = current.crop(imageRect);
      settleActive(cropped.byteLength > 0 ? cropped : null);
    } catch {
      settleActive(null);
    }
  });

  return {
    async selectRegion(request) {
      if (disposed || request.frameBytes.byteLength === 0) return null;
      if (active !== undefined) {
        settleActive(null);
      }
      return await new Promise<Uint8Array | null>((resolve) => {
        const entry = {
          frame: {
            bytes: request.frameBytes,
            width: Math.max(1, Math.round(request.display.width)),
            height: Math.max(1, Math.round(request.display.height)),
            scaleFactor: request.display.scaleFactor > 0 ? request.display.scaleFactor : 1,
          },
          imageWidth: request.imageWidth,
          imageHeight: request.imageHeight,
          crop: request.crop,
          window: undefined as DesktopRegionCaptureWindowHandle | undefined,
          settled: false,
          resolve,
        };
        active = entry;
        void Promise.resolve(options.createOverlayWindow(request.display))
          .then(async (win) => {
            if (disposed || entry.settled || active !== entry) {
              if (!win.isDestroyed()) win.destroy();
              return;
            }
            entry.window = win;
            win.onClosed(() => {
              if (active === entry) settleActive(null);
            });
            await win.load();
            if (disposed || entry.settled || active !== entry || win.isDestroyed()) {
              if (!win.isDestroyed()) win.destroy();
              return;
            }
            win.show();
            win.focus();
          })
          .catch(() => {
            if (active === entry) settleActive(null);
          });
      });
    },

    getWebContents() {
      const win = active?.window;
      return win !== undefined && !win.isDestroyed() ? win.webContents : undefined;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      settleActive(null);
      options.ipcMain.removeHandler(DESKTOP_REGION_CAPTURE_IPC.readFrame);
      options.ipcMain.removeHandler(DESKTOP_REGION_CAPTURE_IPC.complete);
    },
  };
}
