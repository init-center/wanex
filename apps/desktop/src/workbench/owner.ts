import { WebContentsView, type BrowserWindow } from "electron";
import type { IPty } from "node-pty";
import { browserAddress, terminalEnvironment, validBounds, validTabId } from "./policy.js";
import type { BrowserState, WorkbenchEvent } from "./bridge.js";

interface BrowserTab { readonly kind: "browser"; readonly view: WebContentsView; failed: boolean }
interface TerminalTab { readonly kind: "terminal"; readonly process: IPty; readonly cwd: string; sequence: number; ack: number; pending: string; timer?: ReturnType<typeof setTimeout> | undefined; ended: boolean; exited: boolean; exitCode?: number; exitSent: boolean }
type Tab = BrowserTab | TerminalTab;

/** Desktop user tools, separate from model tool and permission authorities. */
export function createWorkbenchOwner(options: {
  readonly window: BrowserWindow;
  readonly appOrigin: string;
  readonly blockedOrigins?: readonly string[];
  readonly send: (event: WorkbenchEvent) => void;
  readonly chooseDirectory: () => Promise<string | undefined>;
  readonly spawn: typeof import("node-pty").spawn;
  readonly environment: NodeJS.ProcessEnv;
}) {
  const tabs = new Map<string, Tab>();
  const opening = new Map<string, object>();
  const closing = new Map<TerminalTab, ReturnType<typeof setTimeout>>();
  let epoch = 0, disposed = false;
  const emit = (event: WorkbenchEvent) => { if (!disposed && !options.window.isDestroyed()) options.send(event); };
  const allowed = (url: string) => {
    try {
      const address = new URL(browserAddress(url));
      const loopback = (host: string) => host === "localhost" || host === "[::1]" || /^127\./u.test(host);
      return ![options.appOrigin, ...(options.blockedOrigins ?? [])].some(origin => {
        const blocked = new URL(origin);
        return address.origin === blocked.origin || (loopback(address.hostname) && loopback(blocked.hostname) && address.port === blocked.port);
      });
    } catch { return false; }
  };
  function requireBrowser(id: string): BrowserTab {
    const tab = tabs.get(id); if (tab?.kind !== "browser") throw new Error("Browser tab is closed"); return tab;
  }
  function requireTerminal(id: string): TerminalTab {
    const tab = tabs.get(id); if (tab?.kind !== "terminal" || tab.ended) throw new Error("Terminal is closed"); return tab;
  }
  function browserState(tab: BrowserTab): BrowserState {
    const wc = tab.view.webContents;
    return { url: wc.getURL(), title: wc.getTitle().slice(0, 200), loading: wc.isLoading(), back: wc.navigationHistory.canGoBack(), forward: wc.navigationHistory.canGoForward(), ...(tab.failed ? { failed: true } : {}) };
  }
  function close(id: string) {
    opening.delete(id);
    const tab = tabs.get(id); tabs.delete(id);
    if (tab?.kind === "browser") {
      if (!options.window.isDestroyed()) options.window.contentView.removeChildView(tab.view);
      if (!tab.view.webContents.isDestroyed()) {
        const session = tab.view.webContents.session;
        tab.view.webContents.close();
        void session.clearStorageData().catch(() => {});
      }
    } else if (tab?.kind === "terminal") {
      clearTimeout(tab.timer);
      if (!tab.ended) {
        tab.ended = true;
        try { tab.process.kill(); } catch { /* Already exited. */ }
        if (!tab.exited) closing.set(tab, setTimeout(() => {
          closing.delete(tab);
          if (!tab.exited) { try { tab.process.kill("SIGKILL"); } catch { /* Already exited. */ } }
        }, 500));
      }
    }
  }
  function reset() { epoch++; opening.clear(); for (const id of [...tabs.keys()]) close(id); }
  function reserve(id: string) {
    if (disposed || !validTabId(id) || tabs.has(id) || opening.has(id) || tabs.size + opening.size >= 12) throw new Error("Cannot open tool tab");
  }
  function flush(id: string, tab: TerminalTab) {
    tab.timer = undefined;
    if (tabs.get(id) !== tab || tab.sequence - tab.ack >= 8) return;
    if (!tab.pending) {
      if (tab.ended && !tab.exitSent && tab.ack === tab.sequence) { tab.exitSent = true; emit({ kind: "exit", id, code: tab.exitCode ?? 0 }); }
      return;
    }
    let end = Math.min(32768, tab.pending.length);
    if (end < tab.pending.length && /[\uD800-\uDBFF]/u.test(tab.pending[end - 1]!)) end--;
    const data = tab.pending.slice(0, end); tab.pending = tab.pending.slice(end);
    emit({ kind: "output", id, data, sequence: ++tab.sequence });
    if (!tab.ended && tab.sequence - tab.ack >= 8) tab.process.pause();
    else if (tab.pending) tab.timer = setTimeout(() => flush(id, tab), 16);
  }
  return {
    async request(value: unknown): Promise<unknown> {
      if (disposed || !value || typeof value !== "object") throw new Error("Invalid tool request");
      const v = value as Record<string, unknown>;
      if (!validTabId(v.id)) throw new Error("Invalid tab identifier");
      const id = v.id;
      if (v.type === "close") { close(id); return; }
      if (v.type === "browser-create") {
        reserve(id);
        const view = new WebContentsView({ webPreferences: { partition: `wanex-browser-${id}`, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false, disableDialogs: true } });
        const tab: BrowserTab = { kind: "browser", view, failed: false }; tabs.set(id, tab);
        const wc = view.webContents;
        wc.on("will-prevent-unload", event => event.preventDefault());
        wc.setWindowOpenHandler(() => ({ action: "deny" }));
        wc.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
        wc.session.setPermissionCheckHandler(() => false);
        wc.session.on("will-download", event => event.preventDefault());
        wc.session.webRequest.onBeforeRequest((details, callback) => { callback({ cancel: !allowed(details.url) }); });
        const guard = (event: Electron.Event, url: string) => { if (!allowed(url)) event.preventDefault(); };
        wc.on("will-navigate", guard); wc.on("will-redirect", guard);
        wc.on("will-attach-webview", event => event.preventDefault());
        const changed = () => { if (tabs.get(id) === tab && !wc.isDestroyed()) emit({ kind: "browser", id, state: browserState(tab) }); };
        wc.on("did-start-loading", () => { tab.failed = false; changed(); });
        wc.on("did-stop-loading", changed); wc.on("did-navigate-in-page", changed); wc.on("page-title-updated", changed);
        wc.on("did-fail-load", (_event, code, _description, _url, main) => { if (main && code !== -3) { tab.failed = true; changed(); } });
        options.window.contentView.addChildView(view); view.setVisible(false);
        return browserState(tab);
      }
      if (v.type === "browser-navigate") {
        const tab = requireBrowser(id);
        if (typeof v.url !== "string" || !allowed(v.url)) throw new Error("Unsupported browser address");
        await tab.view.webContents.loadURL(browserAddress(v.url)).catch(() => { tab.failed = true; });
        if (tabs.get(id) !== tab || tab.view.webContents.isDestroyed()) return;
        return browserState(tab);
      }
      if (v.type === "browser-action") {
        const wc = requireBrowser(id).view.webContents;
        if (v.action === "back" && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
        else if (v.action === "forward" && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
        else if (v.action === "reload") wc.reload();
        else if (v.action === "stop") wc.stop();
        else if (!["back", "forward"].includes(String(v.action))) throw new Error("Unsupported browser action");
        return;
      }
      if (v.type === "browser-bounds") {
        const view = requireBrowser(id).view;
        if (v.bounds === null) { view.setVisible(false); return; }
        if (!validBounds(v.bounds)) throw new Error("Invalid browser bounds");
        const { width, height } = options.window.getContentBounds();
        const b = v.bounds;
        if (b.x + b.width > width || b.y + b.height > height || b.y < 60) throw new Error("Browser bounds exceed its surface");
        view.setBounds(b); view.setVisible(true); return;
      }
      if (v.type === "browser-extract") {
        const wc = requireBrowser(id).view.webContents;
        if (!allowed(wc.getURL()) || wc.isLoading()) throw new Error("Page is not ready");
        const url = wc.getURL();
        // Fixed read-only expression. Never interpolate a page, model or user string.
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const text: unknown = await Promise.race([
          wc.executeJavaScript('document.body ? document.body.innerText.slice(0, 24000) : ""'),
          new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("Page read timed out")), 3000); }),
        ]).finally(() => clearTimeout(timeout));
        if (wc.isDestroyed() || wc.getURL() !== url || typeof text !== "string") throw new Error("Page changed");
        return { title: wc.getTitle().slice(0, 200), url, text: text.slice(0, 24000) };
      }
      if (v.type === "terminal-open") {
        reserve(id); const attempt = {}; opening.set(id, attempt); const captured = epoch;
        try {
          const cwd = await options.chooseDirectory();
          if (!cwd || disposed || captured !== epoch || opening.get(id) !== attempt) return undefined;
          const windows = process.platform === "win32";
          const program = windows ? options.environment.COMSPEC ?? "C:\\Windows\\System32\\cmd.exe" : process.platform === "darwin" ? "/bin/zsh" : "/bin/bash";
          const processHandle = options.spawn(program, windows ? [] : ["-l"], { name: "xterm-256color", cols: 80, rows: 24, cwd, env: terminalEnvironment(options.environment) });
          const tab: TerminalTab = { kind: "terminal", process: processHandle, cwd, sequence: 0, ack: 0, pending: "", ended: false, exited: false, exitSent: false };
          tabs.set(id, tab);
          processHandle.onData(data => {
            if (tabs.get(id) !== tab) return;
            tab.pending += data;
            if (tab.pending.length >= 65536) tab.process.pause();
            if (!tab.timer && tab.sequence - tab.ack < 8) tab.timer = setTimeout(() => flush(id, tab), 16);
          });
          processHandle.onExit(event => {
            tab.exited = true; clearTimeout(closing.get(tab)); closing.delete(tab);
            if (tabs.get(id) === tab) { tab.ended = true; tab.exitCode = event.exitCode; clearTimeout(tab.timer); flush(id, tab); }
          });
          return { cwd };
        } finally { if (opening.get(id) === attempt) opening.delete(id); }
      }
      if (v.type === "terminal-input") {
        if (typeof v.data !== "string" || v.data.length > 32768) throw new Error("Invalid terminal input");
        requireTerminal(id).process.write(v.data); return;
      }
      if (v.type === "terminal-resize") {
        if (![v.cols, v.rows].every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 2 && n <= 500)) throw new Error("Invalid terminal size");
        requireTerminal(id).process.resize(v.cols as number, v.rows as number); return;
      }
      if (v.type === "terminal-ack") {
        const tab = tabs.get(id);
        if (tab?.kind !== "terminal" || typeof v.sequence !== "number" || !Number.isSafeInteger(v.sequence) || v.sequence > tab.sequence || v.sequence <= tab.ack) return;
        tab.ack = v.sequence;
        if (tab.sequence - tab.ack < 8) {
          if (!tab.ended && tab.pending.length < 65536) tab.process.resume();
          if (!tab.timer) tab.timer = setTimeout(() => flush(id, tab), 0);
        }
        return;
      }
      throw new Error("Unknown tool request");
    },
    reset,
    dispose() {
      reset(); disposed = true;
      for (const [tab, timer] of closing) { clearTimeout(timer); if (!tab.exited) { try { tab.process.kill("SIGKILL"); } catch { /* Already exited. */ } } }
      closing.clear();
    },
  };
}
