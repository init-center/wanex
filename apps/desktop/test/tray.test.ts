import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vite-plus/test";
import { shouldShutdownAfterWindowAllClosed } from "../src/lifecycle.js";
import {
  createLunarTrayIconPng,
  DEFAULT_QUICK_ASK_ACCELERATOR,
  DEFAULT_SCREENSHOT_ASK_ACCELERATOR,
  DEFAULT_SUMMON_ACCELERATOR,
  installDesktopTrayAndShortcut,
  type DesktopTrayLabels,
  type DesktopTrayLike,
} from "../src/tray.js";

const LABELS_EN: DesktopTrayLabels = {
  tooltip: "Wanex",
  newChat: "New quick chat",
  show: "Show Wanex",
  hide: "Hide Wanex",
  quit: "Quit Wanex",
};

const LABELS_ZH: DesktopTrayLabels = {
  tooltip: "Wanex",
  newChat: "快速新对话",
  show: "显示 Wanex",
  hide: "隐藏 Wanex",
  quit: "退出 Wanex",
};

describe("desktop tray and global summon shortcut", () => {
  it("generates a valid in-memory PNG crescent moon icon", () => {
    const png = createLunarTrayIconPng(18);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(png.subarray(12, 16).toString("ascii")).toBe("IHDR");
    expect(png.readUInt32BE(16)).toBe(18);
    expect(png.readUInt32BE(20)).toBe(18);
    expect(png.subarray(png.length - 8, png.length - 4).toString("ascii")).toBe("IEND");
  });

  it("registers global summon shortcut, toggles tray menu labels, and disposes idempotently", () => {
    let visible = false;
    let destroyed = false;
    let clickListener: (() => void) | undefined;
    let shortcutListener: (() => void) | undefined;
    let lastTemplate: MenuItemConstructorOptions[] = [];

    const tray: DesktopTrayLike = {
      setToolTip: vi.fn(),
      setContextMenu: vi.fn(),
      on: vi.fn((_event, listener) => {
        clickListener = listener;
      }),
      destroy: vi.fn(() => {
        destroyed = true;
      }),
      isDestroyed: () => destroyed,
    };

    const onSummon = vi.fn((toggle: boolean) => {
      visible = toggle ? !visible : true;
    });
    const onNewConversation = vi.fn(() => {
      visible = true;
    });
    const onHide = vi.fn(() => {
      visible = false;
    });
    const onQuit = vi.fn();
    const unregisterShortcut = vi.fn();

    const controller = installDesktopTrayAndShortcut({
      labels: LABELS_EN,
      isWindowVisible: () => visible,
      createTray: () => tray,
      buildMenu: (template) => {
        lastTemplate = template;
        return template;
      },
      registerShortcut: (_accel, listener) => {
        shortcutListener = listener;
        return true;
      },
      unregisterShortcut,
      onSummon,
      onNewConversation,
      onHide,
      onQuit,
    });

    expect(controller.shortcutRegistered).toBe(true);
    expect(controller.accelerator).toBe(DEFAULT_SUMMON_ACCELERATOR);
    expect(lastTemplate[0]?.label).toBe("New quick chat");
    expect(lastTemplate[1]?.label).toBe("Show Wanex");

    // Quick Ask menu item summons and starts a fresh conversation.
    (lastTemplate[0] as { click?: () => void }).click?.();
    expect(onNewConversation).toHaveBeenCalledTimes(1);
    expect(lastTemplate[1]?.label).toBe("Hide Wanex");

    // Global shortcut summons with toggle semantics.
    visible = false;
    shortcutListener?.();
    expect(onSummon).toHaveBeenCalledWith(true);
    expect(lastTemplate[1]?.label).toBe("Hide Wanex");

    // Tray click summons without hiding if already focused/visible.
    clickListener?.();
    expect(onSummon).toHaveBeenLastCalledWith(false);

    // Live localization update refreshes menu labels.
    controller.refreshMenu(LABELS_ZH);
    expect(lastTemplate[0]?.label).toBe("快速新对话");
    expect(lastTemplate[1]?.label).toBe("隐藏 Wanex");
    expect(lastTemplate[3]?.label).toBe("退出 Wanex");

    // Quit menu item invokes shutdown.
    (lastTemplate[3] as { click?: () => void }).click?.();
    expect(onQuit).toHaveBeenCalledTimes(1);

    // Idempotent disposal unregisters shortcut and destroys tray once.
    controller.dispose();
    controller.dispose();
    expect(unregisterShortcut).toHaveBeenCalledTimes(1);
    expect(unregisterShortcut).toHaveBeenCalledWith(DEFAULT_SUMMON_ACCELERATOR);
    expect(tray.destroy).toHaveBeenCalledTimes(1);
  });

  it("handles accelerator conflicts gracefully and preserves tray keep-alive lifecycle semantics", () => {
    const tray: DesktopTrayLike = {
      setToolTip: vi.fn(),
      setContextMenu: vi.fn(),
      on: vi.fn(),
      destroy: vi.fn(),
    };
    const unregisterShortcut = vi.fn();
    const controller = installDesktopTrayAndShortcut({
      labels: LABELS_EN,
      isWindowVisible: () => true,
      createTray: () => tray,
      buildMenu: (template) => template,
      registerShortcut: () => false,
      unregisterShortcut,
      onSummon: vi.fn(),
      onHide: vi.fn(),
      onQuit: vi.fn(),
    });
    expect(controller.shortcutRegistered).toBe(false);
    controller.dispose();
    expect(unregisterShortcut).not.toHaveBeenCalled();

    expect(shouldShutdownAfterWindowAllClosed("win32", "open", false)).toBe(true);
    expect(shouldShutdownAfterWindowAllClosed("win32", "open", true)).toBe(false);
    expect(shouldShutdownAfterWindowAllClosed("linux", "open", true)).toBe(false);
    expect(shouldShutdownAfterWindowAllClosed("darwin", "open", false)).toBe(false);
  });

  it("registers and disposes optional Quick Ask and Screenshot Ask shortcuts and menu items", () => {
    let lastTemplate: MenuItemConstructorOptions[] = [];
    const registered = new Map<string, () => void>();
    const unregistered: string[] = [];
    const onQuickAsk = vi.fn();
    const onScreenshotAsk = vi.fn();

    const tray: DesktopTrayLike = {
      setToolTip: vi.fn(),
      setContextMenu: vi.fn(),
      on: vi.fn(),
      destroy: vi.fn(),
    };

    const controller = installDesktopTrayAndShortcut({
      labels: {
        ...LABELS_EN,
        quickAsk: "Quick Ask",
        screenshotAsk: "Capture Screen to Ask",
      },
      isWindowVisible: () => false,
      createTray: () => tray,
      buildMenu: (template) => {
        lastTemplate = template;
        return template;
      },
      registerShortcut: (accel, listener) => {
        registered.set(accel, listener);
        return true;
      },
      unregisterShortcut: (accel) => {
        unregistered.push(accel);
      },
      onSummon: vi.fn(),
      onQuickAsk,
      onScreenshotAsk,
      onHide: vi.fn(),
      onQuit: vi.fn(),
    });

    expect(controller.quickAskShortcutRegistered).toBe(true);
    expect(controller.screenshotAskShortcutRegistered).toBe(true);
    expect(lastTemplate[0]?.label).toBe("Quick Ask");
    expect(lastTemplate[1]?.label).toBe("Capture Screen to Ask");

    registered.get(DEFAULT_QUICK_ASK_ACCELERATOR)?.();
    registered.get(DEFAULT_SCREENSHOT_ASK_ACCELERATOR)?.();
    expect(onQuickAsk).toHaveBeenCalledTimes(1);
    expect(onScreenshotAsk).toHaveBeenCalledTimes(1);

    controller.dispose();
    expect(unregistered).toEqual([
      DEFAULT_SUMMON_ACCELERATOR,
      DEFAULT_QUICK_ASK_ACCELERATOR,
      DEFAULT_SCREENSHOT_ASK_ACCELERATOR,
    ]);
  });
});
