import { EventEmitter } from "node:events";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { BrowserWindow } from "electron";
import type { IPty } from "node-pty";
import type { WorkbenchEvent } from "../src/workbench/bridge.js";

const views = vi.hoisted(() => [] as any[]);
vi.mock("electron", () => ({ WebContentsView: class {
  webContents: any; visible = false; bounds: unknown;
  constructor(readonly options: unknown) {
    const wc = new EventEmitter() as any;
    wc.dead = false; wc.url = "";
    wc.isDestroyed = () => wc.dead; wc.close = () => { wc.dead = true; };
    wc.getURL = () => wc.url; wc.getTitle = () => "Fixture"; wc.isLoading = () => false;
    wc.navigationHistory = { canGoBack: () => false, canGoForward: () => false };
    wc.setWindowOpenHandler = (handler: unknown) => { wc.open = handler; };
    wc.session = new EventEmitter();
    wc.session.setPermissionRequestHandler = (handler: unknown) => { wc.permission = handler; };
    wc.session.setPermissionCheckHandler = (handler: unknown) => { wc.permissionCheck = handler; };
    wc.session.clearStorageData = vi.fn(async () => {});
    wc.session.webRequest = { onBeforeRequest: (handler: unknown) => { wc.request = handler; } };
    wc.loadURL = vi.fn(async (url: string) => { wc.url = url; });
    wc.executeJavaScript = vi.fn(async () => "Public text");
    this.webContents = wc; views.push(this);
  }
  setVisible(value: boolean) { this.visible = value; }
  setBounds(value: unknown) { this.bounds = value; }
} }));
import { createWorkbenchOwner, WORKBENCH_BROWSER_PARTITION } from "../src/workbench/owner.js";
import { resolveTerminalShell, terminalEnvironment } from "../src/workbench/policy.js";

function setup(
  chooseDirectory: () => Promise<string | undefined> = async () => "/tmp",
  revealItem: (absolutePath: string) => void = vi.fn(),
  resolveAuthorizedDirectory?: (candidatePath: string, sessionId?: string) => Promise<string | undefined>,
) {
  const events: WorkbenchEvent[] = [];
  let onData = (_data: string) => {}, onExit = (_event: { exitCode: number }) => {};
  const pty = { pause: vi.fn(), resume: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn(),
    onData: (fn: typeof onData) => { onData = fn; }, onExit: (fn: typeof onExit) => { onExit = fn; } };
  const spawn = vi.fn<typeof import("node-pty").spawn>(() => pty as unknown as IPty);
  const window = { isDestroyed: () => false, contentView: { addChildView: vi.fn(), removeChildView: vi.fn() }, getContentBounds: () => ({ width: 1440, height: 900 }) } as unknown as BrowserWindow;
  const owner = createWorkbenchOwner({
    window,
    environment: { PATH: "/usr/bin", HOME: "/tmp" },
    appOrigin: "http://127.0.0.1:1234",
    blockedOrigins: ["http://127.0.0.1:5678"],
    chooseDirectory,
    ...(resolveAuthorizedDirectory ? { resolveAuthorizedDirectory } : {}),
    revealItem,
    send: event => events.push(event),
    spawn,
  });
  return { owner, events, spawn, pty, revealItem, data: (data: string) => onData(data), exit: (code: number) => onExit({ exitCode: code }) };
}
afterEach(() => { views.length = 0; vi.useRealTimers(); });

