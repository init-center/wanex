import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App, BrowserWindow } from "electron";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { resolveDesktopAcceptancePolicy } from "../src/acceptance/environment.js";
import { DesktopAcceptanceRuntime } from "../src/acceptance/runtime.js";

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

async function runtime(mode: "background" | "interactive" = "background") {
  const path = await mkdtemp(join(tmpdir(), "wanex-acceptance-test-")); directories.push(path);
  const app = Object.assign(new EventEmitter(), { setActivationPolicy: vi.fn(), whenReady: async () => {}, dock: { hide: vi.fn() } });
  const policy = resolveDesktopAcceptancePolicy({ WANEX_DESKTOP_PROOF_USER_DATA: path, WANEX_DESKTOP_ACCEPTANCE_MODE: mode })!;
  const control = new DesktopAcceptanceRuntime(policy, app as unknown as App);
  const window = Object.assign(new EventEmitter(), { isMinimized: () => false, show: vi.fn(), focus: vi.fn(), restore: vi.fn(), hide: vi.fn() });
  app.emit("browser-window-created", {}, window);
  return { path, app, control, window: window as unknown as BrowserWindow, rawWindow: window };
}

it("leaves ordinary launches alone and requires an explicit isolated automation profile", () => {
  expect(resolveDesktopAcceptancePolicy({})).toBeUndefined();
  for (const value of [undefined, "/", "relative"]) expect(() => resolveDesktopAcceptancePolicy({
    WANEX_DESKTOP_ACCEPTANCE_MODE: "background", ...(value ? { WANEX_DESKTOP_PROOF_USER_DATA: value } : {}),
  })).toThrow("isolated absolute");
  expect(resolveDesktopAcceptancePolicy({ WANEX_DESKTOP_PROOF_USER_DATA: join(tmpdir(), "proof") })).toMatchObject({ mode: "background", suite: "integration" });
  expect(() => resolveDesktopAcceptancePolicy({ WANEX_DESKTOP_PROOF_USER_DATA: tmpdir(), WANEX_DESKTOP_ACCEPTANCE_SUITE: "native" })).toThrow("--interactive");
});

it("keeps repeated presentation requests hidden and records clean lifecycle evidence", async () => {
  const { path, control, window, rawWindow } = await runtime();
  control.present(window); control.present(window, true);
  expect(rawWindow.show).not.toHaveBeenCalled(); expect(rawWindow.focus).not.toHaveBeenCalled();
  expect(control.snapshot()).toMatchObject({ windowsShown: 0, windowsFocused: 0, pendingDialogs: 0, violations: [] });
  await control.finish();
  expect(JSON.parse(await readFile(join(path, `acceptance-${process.pid}.json`), "utf8"))).toMatchObject({ windowsShown: 0, windowsFocused: 0, violations: [], clipboard: "blocked" });
});

it("fails background acceptance if any window becomes visible or focused", async () => {
  const { control, rawWindow } = await runtime();
  rawWindow.emit("show"); rawWindow.emit("focus");
  expect(rawWindow.hide).toHaveBeenCalledOnce();
  expect(control.snapshot().violations).toEqual(["window_shown", "window_focused"]);
  await expect(control.finish()).rejects.toThrow("window_shown, window_focused");
});

it("uses scripted OS results and fails unscripted or unconsumed dialogs", async () => {
  const { control, app } = await runtime();
  const driver = (app as unknown as { __wanexAcceptance: { enqueueDialog(kind: string, value: unknown): void } }).__wanexAcceptance;
  driver.enqueueDialog("open", { canceled: true, filePaths: [] });
  expect(control.openDialog({ properties: ["openDirectory"] })).toEqual({ canceled: true, filePaths: [] });
  driver.enqueueDialog("message", { response: 1, checkboxChecked: false });
  expect(control.messageBox({ message: "Trust?", buttons: ["Cancel", "Trust"] }).response).toBe(1);
  expect(() => control.openDialog({})).toThrow("Unscripted");
  driver.enqueueDialog("open", { canceled: false, filePaths: ["/fixture"] });
  await expect(control.finish()).rejects.toThrow("unconsumed_dialog_script");
});

it("records notifications and external-open effects without invoking system UI", async () => {
  const { control } = await runtime();
  const notification = control.createNotification(), close = vi.fn();
  notification.on("close", close); notification.show(); notification.close(); control.recordExternal();
  expect(close).toHaveBeenCalledOnce();
  expect(control.snapshot()).toMatchObject({ notificationsRecorded: 1, effects: [{ kind: "notification.show" }, { kind: "external.open" }] });
  await control.finish();
});

it("keeps interactive presentation available for explicit debugging", async () => {
  const { control, window, rawWindow } = await runtime("interactive");
  control.present(window, true);
  expect(rawWindow.show).toHaveBeenCalledOnce(); expect(rawWindow.focus).toHaveBeenCalledOnce();
  await control.finish();
});
