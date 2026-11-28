import { describe, it, expect, vi } from "vite-plus/test";
import { ConversationAttention } from "../src/renderer/assistant/attention.js";
import { installAttentionNotifications } from "../src/notifications/ipc.js";
import {
  NOTIFICATION_IPC,
  isAttentionNotification,
  isTrayActivitySummary,
} from "../src/notifications/bridge.js";
import type { ClientEvent } from "@wanex/assistant-ui/client";
const target = { key: "local", generation: 0, scope: "session" as const, id: "s" };
const event: ClientEvent = { kind: "snapshot-invalidated", operationId: "op", sessionId: "s", attention: { id: "outcome", state: "completed", at: 100 } };
describe("conversation attention", () => {
  it("deduplicates exact outcomes, isolates Hosts/generations and marks only the visible target read", () => {
    const attention = new ConversationAttention();
    expect(attention.accept("local", 0, event)).toBeDefined();
    expect(attention.accept("local", 0, event)).toBeUndefined();
    expect(attention.accept("server:a", 1, event)).toBeDefined();
    expect(attention.read(target)).toBe("completed");
    expect(attention.view(target)).toBe(true);
    expect(attention.read(target)).toBeUndefined();
    expect(attention.read({ ...target, key: "server:a", generation: 1 })).toBe("completed");
    attention.forget("server:a", 1);
    expect(attention.read({ ...target, key: "server:a", generation: 1 })).toBeUndefined();
  });
  it("accepts admitted events despite Host clock skew and never infers completion from snapshots, stream end or foreground events", () => {
    const attention = new ConversationAttention();
    expect(attention.accept("server:slow-clock", 1, event)).toBeDefined();
    expect(attention.accept("local", 0, { kind: "stream-state", state: "unavailable" })).toBeUndefined();
    expect(attention.accept("local", 0, { kind: "snapshot-invalidated" })).toBeUndefined();
    attention.view(target);
    expect(attention.accept("local", 0, { ...event, attention: { id: "new", state: "approval", at: 102 } })).toBeUndefined();
  });
  it("routes grouped member approval to the public group and retains one unread state", () => {
    const attention = new ConversationAttention();
    const first = attention.accept("local", 0, { ...event, conversationId: "g", attention: { id: "approval", state: "approval", at: 100 } });
    expect(first?.target).toEqual({ ...target, scope: "group", id: "g" });
    attention.accept("local", 0, { kind: "snapshot-invalidated", conversationId: "g", attention: { id: "round", state: "completed", at: 101 } });
    expect(attention.read({ ...target, scope: "group", id: "g" })).toBe("completed");
  });
});
describe("native attention notification owner", () => {
  function fixture() {
    const handlers = new Map<string, (event: { sender: unknown; senderFrame?: unknown }, value?: unknown) => Promise<unknown>>();
    const callbacks = new Map<string, () => void>();
    const notification = { on: vi.fn((event: string, listener: () => void) => { callbacks.set(event, listener); }), show: vi.fn(), close: vi.fn() };
    const window = { webContents: { mainFrame: {}, send: vi.fn() }, isDestroyed: () => false, isFocused: vi.fn(() => false), isMinimized: () => true, restore: vi.fn(), show: vi.fn(), focus: vi.fn() };
    const create = vi.fn(() => notification);
    const setBadgeCount = vi.fn();
    const setTrayStatus = vi.fn();
    const dispose = installAttentionNotifications({ ipcMain: { handle: (channel, listener) => { handlers.set(channel, listener); }, removeHandler: channel => { handlers.delete(channel); } }, getWindow: () => window, locale: () => "zh-CN", supported: () => true, create, setBadgeCount, setTrayStatus });
    const show = (value: unknown) => handlers.get(NOTIFICATION_IPC.show)!({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, value);
    const badge = (value: unknown) => handlers.get(NOTIFICATION_IPC.badge)!({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, value);
    const status = (value: unknown) => handlers.get(NOTIFICATION_IPC.status)!({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, value);
    return { handlers, callbacks, window, notification, create, setBadgeCount, setTrayStatus, dispose, show, badge, status };
  }
  it("uses private localized copy, deduplicates, activates the exact target and disposes", async () => {
    const f = fixture(); const notice = { id: "outcome", state: "completed", target };
    expect(await f.show(notice)).toBe(true); expect(await f.show(notice)).toBe(false);
    expect(f.create).toHaveBeenCalledWith({ title: "Wanex", body: "回复已完成", silent: true });
    f.callbacks.get("click")!();
    expect(f.window.restore).toHaveBeenCalled(); expect(f.window.webContents.send).toHaveBeenCalledWith(NOTIFICATION_IPC.activate, target);
    await f.show({ ...notice, id: "next" }); f.dispose();
    expect(f.notification.close).toHaveBeenCalled(); expect(f.handlers.size).toBe(0);
  });
  it("suppresses focused windows and rejects subframes/foreign renderers and free-form payloads", async () => {
    const f = fixture(); f.window.isFocused.mockReturnValue(true);
    expect(await f.show({ id: "done", state: "completed", target })).toBe(false);
    expect(f.create).not.toHaveBeenCalled();
    await expect(f.handlers.get(NOTIFICATION_IPC.show)!({ sender: f.window.webContents, senderFrame: {} }, { id: "x", state: "failed", target })).rejects.toThrow("owned main frame");
    expect(isAttentionNotification({ id: "x", state: "completed", target, body: "private text" })).toBe(false);
    expect(isAttentionNotification({ id: "x", state: "completed", target, title: "" })).toBe(false);
    expect(isAttentionNotification({ id: "x", state: "completed", target, title: "a\nb" })).toBe(false);
    expect(isAttentionNotification({ id: "x", state: "completed", target, title: "x".repeat(121) })).toBe(false);
    expect(isAttentionNotification({ id: "x", state: "completed", target, title: "Release Notes" })).toBe(true);
    f.dispose();
  });
  it("formats optional sanitized conversation titles without leaking message body", async () => {
    const f = fixture();
    expect(await f.show({ id: "titled", state: "completed", target, title: "Refactor Auth" })).toBe(true);
    expect(f.create).toHaveBeenCalledWith({ title: "Wanex · Refactor Auth", body: "回复已完成", silent: true });
    f.dispose();
  });
  it("replaces notices for one conversation and ignores replaced or disposed click callbacks", async () => {
    const f = fixture();
    const first = { ...f.notification, on: vi.fn((event: string, listener: () => void) => { f.callbacks.set(event, listener); }), close: vi.fn() };
    const second = { ...first, close: vi.fn() };
    f.create.mockReturnValueOnce(first).mockReturnValueOnce(second);
    await f.show({ id: "approval", state: "approval", target });
    const oldClick = f.callbacks.get("click")!;
    await f.show({ id: "complete", state: "completed", target });
    expect(first.close).toHaveBeenCalledOnce();
    oldClick();
    expect(f.window.webContents.send).not.toHaveBeenCalled();
    const lastClick = f.callbacks.get("click")!;
    f.dispose(); lastClick();
    expect(second.close).toHaveBeenCalledOnce();
    expect(f.window.webContents.send).not.toHaveBeenCalled();
  });
  it("uses scheduled-task localized copy and syncs Dock badge counts with cleanup", async () => {
    const f = fixture();
    expect(isAttentionNotification({ id: "s1", state: "completed", target, scheduled: true })).toBe(true);
    expect(isAttentionNotification({ id: "s1", state: "completed", target, scheduled: "yes" })).toBe(false);
    expect(await f.show({ id: "sched-1", state: "completed", target, title: "Daily Digest", scheduled: true })).toBe(true);
    expect(f.create).toHaveBeenCalledWith({ title: "Wanex · Daily Digest", body: "定时任务已完成", silent: true });
    expect(await f.badge(3)).toBe(true);
    expect(f.setBadgeCount).toHaveBeenCalledWith(3);
    await expect(f.badge(-1)).rejects.toThrow("Invalid badge count");
    expect(isTrayActivitySummary({ running: 1, waiting: 2, unread: 3 })).toBe(true);
    expect(isTrayActivitySummary({ running: 1, waiting: 0, unread: 0, title: "leak" })).toBe(false);
    expect(await f.status({ running: 2, waiting: 1, unread: 3 })).toBe(true);
    expect(f.setTrayStatus).toHaveBeenCalledWith({ running: 2, waiting: 1, unread: 3 });
    await expect(f.status({ running: -1, waiting: 0, unread: 0 })).rejects.toThrow("Invalid tray status");
    f.dispose();
    expect(f.setBadgeCount).toHaveBeenLastCalledWith(0);
    expect(f.setTrayStatus).toHaveBeenLastCalledWith({ running: 0, waiting: 0, unread: 0 });
  });

  it("activates via onActivate fallback when the main window was closed to tray before clicking", async () => {
    const handlers = new Map<string, (event: { sender: unknown; senderFrame?: unknown }, value?: unknown) => Promise<unknown>>();
    const callbacks = new Map<string, () => void>();
    const notification = { on: vi.fn((event: string, listener: () => void) => { callbacks.set(event, listener); }), show: vi.fn(), close: vi.fn() };
    let destroyed = false;
    const window = { webContents: { mainFrame: {}, send: vi.fn() }, isDestroyed: () => destroyed, isFocused: () => false, isMinimized: () => false, restore: vi.fn(), show: vi.fn(), focus: vi.fn() };
    const onActivate = vi.fn();
    const dispose = installAttentionNotifications({
      ipcMain: { handle: (channel, listener) => { handlers.set(channel, listener); }, removeHandler: (channel) => { handlers.delete(channel); } },
      getWindow: () => (destroyed ? undefined : window),
      onActivate,
      locale: () => "en",
      supported: () => true,
      create: () => notification,
    });
    await handlers.get(NOTIFICATION_IPC.show)!({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, { id: "tray-click", state: "completed", target });
    destroyed = true;
    callbacks.get("click")!();
    expect(onActivate).toHaveBeenCalledExactlyOnceWith(target);
    expect(window.webContents.send).not.toHaveBeenCalled();
    dispose();
  });
});