it("isolates browser privileges and rejects app origins, bounds and non-web navigation", async () => {
  const { owner } = setup();
  try {
    await owner.request({ type: "browser-create", id: "tool_browser1" });
    const view = views[0], wc = view.webContents;
    expect(view.options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true });
    expect(view.options.webPreferences.preload).toBeUndefined();
    expect(wc.open({ url: "https://external.test" })).toEqual({ action: "deny" });
    const permission = vi.fn(); wc.permission(null, "media", permission); expect(permission).toHaveBeenCalledWith(false);
    expect(wc.permissionCheck()).toBe(false);
    for (const url of ["http://127.0.0.1:1234/api", "http://localhost:1234/api", "http://[::1]:5678/api", "http://127.0.0.1:5678/api", "file:///etc/passwd", "javascript:alert(1)"]) {
      await expect(owner.request({ type: "browser-navigate", id: "tool_browser1", url })).rejects.toThrow();
      const reply = vi.fn(); wc.request({ url }, reply); expect(reply).toHaveBeenCalledWith({ cancel: true });
    }
    await owner.request({ type: "browser-navigate", id: "tool_browser1", url: "https://example.com/docs" });
    await expect(owner.request({ type: "browser-bounds", id: "tool_browser1", bounds: { x: 900, y: 80, width: 600, height: 800 } })).rejects.toThrow();
    await owner.request({ type: "browser-bounds", id: "tool_browser1", bounds: { x: 900, y: 80, width: 500, height: 800 } }); expect(view.visible).toBe(true);
    await owner.request({ type: "browser-bounds", id: "tool_browser1", bounds: null }); expect(view.visible).toBe(false);
    expect(await owner.request({ type: "browser-extract", id: "tool_browser1" })).toMatchObject({ url: "https://example.com/docs", text: "Public text" });
    await owner.request({ type: "close", id: "tool_browser1" }); expect(wc.dead).toBe(true);
  } finally { owner.dispose(); }
});
it("times out page text reads and fences results after navigation", async () => {
  vi.useFakeTimers(); const { owner } = setup();
  try {
    await owner.request({ type: "browser-create", id: "tool_browser1" });
    await owner.request({ type: "browser-navigate", id: "tool_browser1", url: "https://example.com" });
    const wc = views[0].webContents;
    wc.executeJavaScript.mockImplementation(() => new Promise(() => {}));
    const pending = expect(owner.request({ type: "browser-extract", id: "tool_browser1" })).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(3000); await pending;
    wc.executeJavaScript.mockImplementation(async () => { wc.url = "https://elsewhere.test/"; return "Changed"; });
    await expect(owner.request({ type: "browser-extract", id: "tool_browser1" })).rejects.toThrow("Page changed");
  } finally { owner.dispose(); }
});
it("does not spawn after a closed chooser, reset, disposal or an identifier reused by a newer chooser", async () => {
  const resolve: ((value: string | undefined) => void)[] = [];
  const { owner, spawn } = setup(() => new Promise(done => resolve.push(done)));
  const first = owner.request({ type: "terminal-open", id: "tool_terminal1" });
  await owner.request({ type: "close", id: "tool_terminal1" });
  const second = owner.request({ type: "terminal-open", id: "tool_terminal1" });
  resolve[0]!("/old"); await first; expect(spawn).not.toHaveBeenCalled();
  resolve[1]!("/new"); await second; expect(spawn).toHaveBeenCalledTimes(1); expect(spawn.mock.calls[0]?.[2]).toMatchObject({ cwd: "/new" });
  owner.reset(); expect(spawn.mock.results[0]?.value.kill).toHaveBeenCalledOnce();
  owner.dispose(); await expect(owner.request({ type: "terminal-open", id: "tool_terminal2" })).rejects.toThrow();
});
it("streams every terminal byte under backpressure and delivers exit after the final acknowledged chunk", async () => {
  vi.useFakeTimers(); const { owner, data, exit, events, pty } = setup();
  try {
    await owner.request({ type: "terminal-open", id: "tool_terminal1" });
    const source = "中文🙂 test\r\n".repeat(60000);
    data(source); exit(7);
    for (let n = 0; n < 100; n++) {
      await vi.runOnlyPendingTimersAsync();
      const output = events.filter(event => event.kind === "output");
      for (const event of output) await owner.request({ type: "terminal-ack", id: event.id, sequence: event.sequence });
      if (events.some(event => event.kind === "exit")) break;
    }
    expect(events.filter(event => event.kind === "output").map(event => event.data).join("")).toBe(source);
    expect(events.at(-1)).toEqual({ kind: "exit", id: "tool_terminal1", code: 7 });
    expect(pty.pause).toHaveBeenCalled();
  } finally { owner.dispose(); }
});
it("keeps terminal input, sizes and cleanup scoped to the exact tab", async () => {
  const { owner, pty } = setup();
  await owner.request({ type: "terminal-open", id: "tool_terminal1" });
  await owner.request({ type: "terminal-input", id: "tool_terminal1", data: "printf hello\r" }); expect(pty.write).toHaveBeenCalledExactlyOnceWith("printf hello\r");
  await expect(owner.request({ type: "terminal-input", id: "tool_foreign1", data: "bad" })).rejects.toThrow();
  await expect(owner.request({ type: "terminal-resize", id: "tool_terminal1", cols: 10000, rows: 24 })).rejects.toThrow();
  await owner.request({ type: "terminal-resize", id: "tool_terminal1", cols: 100, rows: 30 }); expect(pty.resize).toHaveBeenCalledExactlyOnceWith(100, 30);
  owner.dispose(); expect(pty.kill.mock.calls).toEqual([[], ["SIGKILL"]]);
});

it("stops an unresponsive owned shell without signaling a reused PID after observed exit", async () => {
  vi.useFakeTimers();
  const first = setup();
  await first.owner.request({ type: "terminal-open", id: "tool_terminal1" });
  await first.owner.request({ type: "close", id: "tool_terminal1" });
  await vi.advanceTimersByTimeAsync(500);
  expect(first.pty.kill.mock.calls).toEqual([[], ["SIGKILL"]]);
  first.owner.dispose();
  const second = setup();
  await second.owner.request({ type: "terminal-open", id: "tool_terminal2" });
  await second.owner.request({ type: "close", id: "tool_terminal2" });
  second.exit(0);
  await vi.advanceTimersByTimeAsync(500);
  expect(second.pty.kill).toHaveBeenCalledOnce();
  second.owner.dispose();
});

