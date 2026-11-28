import { describe, expect, it, vi } from "vite-plus/test";
import {
  DESKTOP_CARDS_IPC,
  isDesktopCardPopoutTarget,
  type DesktopCardPopoutTarget,
} from "../src/cards/bridge.js";
import {
  createDesktopCardPopoutManager,
  installDesktopCardsIpc,
  type DesktopCardPopoutWindowHandle,
} from "../src/cards/manager.js";
import { resolveDesktopFullAccessRoots } from "../src/main-bootstrap.js";

function makeTarget(overrides: Partial<DesktopCardPopoutTarget> = {}): DesktopCardPopoutTarget {
  return {
    protocol: "a2ui",
    sessionId: "ses_1",
    resourceId: "res_1",
    sha256: "a".repeat(64),
    sizeBytes: 512,
    kind: "artifact",
    mediaType: "application/vnd.a2ui+json",
    title: "Latency Breakdown",
    ...overrides,
  };
}

function createFakeWindow(id: string) {
  let destroyed = false;
  let minimized = false;
  let alwaysOnTop = false;
  let pointerInside = false;
  const closedListeners: (() => void)[] = [];
  const webContents = { id };
  const handle: DesktopCardPopoutWindowHandle = {
    webContents,
    isDestroyed: () => destroyed,
    isMinimized: () => minimized,
    restore: vi.fn(() => {
      minimized = false;
    }),
    show: vi.fn(),
    focus: vi.fn(),
    close: vi.fn(() => {
      if (destroyed) return;
      destroyed = true;
      for (const fn of [...closedListeners]) fn();
    }),
    setAlwaysOnTop: vi.fn((flag: boolean) => {
      alwaysOnTop = flag;
    }),
    isPointerInside: () => pointerInside,
    onClosed: (fn) => {
      closedListeners.push(fn);
    },
  };
  return {
    handle,
    webContents,
    setMinimized: (value: boolean) => {
      minimized = value;
    },
    setPointerInside: (value: boolean) => {
      pointerInside = value;
    },
    getAlwaysOnTop: () => alwaysOnTop,
  };
}

