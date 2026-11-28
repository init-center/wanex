import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  DESKTOP_QUICK_ASK_IPC,
  DESKTOP_REGION_CAPTURE_IPC,
  QUICK_ASK_DEFAULT_WIDTH,
  QUICK_ASK_MAX_HEIGHT,
  QUICK_ASK_MIN_HEIGHT,
  clampQuickAskHeight,
  resolveQuickAskBounds,
} from "../src/quick-ask/bridge.js";
import {
  MACOS_SCREEN_CAPTURE_BIN,
  captureScreenRegion,
  formatScreenshotFilename,
} from "../src/quick-ask/capture.js";
import {
  createDesktopRegionCaptureCoordinator,
  normalizeRegionSelectionRect,
  scaleRegionSelectionToImageRect,
  type DesktopRegionCaptureWindowHandle,
} from "../src/quick-ask/region-capture.js";
import {
  createDesktopQuickAskManager,
  installDesktopQuickAskIpc,
  type DesktopQuickAskWindowHandle,
} from "../src/quick-ask/manager.js";

const PNG_MAGIC = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

function createFakeQuickAskWindow() {
  let visible = false;
  let focused = false;
  let destroyed = false;
  let closedListener: (() => void) | undefined;
  const sent: Array<{ channel: string; payload: unknown }> = [];
  const heights: number[] = [];
  let positionedCount = 0;

  const webContents = {
    send: vi.fn((channel: string, payload: unknown) => {
      sent.push({ channel, payload });
    }),
    isDestroyed: () => destroyed,
  };

  const handle: DesktopQuickAskWindowHandle = {
    webContents,
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    isFocused: () => focused,
    show: vi.fn(() => {
      visible = true;
    }),
    focus: vi.fn(() => {
      focused = true;
    }),
    hide: vi.fn(() => {
      visible = false;
      focused = false;
    }),
    destroy: vi.fn(() => {
      destroyed = true;
      visible = false;
      focused = false;
      closedListener?.();
    }),
    setHeight: vi.fn((height: number) => {
      heights.push(height);
    }),
    positionOnActiveDisplay: vi.fn(() => {
      positionedCount += 1;
    }),
    onClosed: (listener) => {
      closedListener = listener;
    },
    load: vi.fn(async () => {}),
  };

  return {
    handle,
    sent,
    heights,
    get positionedCount() {
      return positionedCount;
    },
    setFocus(next: boolean) {
      focused = next;
    },
  };
}