it("uses persistent isolated browser partition, emits browser-open-tab for allowed target=_blank, clears data only explicitly, and preserves developer terminal env", async () => {
  const { owner, events } = setup();
  try {
    await owner.request({ type: "browser-create", id: "tool_browser2" });
    const view = views[0], wc = view.webContents;
    expect(view.options.webPreferences.partition).toBe(WORKBENCH_BROWSER_PARTITION);
    expect(wc.open({ url: "https://docs.example.com/guide" })).toEqual({ action: "deny" });
    expect(events).toContainEqual({
      kind: "browser-open-tab",
      id: "tool_browser2",
      url: "https://docs.example.com/guide",
    });
    const beforeBlocked = events.length;
    expect(wc.open({ url: "http://127.0.0.1:1234/secret" })).toEqual({ action: "deny" });
    expect(events.length).toBe(beforeBlocked);
    expect(wc.session.clearStorageData).not.toHaveBeenCalled();
    await expect(owner.request({ type: "browser-clear-data", id: "tool_browser2" })).resolves.toEqual({ cleared: true });
    expect(wc.session.clearStorageData).toHaveBeenCalledOnce();
    wc.session.clearStorageData.mockClear();
    await owner.request({ type: "close", id: "tool_browser2" });
    expect(wc.session.clearStorageData).not.toHaveBeenCalled();
  } finally {
    owner.dispose();
  }
  const env = terminalEnvironment({
    PATH: "/usr/bin",
    SHELL: "/opt/homebrew/bin/fish",
    SSH_AUTH_SOCK: "/tmp/ssh.sock",
    CARGO_HOME: "/Users/dev/.cargo",
    HTTPS_PROXY: "http://proxy.internal:8080",
    SECRET_API_KEY: "must-not-leak",
  });
  expect(env.SSH_AUTH_SOCK).toBe("/tmp/ssh.sock");
  expect(env.CARGO_HOME).toBe("/Users/dev/.cargo");
  expect(env.HTTPS_PROXY).toBe("http://proxy.internal:8080");
  expect(env.SECRET_API_KEY).toBeUndefined();
  expect(resolveTerminalShell("darwin", { SHELL: "/opt/homebrew/bin/fish" })).toBe("/opt/homebrew/bin/fish");
  expect(resolveTerminalShell("darwin", { SHELL: "/tmp/untrusted-shell" })).toBe("/bin/zsh");
});

it("resolves host-authorized preferredCwd without picker and rejects unauthorized autoOnly requests", async () => {
  const root = await mkdtemp(join(tmpdir(), "wanex-auth-cwd-"));
  const resolvedRoot = await realpath(root);
  const chooseDirectory = vi.fn(async () => resolvedRoot);
  const resolveAuthorizedDirectory = vi.fn(async (candidate: string, sessionId?: string) =>
    candidate === resolvedRoot && sessionId === "ses_1" ? resolvedRoot : undefined,
  );
  try {
    const { owner, spawn } = setup(chooseDirectory, vi.fn(), resolveAuthorizedDirectory);
    try {
      const openedFiles = await owner.request({
        type: "files-open",
        id: "tool_files_auth",
        preferredCwd: resolvedRoot,
        sessionId: "ses_1",
        autoOnly: true,
      });
      expect(openedFiles).toMatchObject({ cwd: resolvedRoot });
      expect(chooseDirectory).not.toHaveBeenCalled();

      const rejectedAuto = await owner.request({
        type: "terminal-open",
        id: "tool_term_reject",
        preferredCwd: "/etc",
        sessionId: "ses_1",
        autoOnly: true,
      });
      expect(rejectedAuto).toBeUndefined();
      expect(chooseDirectory).not.toHaveBeenCalled();
      expect(spawn).not.toHaveBeenCalled();

      const fallbackManual = await owner.request({
        type: "terminal-open",
        id: "tool_term_manual",
        preferredCwd: "/etc",
        sessionId: "ses_1",
      });
      expect(fallbackManual).toEqual({ cwd: resolvedRoot });
      expect(chooseDirectory).toHaveBeenCalledOnce();
      expect(spawn).toHaveBeenCalledOnce();
    } finally {
      owner.dispose();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("reveals only contained relative paths for open Files tabs and rejects traversal or absolute paths", async () => {
  const root = await mkdtemp(join(tmpdir(), "wanex-reveal-"));
  const revealItem = vi.fn();
  try {
    const file = join(root, "readme.md");
    await writeFile(file, "hello", "utf8");
    const { owner } = setup(async () => root, revealItem);
    try {
      await owner.request({ type: "files-open", id: "tool_files001" });
      await owner.request({ type: "files-reveal", id: "tool_files001", relativePath: "readme.md" });
      expect(revealItem).toHaveBeenCalledExactlyOnceWith(await realpath(file));
      await expect(
        owner.request({ type: "files-reveal", id: "tool_files001", relativePath: "../etc/passwd" }),
      ).rejects.toThrow();
      await expect(
        owner.request({ type: "files-reveal", id: "tool_files001", relativePath: "/etc/passwd" }),
      ).rejects.toThrow();
    } finally {
      owner.dispose();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