describe("Desktop detached card pop-out manager and IPC", () => {
  it("validates pop-out targets and rejects malformed digests or protocols", () => {
    expect(isDesktopCardPopoutTarget(makeTarget())).toBe(true);
    expect(isDesktopCardPopoutTarget(makeTarget({ theme: "light", palette: "moon" }))).toBe(true);
    expect(isDesktopCardPopoutTarget({ ...makeTarget(), theme: "neon" })).toBe(false);
    expect(isDesktopCardPopoutTarget(makeTarget({ sha256: "not-hex" }))).toBe(false);
    expect(isDesktopCardPopoutTarget(makeTarget({ sizeBytes: 0 }))).toBe(false);
    expect(isDesktopCardPopoutTarget(makeTarget({ title: "   " }))).toBe(false);
    expect(
      isDesktopCardPopoutTarget({ ...makeTarget(), protocol: "javascript" }),
    ).toBe(false);
  });

  it("deduplicates identical cards, enforces max window cap, toggles pin-on-top, and cleans up by session", async () => {
    let seq = 0;
    const windows = new Map<string, ReturnType<typeof createFakeWindow>>();
    const manager = createDesktopCardPopoutManager({
      maxWindows: 2,
      generateId: () => `win-${++seq}`,
      createWindow: (windowId) => {
        const fake = createFakeWindow(windowId);
        windows.set(windowId, fake);
        return fake.handle;
      },
    });

    const first = await manager.open(makeTarget());
    expect(first.windowId).toBe("win-1");
    expect(first.alwaysOnTop).toBe(false);

    // Re-opening the same card restores & focuses the existing window instead of creating a duplicate
    const w1 = windows.get("win-1")!;
    w1.setMinimized(true);
    const deduped = await manager.open(makeTarget());
    expect(deduped.windowId).toBe("win-1");
    expect(w1.handle.restore).toHaveBeenCalledTimes(1);
    expect(w1.handle.focus).toHaveBeenCalledTimes(1);
    expect(manager.listOpen()).toHaveLength(1);

    // Toggle Always on Top only when sender matches window webContents
    expect(manager.setAlwaysOnTop("win-1", true, { other: true })).toBeNull();
    const pinned = manager.setAlwaysOnTop("win-1", true, w1.webContents);
    expect(pinned?.alwaysOnTop).toBe(true);
    expect(w1.getAlwaysOnTop()).toBe(true);

    // Second window for another session succeeds; third exceeds maxWindows (2)
    const second = await manager.open(makeTarget({ sessionId: "ses_2", resourceId: "res_2" }));
    expect(second.windowId).toBe("win-2");
    await expect(
      manager.open(makeTarget({ sessionId: "ses_3", resourceId: "res_3" })),
    ).rejects.toThrow(/Maximum of 2/);

    // Session cleanup closes only windows belonging to ses_1
    expect(manager.closeForSession("ses_1")).toBe(1);
    expect(manager.listOpen().map((s) => s.windowId)).toEqual(["win-2"]);

    // closeAll closes remaining windows
    manager.closeAll();
    expect(manager.listOpen()).toHaveLength(0);
  });

  it("enforces strict IPC sender ownership between main window and pop-out windows", async () => {
    const handlers = new Map<
      string,
      (event: { readonly sender: unknown }, ...args: unknown[]) => Promise<unknown>
    >();
    const mainWebContents = { role: "main" };
    const fakeWin = createFakeWindow("win-1");
    const fakeWin2 = createFakeWindow("win-2");
    const returnedTargets: DesktopCardPopoutTarget[] = [];
    let nextWin = 0;

    const manager = createDesktopCardPopoutManager({
      generateId: () => `win-${++nextWin}`,
      createWindow: () => (nextWin === 1 ? fakeWin.handle : fakeWin2.handle),
      onReturnToApp: (target) => {
        returnedTargets.push(target);
      },
    });
    const remove = installDesktopCardsIpc({
      ipcMain: {
        handle: (channel, listener) => {
          handlers.set(channel, listener);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
      },
      manager,
      getMainWindow: () => ({ webContents: mainWebContents, isDestroyed: () => false }),
    });

    // Non-main sender cannot open pop-outs
    await expect(
      handlers.get(DESKTOP_CARDS_IPC.open)!({ sender: { role: "rogue" } }, makeTarget()),
    ).rejects.toThrow(/Unauthorized/);

    // Main sender opens pop-out
    const opened = await handlers.get(DESKTOP_CARDS_IPC.open)!(
      { sender: mainWebContents },
      makeTarget(),
    );
    expect(opened).toMatchObject({ windowId: "win-1", alwaysOnTop: false });

    // Only the pop-out window's own webContents can read or toggle pin
    expect(
      await handlers.get(DESKTOP_CARDS_IPC.read)!({ sender: mainWebContents }, "win-1"),
    ).toBeNull();
    expect(
      await handlers.get(DESKTOP_CARDS_IPC.read)!({ sender: fakeWin.webContents }, "win-1"),
    ).toMatchObject({ windowId: "win-1" });

    expect(
      await handlers.get(DESKTOP_CARDS_IPC.setAlwaysOnTop)!(
        { sender: fakeWin.webContents },
        "win-1",
        true,
      ),
    ).toMatchObject({ windowId: "win-1", alwaysOnTop: true });

    fakeWin.setPointerInside(true);
    expect(
      await handlers.get(DESKTOP_CARDS_IPC.isPointerInside)!({ sender: mainWebContents }, "win-1"),
    ).toBe(false);
    expect(
      await handlers.get(DESKTOP_CARDS_IPC.isPointerInside)!(
        { sender: fakeWin.webContents },
        "win-1",
      ),
    ).toBe(true);
    fakeWin.setPointerInside(false);
    expect(
      await handlers.get(DESKTOP_CARDS_IPC.isPointerInside)!(
        { sender: fakeWin.webContents },
        "win-1",
      ),
    ).toBe(false);

    await handlers.get(DESKTOP_CARDS_IPC.close)!({ sender: fakeWin.webContents }, "win-1");
    expect(manager.listOpen()).toHaveLength(0);

    // Second pop-out tests returnToApp sender isolation & main-window callback
    const opened2 = await handlers.get(DESKTOP_CARDS_IPC.open)!(
      { sender: mainWebContents },
      makeTarget({ resourceId: "res_2", title: "Returnable Card" }),
    );
    expect(opened2).toMatchObject({ windowId: "win-2" });

    // Non-owner sender cannot trigger returnToApp
    await handlers.get(DESKTOP_CARDS_IPC.returnToApp)!({ sender: mainWebContents }, "win-2");
    expect(returnedTargets).toHaveLength(0);
    expect(manager.listOpen()).toHaveLength(1);

    // Matching pop-out sender closes pop-out and invokes onReturnToApp with exact target
    await handlers.get(DESKTOP_CARDS_IPC.returnToApp)!({ sender: fakeWin2.webContents }, "win-2");
    expect(manager.listOpen()).toHaveLength(0);
    expect(returnedTargets).toHaveLength(1);
    expect(returnedTargets[0]?.title).toBe("Returnable Card");

    remove();
    expect(handlers.size).toBe(0);
  });

  it("serializes concurrent open calls per card, cleans up failed loads, and tracks owned webContents", async () => {
    let createCalls = 0;
    let releaseCreate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    const fake = createFakeWindow("win-concurrent");
    const manager = createDesktopCardPopoutManager({
      generateId: () => `win-${++createCalls}`,
      createWindow: async () => {
        await gate;
        return fake.handle;
      },
    });

    const p1 = manager.open(makeTarget());
    const p2 = manager.open(makeTarget());
    releaseCreate();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(createCalls).toBe(1);
    expect(r1.windowId).toBe(r2.windowId);
    expect(manager.ownsWebContents(fake.webContents)).toBe(true);
    expect(manager.ownsWebContents({ other: true })).toBe(false);

    manager.closeAll();
    expect(manager.ownsWebContents(fake.webContents)).toBe(false);

    const failingWin = createFakeWindow("win-fail");
    failingWin.handle.load = async () => {
      throw new Error("load exploded");
    };
    const failingManager = createDesktopCardPopoutManager({
      generateId: () => "win-fail",
      createWindow: () => failingWin.handle,
    });
    await expect(failingManager.open(makeTarget())).rejects.toThrow("load exploded");
    expect(failingWin.handle.close).toHaveBeenCalledTimes(1);
    expect(failingManager.listOpen()).toHaveLength(0);
  });

  it("resolves all accessible drive roots on win32 and home root on POSIX", () => {
    expect(
      resolveDesktopFullAccessRoots({
        platform: "win32",
        homeDir: "C:\\Users\\asuna",
        exists: (drive) => drive === "C:\\" || drive === "D:\\" || drive === "E:\\",
      }),
    ).toEqual(["C:\\", "D:\\", "E:\\"]);

    expect(
      resolveDesktopFullAccessRoots({
        platform: "darwin",
        homeDir: "/Users/asuna",
      }),
    ).toEqual(["/"]);
  });
});
