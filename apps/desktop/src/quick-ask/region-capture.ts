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

export interface DesktopRegionCaptureDisplayInput {
  readonly display: DesktopRegionCaptureDisplayBounds;
  readonly frameBytes: Uint8Array;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly crop: (rect: DesktopRegionCaptureRect) => Uint8Array;
  readonly primary?: boolean;
}

export type DesktopRegionCaptureRequest =
  | DesktopRegionCaptureDisplayInput
  | { readonly displays: readonly DesktopRegionCaptureDisplayInput[] };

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
  selectRegion(request: DesktopRegionCaptureRequest): Promise<Uint8Array | null>;
  getWebContents(): unknown | undefined;
  ownsWebContents(candidate: unknown): boolean;
  dispose(): void;
}

interface OverlayEntry {
  readonly frame: DesktopRegionCaptureFrame;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly crop: (rect: DesktopRegionCaptureRect) => Uint8Array;
  readonly primary: boolean;
  window: DesktopRegionCaptureWindowHandle | undefined;
}

/**
 * Owns transient per-display fullscreen region-selection overlays used on Windows/Linux
 * (giving multi-monitor interactive region-crop parity with macOS `screencapture -i -x`).
 * Injected IPC and window factories are borrowed; every overlay window is owned.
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
        readonly overlays: OverlayEntry[];
        readonly byWebContents: Map<unknown, OverlayEntry>;
        settled: boolean;
        resolve: (result: Uint8Array | null) => void;
      }
    | undefined;

  function settleActive(result: Uint8Array | null): void {
    const current = active;
    if (current === undefined || current.settled) return;
    current.settled = true;
    active = undefined;
    current.byWebContents.clear();
    for (const overlay of current.overlays) {
      const win = overlay.window;
      overlay.window = undefined;
      if (win !== undefined && !win.isDestroyed()) {
        try {
          win.destroy();
        } catch {
          // Best-effort teardown.
        }
      }
    }
    current.resolve(result);
  }

  function findOverlayForSender(event: IpcSenderEvent): OverlayEntry | undefined {
    const current = active;
    if (current === undefined || current.settled) return undefined;
    const matched = current.byWebContents.get(event.sender);
    if (matched === undefined || matched.window === undefined || matched.window.isDestroyed()) {
      return undefined;
    }
    return isOwnedMainFrameWebContents(matched.window.webContents, event) ? matched : undefined;
  }

  options.ipcMain.handle(DESKTOP_REGION_CAPTURE_IPC.readFrame, async (event) => {
    const matched = findOverlayForSender(event);
    if (matched === undefined) {
      throw new Error("Unauthorized region capture IPC sender");
    }
    return matched.frame;
  });

  options.ipcMain.handle(DESKTOP_REGION_CAPTURE_IPC.complete, async (event, rawSelection) => {
    const matched = findOverlayForSender(event);
    if (matched === undefined) {
      throw new Error("Unauthorized region capture IPC sender");
    }
    const current = active;
    if (current === undefined || current.settled) return;
    const normalized = normalizeRegionSelectionRect(
      rawSelection,
      matched.frame.width,
      matched.frame.height,
    );
    if (normalized === null) {
      settleActive(null);
      return;
    }
    const imageRect = scaleRegionSelectionToImageRect(
      normalized,
      matched.frame.width,
      matched.frame.height,
      matched.imageWidth,
      matched.imageHeight,
    );
    try {
      const cropped = matched.crop(imageRect);
      settleActive(cropped.byteLength > 0 ? cropped : null);
    } catch {
      settleActive(null);
    }
  });

  return {
    async selectRegion(request) {
      const inputs = ("displays" in request ? request.displays : [request]).filter(
        (item) => item.frameBytes.byteLength > 0,
      );
      if (disposed || inputs.length === 0) return null;
      if (active !== undefined) {
        settleActive(null);
      }
      return await new Promise<Uint8Array | null>((resolve) => {
        const overlays: OverlayEntry[] = inputs.map((item, index) => ({
          frame: {
            bytes: item.frameBytes,
            width: Math.max(1, Math.round(item.display.width)),
            height: Math.max(1, Math.round(item.display.height)),
            scaleFactor: item.display.scaleFactor > 0 ? item.display.scaleFactor : 1,
          },
          imageWidth: item.imageWidth,
          imageHeight: item.imageHeight,
          crop: item.crop,
          primary: item.primary === true || (index === 0 && !inputs.some((entry) => entry.primary)),
          window: undefined,
        }));
        const session = {
          overlays,
          byWebContents: new Map<unknown, OverlayEntry>(),
          settled: false,
          resolve,
        };
        active = session;

        void Promise.all(
          inputs.map(async (item, index) => {
            const overlay = overlays[index]!;
            const win = await options.createOverlayWindow(item.display);
            if (disposed || session.settled || active !== session) {
              if (!win.isDestroyed()) win.destroy();
              return;
            }
            overlay.window = win;
            session.byWebContents.set(win.webContents, overlay);
            win.onClosed(() => {
              if (active === session) settleActive(null);
            });
            await win.load();
            if (disposed || session.settled || active !== session || win.isDestroyed()) {
              if (!win.isDestroyed()) win.destroy();
              return;
            }
          }),
        )
          .then(() => {
            if (disposed || session.settled || active !== session) return;
            let focusTarget: DesktopRegionCaptureWindowHandle | undefined;
            for (const overlay of session.overlays) {
              if (overlay.window === undefined || overlay.window.isDestroyed()) continue;
              overlay.window.show();
              if (overlay.primary) focusTarget = overlay.window;
            }
            (focusTarget ?? session.overlays.find((o) => o.window && !o.window.isDestroyed())?.window)?.focus();
          })
          .catch(() => {
            if (active === session) settleActive(null);
          });
      });
    },

    getWebContents() {
      const primary = active?.overlays.find((o) => o.primary && o.window && !o.window.isDestroyed())?.window
        ?? active?.overlays.find((o) => o.window && !o.window.isDestroyed())?.window;
      return primary !== undefined && !primary.isDestroyed() ? primary.webContents : undefined;
    },

    ownsWebContents(candidate) {
      if (candidate === undefined || active === undefined || active.settled) return false;
      const overlay = active.byWebContents.get(candidate);
      return overlay?.window !== undefined && !overlay.window.isDestroyed();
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