describe("Phase 2068: native region screenshot capture", () => {
  it("formats deterministic screenshot filenames", () => {
    const fixed = new Date(2026, 10, 25, 9, 5, 7);
    expect(formatScreenshotFilename(fixed)).toBe("screenshot-20261125-090507.png");
  });

  it("returns permission_denied on macOS when screen recording is restricted without spawning screencapture", async () => {
    const execFile = vi.fn();
    const mkdtemp = vi.fn();
    const result = await captureScreenRegion({
      platform: "darwin",
      getMediaAccessStatus: () => "restricted",
      execFile,
      mkdtemp,
    });
    expect(result.kind).toBe("permission_denied");
    expect(execFile).not.toHaveBeenCalled();
    expect(mkdtemp).not.toHaveBeenCalled();
  });

  it("attempts screencapture when macOS reports denied (first-run unprompted) and returns permission_denied if screencapture fails", async () => {
    const rm = vi.fn(async () => {});
    const enoent = Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    const execFile = vi.fn(async () => {
      throw Object.assign(new Error("exit 1"), { stderr: "could not create image from display" });
    });
    const result = await captureScreenRegion({
      platform: "darwin",
      getMediaAccessStatus: () => "denied",
      mkdtemp: async () => "/tmp/wanex-capture-denied",
      execFile,
      readFile: async () => {
        throw enoent;
      },
      rm,
    });
    expect(execFile).toHaveBeenCalledTimes(1);
    expect(result.kind).toBe("permission_denied");
    expect(rm).toHaveBeenCalledExactlyOnceWith("/tmp/wanex-capture-denied", {
      recursive: true,
      force: true,
    });
  });

  it("returns cancelled and cleans up the temp directory when the user presses Esc", async () => {
    const rm = vi.fn(async () => {});
    const enoent = Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    const result = await captureScreenRegion({
      platform: "darwin",
      getMediaAccessStatus: () => "granted",
      mkdtemp: async () => "/tmp/wanex-capture-cancel",
      execFile: async () => ({ stdout: "", stderr: "" }),
      readFile: async () => {
        throw enoent;
      },
      rm,
    });
    expect(result).toEqual({ kind: "cancelled" });
    expect(rm).toHaveBeenCalledExactlyOnceWith("/tmp/wanex-capture-cancel", {
      recursive: true,
      force: true,
    });
  });

  it("invokes macOS interactive silent screencapture, returns PNG bytes, and deletes the temp dir", async () => {
    const execFile = vi.fn(async () => ({ stdout: "", stderr: "" }));
    const rm = vi.fn(async () => {});
    const fixed = new Date(2026, 10, 25, 14, 30, 0);

    const result = await captureScreenRegion({
      platform: "darwin",
      getMediaAccessStatus: () => "granted",
      mkdtemp: async () => "/tmp/wanex-capture-ok",
      execFile,
      readFile: async () => Buffer.from(PNG_MAGIC),
      rm,
      now: () => fixed,
    });

    expect(execFile).toHaveBeenCalledExactlyOnceWith(MACOS_SCREEN_CAPTURE_BIN, [
      "-i",
      "-x",
      join("/tmp/wanex-capture-ok", "capture.png"),
    ]);
    expect(result.kind).toBe("captured");
    if (result.kind === "captured") {
      expect(result.mediaType).toBe("image/png");
      expect(result.filename).toBe("screenshot-20261125-143000.png");
      expect(result.bytes).toEqual(PNG_MAGIC);
    }
    expect(rm).toHaveBeenCalledExactlyOnceWith("/tmp/wanex-capture-ok", {
      recursive: true,
      force: true,
    });
  });

  it("rejects oversized screenshots and still removes the temp directory", async () => {
    const rm = vi.fn(async () => {});
    const result = await captureScreenRegion({
      platform: "darwin",
      getMediaAccessStatus: () => "granted",
      mkdtemp: async () => "/tmp/wanex-capture-big",
      execFile: async () => ({ stdout: "", stderr: "" }),
      readFile: async () => Buffer.alloc(64),
      rm,
      maxBytes: 32,
    });
    expect(result.kind).toBe("failed");
    expect(rm).toHaveBeenCalledExactlyOnceWith("/tmp/wanex-capture-big", {
      recursive: true,
      force: true,
    });
  });

  it("uses the cross-platform fallback cleanly on non-macOS hosts", async () => {
    const result = await captureScreenRegion({
      platform: "linux",
      captureFallback: async () => PNG_MAGIC,
      now: () => new Date(2026, 10, 25, 12, 0, 0),
    });
    expect(result.kind).toBe("captured");
    if (result.kind === "captured") {
      expect(result.bytes).toEqual(PNG_MAGIC);
      expect(result.filename).toBe("screenshot-20261125-120000.png");
    }
  });

  it("prefers interactive region overlay over full-screen fallback on Windows/Linux and enforces IPC sender ownership", async () => {
    expect(normalizeRegionSelectionRect({ x: -10, y: 20, width: 200, height: 150 }, 1920, 1080)).toEqual({
      x: 0,
      y: 20,
      width: 190,
      height: 150,
    });
    expect(normalizeRegionSelectionRect({ x: 10, y: 10, width: 3, height: 4 }, 1920, 1080)).toBeNull();
    expect(
      scaleRegionSelectionToImageRect({ x: 100, y: 50, width: 200, height: 100 }, 1000, 500, 2000, 1000),
    ).toEqual({ x: 200, y: 100, width: 400, height: 200 });

    const handlers = new Map<string, (event: { sender: unknown }, ...args: unknown[]) => Promise<unknown>>();
    let destroyed = false;
    let closedListener: (() => void) | undefined;
    const overlayWindow: DesktopRegionCaptureWindowHandle = {
      webContents: { id: "overlay" },
      isDestroyed: () => destroyed,
      show: vi.fn(),
      focus: vi.fn(),
      destroy: vi.fn(() => {
        destroyed = true;
        closedListener?.();
      }),
      onClosed: (listener) => {
        closedListener = listener;
      },
      load: vi.fn(async () => {}),
    };

    const coordinator = createDesktopRegionCaptureCoordinator({
      ipcMain: {
        handle: (channel, listener) => {
          handlers.set(channel, listener);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
      },
      createOverlayWindow: () => overlayWindow,
    });

    const crop = vi.fn(() => PNG_MAGIC);
    const capturePromise = captureScreenRegion({
      platform: "win32",
      captureRegionOverlay: () =>
        coordinator.selectRegion({
          display: { x: 0, y: 0, width: 1000, height: 500, scaleFactor: 2 },
          frameBytes: PNG_MAGIC,
          imageWidth: 2000,
          imageHeight: 1000,
          crop,
        }),
      captureFallback: vi.fn(),
      now: () => new Date(2026, 10, 25, 13, 0, 0),
    });

    await vi.waitFor(() => expect(overlayWindow.show).toHaveBeenCalledTimes(1));

    await expect(
      handlers.get(DESKTOP_REGION_CAPTURE_IPC.readFrame)!({ sender: { id: "rogue" } }),
    ).rejects.toThrow("Unauthorized region capture IPC sender");

    await expect(
      handlers.get(DESKTOP_REGION_CAPTURE_IPC.readFrame)!({ sender: overlayWindow.webContents }),
    ).resolves.toMatchObject({ width: 1000, height: 500, scaleFactor: 2 });

    await handlers.get(DESKTOP_REGION_CAPTURE_IPC.complete)!(
      { sender: overlayWindow.webContents },
      { x: 50, y: 25, width: 100, height: 50 },
    );

    const captured = await capturePromise;
    expect(crop).toHaveBeenCalledExactlyOnceWith({ x: 100, y: 50, width: 200, height: 100 });
    expect(captured).toMatchObject({
      kind: "captured",
      filename: "screenshot-20261125-130000.png",
      bytes: PNG_MAGIC,
    });
    expect(overlayWindow.destroy).toHaveBeenCalledTimes(1);

    coordinator.dispose();
    expect(handlers.size).toBe(0);
  });

  it("supports multi-monitor region capture, re-queries macOS screen permission after error, and never falls back after user cancel", async () => {
    // 1. macOS re-queries permission status AFTER screencapture fails
    let macStatus: "not-determined" | "denied" = "not-determined";
    const macResult = await captureScreenRegion({
      platform: "darwin",
      getMediaAccessStatus: () => macStatus,
      mkdtemp: async () => "/tmp/wanex-capture-requery",
      execFile: async () => {
        macStatus = "denied";
        throw new Error("exit 1");
      },
      readFile: async () => {
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      },
      rm: async () => {},
    });
    expect(macResult.kind).toBe("permission_denied");

    // 2. Cancelled interactive overlay MUST NOT fall back to full-screen capture; unavailable DOES fall back
    const fallback = vi.fn(async () => PNG_MAGIC);
    const cancelled = await captureScreenRegion({
      platform: "win32",
      captureRegionOverlay: async () => ({ kind: "cancelled" }),
      captureFallback: fallback,
    });
    expect(cancelled).toEqual({ kind: "cancelled" });
    expect(fallback).not.toHaveBeenCalled();

    const fellBack = await captureScreenRegion({
      platform: "linux",
      captureRegionOverlay: async () => ({ kind: "unavailable" }),
      captureFallback: fallback,
    });
    expect(fellBack.kind).toBe("captured");
    expect(fallback).toHaveBeenCalledTimes(1);

    // 3. Multi-monitor coordinator opens one overlay per display and atomically destroys all on selection
    const handlers = new Map<string, (event: { sender: unknown }, ...args: unknown[]) => Promise<unknown>>();
    const createdWindows: DesktopRegionCaptureWindowHandle[] = [];
    const coordinator = createDesktopRegionCaptureCoordinator({
      ipcMain: {
        handle: (channel, listener) => {
          handlers.set(channel, listener);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
      },
      createOverlayWindow: (display) => {
        let destroyed = false;
        let onClose: (() => void) | undefined;
        const win: DesktopRegionCaptureWindowHandle = {
          webContents: { id: `overlay-${display.x}` },
          isDestroyed: () => destroyed,
          show: vi.fn(),
          focus: vi.fn(),
          destroy: vi.fn(() => {
            destroyed = true;
            onClose?.();
          }),
          onClosed: (listener) => {
            onClose = listener;
          },
          load: vi.fn(async () => {}),
        };
        createdWindows.push(win);
        return win;
      },
    });
    const cropPrimary = vi.fn(() => PNG_MAGIC);
    const cropSecondary = vi.fn(() => PNG_MAGIC);
    const selectionPromise = coordinator.selectRegion({
      displays: [
        {
          display: { x: 0, y: 0, width: 1920, height: 1080, scaleFactor: 1 },
          frameBytes: PNG_MAGIC,
          imageWidth: 1920,
          imageHeight: 1080,
          crop: cropPrimary,
        },
        {
          display: { x: 1920, y: 0, width: 1280, height: 720, scaleFactor: 2 },
          frameBytes: PNG_MAGIC,
          imageWidth: 2560,
          imageHeight: 1440,
          crop: cropSecondary,
        },
      ],
    });
    await vi.waitFor(() => expect(createdWindows).toHaveLength(2));
    expect(coordinator.ownsWebContents(createdWindows[0]!.webContents)).toBe(true);
    expect(coordinator.ownsWebContents(createdWindows[1]!.webContents)).toBe(true);
    await handlers.get(DESKTOP_REGION_CAPTURE_IPC.complete)!(
      { sender: createdWindows[1]!.webContents },
      { x: 10, y: 20, width: 100, height: 50 },
    );
    expect(await selectionPromise).toEqual(PNG_MAGIC);
    expect(cropPrimary).not.toHaveBeenCalled();
    expect(cropSecondary).toHaveBeenCalledExactlyOnceWith({ x: 20, y: 40, width: 200, height: 100 });
    expect(createdWindows[0]!.destroy).toHaveBeenCalledTimes(1);
    expect(createdWindows[1]!.destroy).toHaveBeenCalledTimes(1);
    coordinator.dispose();
  });
});

describe("Phase 2068: Spotlight Quick Ask window manager and IPC authorization", () => {
  it("lazily creates one reusable window, toggles show/hide, and clamps resize bounds", async () => {
    const fake = createFakeQuickAskWindow();
    const createWindow = vi.fn(() => fake.handle);
    const onOpenInMainWindow = vi.fn();
    const manager = createDesktopQuickAskManager({
      createWindow,
      captureScreenRegion: async () => ({ kind: "cancelled" }),
      onOpenInMainWindow,
      hideDelayMs: 0,
    });

    await manager.toggle();
    expect(createWindow).toHaveBeenCalledTimes(1);
    expect(fake.handle.isVisible()).toBe(true);
    expect(fake.handle.isFocused()).toBe(true);
    expect(fake.positionedCount).toBe(1);

    // Second toggle while visible & focused hides without destroying.
    await manager.toggle();
    expect(fake.handle.isVisible()).toBe(false);
    expect(fake.handle.isDestroyed()).toBe(false);

    // Third toggle reuses the same window.
    await manager.toggle();
    expect(createWindow).toHaveBeenCalledTimes(1);
    expect(fake.handle.isVisible()).toBe(true);

    // Resize clamps bounds and rejects non-Quick-Ask senders.
    expect(manager.resize(9999, fake.handle.webContents)).toBe(true);
    expect(manager.resize(10, fake.handle.webContents)).toBe(true);
    expect(manager.resize(300, {})).toBe(false);
    expect(fake.heights).toEqual([QUICK_ASK_MAX_HEIGHT, QUICK_ASK_MIN_HEIGHT]);
    expect(clampQuickAskHeight(Number.NaN)).toBe(QUICK_ASK_MIN_HEIGHT);

    // Open in main window hides Quick Ask and hands off exact sessionId.
    expect(manager.openInMainWindow("quick-session-42", fake.handle.webContents)).toBe(true);
    expect(fake.handle.isVisible()).toBe(false);
    expect(onOpenInMainWindow).toHaveBeenCalledExactlyOnceWith("quick-session-42");

    manager.dispose();
    manager.dispose();
    expect(fake.handle.destroy).toHaveBeenCalledTimes(1);
  });

  it("hides Quick Ask before screenshot capture, queues pending capture, and delivers live events", async () => {
    const fake = createFakeQuickAskWindow();
    const order: string[] = [];
    const originalHide = fake.handle.hide;
    fake.handle.hide = vi.fn(() => {
      order.push("hide");
      originalHide();
    });

    const capturePayload = {
      kind: "captured" as const,
      bytes: PNG_MAGIC,
      mediaType: "image/png" as const,
      filename: "screenshot-20261125-120000.png",
    };

    const manager = createDesktopQuickAskManager({
      createWindow: () => fake.handle,
      captureScreenRegion: async () => {
        order.push("capture");
        return capturePayload;
      },
      onOpenInMainWindow: vi.fn(),
      hideDelayMs: 0,
    });

    // First capture before window exists queues pending capture for consumePendingCapture().
    const first = await manager.openWithScreenshot();
    expect(first).toEqual(capturePayload);
    expect(fake.handle.isVisible()).toBe(true);
    expect(manager.consumePendingCapture({})).toBeNull();
    expect(manager.consumePendingCapture(fake.handle.webContents)).toEqual(capturePayload);
    expect(manager.consumePendingCapture(fake.handle.webContents)).toBeNull();

    // Second capture while window is visible hides BEFORE capturing and sends live event.
    order.length = 0;
    await manager.openWithScreenshot();
    expect(order).toEqual(["hide", "capture"]);
    expect(fake.sent).toEqual([
      {
        channel: DESKTOP_QUICK_ASK_IPC.pendingCaptureEvent,
        payload: capturePayload,
      },
    ]);

    // Cancelling screenshot capture while Quick Ask was visible restores Quick Ask cleanly.
    const fakeCancel = createFakeQuickAskWindow();
    const cancelManager = createDesktopQuickAskManager({
      createWindow: () => fakeCancel.handle,
      captureScreenRegion: async () => ({ kind: "cancelled" }),
      onOpenInMainWindow: vi.fn(),
      hideDelayMs: 0,
    });
    await cancelManager.toggle();
    expect(fakeCancel.handle.isVisible()).toBe(true);
    expect(await cancelManager.openWithScreenshot()).toEqual({ kind: "cancelled" });
    expect(fakeCancel.handle.isVisible()).toBe(true);
    cancelManager.dispose();

    manager.dispose();
  });

  it("enforces strict webContents sender authorization on every Quick Ask IPC channel", async () => {
    const fake = createFakeQuickAskWindow();
    const mainWindow = { webContents: { id: "main" }, isDestroyed: () => false };
    const rogueSender = { id: "rogue" };
    const handlers = new Map<string, (event: { sender: unknown }, ...args: unknown[]) => Promise<unknown>>();
    const openPermissionSettings = vi.fn(async () => {});
    const onOpenInMainWindow = vi.fn();

    const manager = createDesktopQuickAskManager({
      createWindow: () => fake.handle,
      captureScreenRegion: async () => ({ kind: "cancelled" }),
      onOpenInMainWindow,
      hideDelayMs: 0,
    });

    const removeIpc = installDesktopQuickAskIpc({
      ipcMain: {
        handle: (channel, listener) => {
          handlers.set(channel, listener);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
      },
      manager,
      getMainWindow: () => mainWindow,
      openScreenPermissionSettings: openPermissionSettings,
    });

    // Main window can toggle Quick Ask, capture region, and open screen settings.
    await expect(
      handlers.get(DESKTOP_QUICK_ASK_IPC.toggle)!({ sender: mainWindow.webContents }),
    ).resolves.toBeUndefined();
    await expect(
      handlers.get(DESKTOP_QUICK_ASK_IPC.captureRegion)!({ sender: mainWindow.webContents }),
    ).resolves.toEqual({ kind: "cancelled" });
    await expect(
      handlers.get(DESKTOP_QUICK_ASK_IPC.openScreenPermissionSettings)!({
        sender: mainWindow.webContents,
      }),
    ).resolves.toBeUndefined();
    expect(openPermissionSettings).toHaveBeenCalledTimes(1);

    // Main window is REJECTED on Quick-Ask-only channels.
    await expect(
      handlers.get(DESKTOP_QUICK_ASK_IPC.hide)!({ sender: mainWindow.webContents }),
    ).rejects.toThrow("Unauthorized Quick Ask window IPC sender");
    await expect(
      handlers.get(DESKTOP_QUICK_ASK_IPC.openInMainWindow)!({ sender: mainWindow.webContents }, "s1"),
    ).rejects.toThrow("Unauthorized Quick Ask window IPC sender");

    // Rogue sender is REJECTED on every channel.
    for (const handler of handlers.values()) {
      await expect(handler({ sender: rogueSender })).rejects.toThrow("Unauthorized");
    }

    // Quick Ask window is authorized for its own channels.
    await expect(
      handlers.get(DESKTOP_QUICK_ASK_IPC.resize)!({ sender: fake.handle.webContents }, 240),
    ).resolves.toBe(true);
    await expect(
      handlers.get(DESKTOP_QUICK_ASK_IPC.openInMainWindow)!(
        { sender: fake.handle.webContents },
        "session-99",
      ),
    ).resolves.toBe(true);
    expect(onOpenInMainWindow).toHaveBeenCalledExactlyOnceWith("session-99");

    removeIpc();
    expect(handlers.size).toBe(0);
    manager.dispose();
  });

  it("positions Quick Ask at Spotlight 24% upper-center by default, preserves user drag on same display, and re-centers on display switch", () => {
    const primary = { id: 1, x: 0, y: 25, width: 1728, height: 1092 };
    const secondary = { id: 2, x: 1728, y: 0, width: 1440, height: 900 };

    // Default Spotlight golden ratio (24% down, horizontally centered).
    const initial = resolveQuickAskBounds({ display: primary, currentHeight: QUICK_ASK_MIN_HEIGHT });
    expect(initial).toEqual({
      x: Math.round((1728 - QUICK_ASK_DEFAULT_WIDTH) / 2),
      y: 25 + Math.round(1092 * 0.24),
      width: QUICK_ASK_DEFAULT_WIDTH,
      height: QUICK_ASK_MIN_HEIGHT,
    });

    // Preserves dragged coordinates on the same display, clamped within workArea.
    const dragged = resolveQuickAskBounds({
      display: primary,
      currentHeight: 200,
      customPosition: { displayId: 1, x: 920, y: 310 },
    });
    expect(dragged).toEqual({ x: 920, y: 310, width: QUICK_ASK_DEFAULT_WIDTH, height: 200 });

    // Re-centers automatically when cursor moves to a different monitor.
    const movedScreen = resolveQuickAskBounds({
      display: secondary,
      currentHeight: QUICK_ASK_MIN_HEIGHT,
      customPosition: { displayId: 1, x: 920, y: 310 },
    });
    expect(movedScreen).toEqual({
      x: 1728 + Math.round((1440 - QUICK_ASK_DEFAULT_WIDTH) / 2),
      y: Math.round(900 * 0.24),
      width: QUICK_ASK_DEFAULT_WIDTH,
      height: QUICK_ASK_MIN_HEIGHT,
    });

    // Centers cleanly over the focused Wanex main window when Wanex is in the foreground.
    const anchored = resolveQuickAskBounds({
      display: primary,
      currentHeight: QUICK_ASK_MIN_HEIGHT,
      anchorBounds: { x: 550, y: 40, width: 980, height: 1020 },
    });
    expect(anchored).toEqual({
      x: 550 + Math.round((980 - QUICK_ASK_DEFAULT_WIDTH) / 2),
      y: 40 + Math.round(1020 * 0.24),
      width: QUICK_ASK_DEFAULT_WIDTH,
      height: QUICK_ASK_MIN_HEIGHT,
    });
  });
});
