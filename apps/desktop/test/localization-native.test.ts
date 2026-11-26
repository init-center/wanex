import { describe, expect, it, vi } from "vite-plus/test";
import type { MenuItemConstructorOptions } from "electron";
import { desktopEn, desktopZhCN } from "../src/localization/resources.js";
import { createDesktopNativeLocalization } from "../src/localization/native.js";
import { DESKTOP_LOCALIZATION_IPC, isDesktopLocalizationState } from "../src/localization/bridge.js";
import { installDesktopLocalizationIpc } from "../src/localization/ipc.js";

describe("Desktop bilingual native presentation", () => {
  it("keeps every semantic key and interpolation placeholder in parity", () => {
    expect(Object.keys(desktopZhCN).sort()).toEqual(Object.keys(desktopEn).sort());
    for (const key of Object.keys(desktopEn) as (keyof typeof desktopEn)[]) {
      const placeholders = (text: string) => text.match(/\{\{[^}]+\}\}/gu)?.sort() ?? [];
      expect(placeholders(desktopZhCN[key]), key).toEqual(placeholders(desktopEn[key]));
      expect(desktopZhCN[key].length, key).toBeGreaterThan(0);
    }
  });

  it("restores the canonical preference and keeps native instances independent", () => {
    const chinese = createDesktopNativeLocalization(["zh-Hans-CN", "en-US"]);
    const english = createDesktopNativeLocalization(["en-GB"]);
    expect(chinese.state.locale).toBe("zh-CN");
    expect(chinese.directoryDialog("extension")).toEqual({
      title: "添加本地扩展", buttonLabel: "审查扩展", properties: ["openDirectory", "dontAddToRecent"],
    });
    chinese.restorePreference("en");
    expect(chinese.directoryDialog("folder").title).toBe("Choose a folder");
    chinese.restorePreference("system");
    expect(chinese.directoryDialog("folder").buttonLabel).toBe("选择文件夹");
    chinese.setDisplayLocale("en");
    chinese.restorePreference(undefined);
    expect(chinese.state.locale).toBe("zh-CN");
    expect(english.state.locale).toBe("en");
    expect(createDesktopNativeLocalization(["zh-TW", "invalid_"]).state.locale).toBe("en");
  });

  it.each(["darwin", "linux", "win32"] as const)("explicitly labels native roles on %s without changing their semantics", (platform) => {
    const owner = createDesktopNativeLocalization(["en-US"]);
    const english = flatten(owner.menuTemplate(platform));
    owner.setDisplayLocale("zh-CN");
    const chinese = flatten(owner.menuTemplate(platform));
    expect(chinese.map(({ role }) => role)).toEqual(english.map(({ role }) => role));
    expect(chinese.find(({ role }) => role === "copy")?.label).toBe("复制");
    expect(english.find(({ role }) => role === "copy")?.label).toBe("Copy");
    for (const entry of chinese) if (entry.type !== "separator") expect(entry.label).toBeTruthy();
    expect(chinese.filter(({ role }) => role === "quit")).toHaveLength(1);
  });

  it("exposes New Conversation, Settings, and Keyboard Shortcuts actions with localized labels and callbacks", () => {
    const owner = createDesktopNativeLocalization(["en-US"]);
    const onNewConversation = vi.fn();
    const onOpenSettings = vi.fn();
    const onOpenShortcuts = vi.fn();
    const actions = { onNewConversation, onOpenSettings, onOpenShortcuts };
    const darwin = flatten(owner.menuTemplate("darwin", actions));
    expect(darwin.find((entry) => entry.label === "Settings…")?.accelerator).toBe("CmdOrControl+,");
    expect(darwin.find((entry) => entry.label === "New Conversation")?.accelerator).toBe("CmdOrControl+N");
    expect(darwin.find((entry) => entry.label === "Keyboard Shortcuts")?.accelerator).toBe("CmdOrControl+/");
    (darwin.find((entry) => entry.label === "New Conversation")?.click as (() => void) | undefined)?.();
    (darwin.find((entry) => entry.label === "Settings…")?.click as (() => void) | undefined)?.();
    (darwin.find((entry) => entry.label === "Keyboard Shortcuts")?.click as (() => void) | undefined)?.();
    expect(onNewConversation).toHaveBeenCalledOnce();
    expect(onOpenSettings).toHaveBeenCalledOnce();
    expect(onOpenShortcuts).toHaveBeenCalledOnce();

    owner.setDisplayLocale("zh-CN");
    const winZh = flatten(owner.menuTemplate("win32", actions));
    expect(winZh.find((entry) => entry.label === "设置…")?.accelerator).toBe("CmdOrControl+,");
    expect(winZh.find((entry) => entry.label === "新建对话")?.accelerator).toBe("CmdOrControl+N");
    expect(winZh.find((entry) => entry.label === "快捷键")?.accelerator).toBe("CmdOrControl+/");
    expect(owner.crashText()).toEqual({
      title: desktopZhCN.crashTitle,
      message: desktopZhCN.crashMessage,
      reload: desktopZhCN.crashReload,
      quit: desktopZhCN.crashQuit,
    });
    expect(owner.trayText().settings).toBe("设置…");
    expect(owner.trayText().formatStatus?.({ running: 2, waiting: 1, unread: 3 })).toBe(
      "2 个任务运行中 · 1 项等待确认 · 3 条未读",
    );
    expect(owner.trayText().formatStatus?.({ running: 0, waiting: 0, unread: 0 })).toBeUndefined();
  });

  it("strictly validates display-only main-frame IPC and removes its handlers", async () => {
    type Event = { sender: unknown; senderFrame?: unknown };
    const handlers = new Map<string, (event: Event, value?: unknown) => Promise<unknown>>();
    let destroyed = false;
    const window = { webContents: { mainFrame: {} }, isDestroyed: () => destroyed };
    const setDisplayLocale = vi.fn();
    const readState = vi.fn(() => ({ locale: "en" as const, clientLanguages: ["en-US"] }));
    const remove = installDesktopLocalizationIpc({
      ipcMain: { handle: (channel, listener) => { handlers.set(channel, listener); }, removeHandler: (channel) => { handlers.delete(channel); } },
      getWindow: () => window, readState, setDisplayLocale,
    });
    const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
    const update = handlers.get(DESKTOP_LOCALIZATION_IPC.setDisplayLocale)!;
    await update(event, "zh-CN");
    expect(setDisplayLocale).toHaveBeenCalledExactlyOnceWith("zh-CN");
    for (const value of ["system", "zh", "en-US", {}, { locale: "en", persist: true }, null, 1]) {
      await expect(update(event, value)).rejects.toThrow("display locale is invalid");
    }
    await expect(update({ ...event, sender: {} }, "en")).rejects.toThrow("active Desktop main frame");
    await expect(update({ ...event, senderFrame: {} }, "en")).rejects.toThrow("active Desktop main frame");
    await expect(handlers.get(DESKTOP_LOCALIZATION_IPC.readState)!(event)).resolves.toEqual(readState());
    await expect(handlers.get(DESKTOP_LOCALIZATION_IPC.readState)!(event, {})).rejects.toThrow("state request is invalid");
    expect(setDisplayLocale).toHaveBeenCalledTimes(1);
    destroyed = true;
    await expect(update(event, "en")).rejects.toThrow("active Desktop main frame");
    expect(setDisplayLocale).toHaveBeenCalledTimes(1);
    remove();
    expect(handlers.size).toBe(0);
  });

  it("rejects extra bootstrap payloads and unsupported resolved locale values", () => {
    expect(isDesktopLocalizationState({ locale: "zh-CN", clientLanguages: ["zh-Hans-CN"] })).toBe(true);
    expect(isDesktopLocalizationState({ locale: "system", clientLanguages: [] })).toBe(false);
    expect(isDesktopLocalizationState({ locale: "en", clientLanguages: [], preferences: {} })).toBe(false);
    expect(isDesktopLocalizationState({ locale: "en", clientLanguages: [null] })).toBe(false);
  });
});

function flatten(entries: readonly MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return entries.flatMap((entry) => [entry, ...(Array.isArray(entry.submenu) ? flatten(entry.submenu) : [])]);
}
