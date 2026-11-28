import { realpath } from "node:fs/promises";
import { basename } from "node:path";
import { WebContentsView, type BrowserWindow } from "electron";
import type { ChildInteractiveTerminalProcess } from "@wanex/runtime/execution";
import {
  browserAddress,
  resolveTerminalShell,
  resolveTerminalShellArgs,
  terminalEnvironment,
  validBounds,
  validTabId,
} from "./policy.js";
import type { BrowserState, WorkbenchEvent } from "./bridge.js";
import {
  commitWorkspaceGitChanges,
  discardWorkspaceGitPaths,
  listWorkspaceDirectory,
  readWorkspaceFilePreview,
  readWorkspaceGitDiff,
  readWorkspaceGitStatus,
  resolveContainedPath,
  searchWorkspaceContent,
  searchWorkspaceFiles,
  stageWorkspaceGitPaths,
  unstageWorkspaceGitPaths,
} from "./explorer.js";

export const WORKBENCH_BROWSER_PARTITION = "persist:wanex-workbench-browser";

export interface WorkbenchTerminalSpawnRequest {
  readonly id: string;
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly columns: number;
  readonly rows: number;
}

export type WorkbenchTerminalSpawner = (
  request: WorkbenchTerminalSpawnRequest,
) => Promise<ChildInteractiveTerminalProcess>;

interface SharedWorkbenchSessionPolicy {
  allowed: (url: string) => boolean;
}

const configuredWorkbenchSessions = new WeakMap<Electron.Session, SharedWorkbenchSessionPolicy>();
const utf8Encoder = new TextEncoder();

interface BrowserTab { readonly kind: "browser"; readonly view: WebContentsView; failed: boolean }
interface TerminalTab {
  readonly kind: "terminal";
  readonly process: ChildInteractiveTerminalProcess;
  readonly cwd: string;
  sequence: number;
  ack: number;
  pending: string;
  timer?: ReturnType<typeof setTimeout> | undefined;
  resumePump?: (() => void) | undefined;
  ended: boolean;
  exited: boolean;
  exitCode?: number;
  exitSent: boolean;
}
interface FilesTab { readonly kind: "files"; readonly root: string }
type Tab = BrowserTab | TerminalTab | FilesTab;

/** Desktop user tools, separate from model tool and permission authorities. */
export function createWorkbenchOwner(options: {
  readonly window: BrowserWindow;
  readonly appOrigin: string;
  readonly blockedOrigins?: readonly string[];
  readonly send: (event: WorkbenchEvent) => void;
  readonly chooseDirectory: () => Promise<string | undefined>;
  readonly resolveAuthorizedDirectory?: (candidatePath: string, sessionId?: string) => Promise<string | undefined>;
  readonly revealItem?: (absolutePath: string) => void;
  readonly spawnTerminal: WorkbenchTerminalSpawner;
  readonly environment: NodeJS.ProcessEnv;
}) {
  const tabs = new Map<string, Tab>();
  const opening = new Map<string, object>();
  const attachedSessions = new Set<Electron.Session>();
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
  function requireFiles(id: string): FilesTab {
    const tab = tabs.get(id); if (tab?.kind !== "files") throw new Error("Workspace explorer tab is closed"); return tab;
  }
  function browserState(tab: BrowserTab): BrowserState {
    const wc = tab.view.webContents;
    return { url: wc.getURL(), title: wc.getTitle().slice(0, 200), loading: wc.isLoading(), back: wc.navigationHistory.canGoBack(), forward: wc.navigationHistory.canGoForward(), ...(tab.failed ? { failed: true } : {}) };
  }
  function wakeTerminalPump(tab: TerminalTab): void {
    const resume = tab.resumePump;
    if (resume !== undefined) {
      tab.resumePump = undefined;
      resume();
    }
  }
  function close(id: string) {
    opening.delete(id);
    const tab = tabs.get(id); tabs.delete(id);
    if (tab?.kind === "browser") {
      if (!options.window.isDestroyed()) options.window.contentView.removeChildView(tab.view);
      if (!tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close();
      }
    } else if (tab?.kind === "terminal") {
      clearTimeout(tab.timer);
      tab.timer = undefined;
      if (!tab.ended) {
        tab.ended = true;
        wakeTerminalPump(tab);
        void tab.process.terminate("cancelled").catch(() => { /* Already exited. */ });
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
      if (tab.ended && !tab.exitSent && tab.ack === tab.sequence) {
        tab.exitSent = true;
        emit({ kind: "exit", id, code: tab.exitCode ?? 0 });
      }
      return;
    }
    let end = Math.min(32768, tab.pending.length);
    if (end < tab.pending.length && /[\uD800-\uDBFF]/u.test(tab.pending[end - 1]!)) end--;
    const data = tab.pending.slice(0, end); tab.pending = tab.pending.slice(end);
    emit({ kind: "output", id, data, sequence: ++tab.sequence });
    if (tab.sequence - tab.ack < 8) {
      if (tab.pending.length < 65536) wakeTerminalPump(tab);
      if (tab.pending) tab.timer = setTimeout(() => flush(id, tab), 16);
    }
  }
  function pumpTerminalEvents(id: string, tab: TerminalTab): void {
    const decoder = new TextDecoder("utf-8", { fatal: false });
    void tab.process.wait().catch(() => {});
    void (async () => {
      try {
        for await (const event of tab.process.events) {
          if (tabs.get(id) !== tab || disposed) break;
          if (event.type === "data") {
            const text = decoder.decode(event.bytes, { stream: true });
            if (text.length > 0) {
              tab.pending += text;
              if (!tab.timer && tab.sequence - tab.ack < 8) {
                tab.timer = setTimeout(() => flush(id, tab), 16);
              }
            }
            while (
              tabs.get(id) === tab &&
              !tab.ended &&
              !disposed &&
              (tab.pending.length >= 65536 || tab.sequence - tab.ack >= 8)
            ) {
              await new Promise<void>((resolve) => {
                tab.resumePump = resolve;
              });
            }
          } else if (event.type === "terminal") {
            const trailing = decoder.decode();
            if (trailing.length > 0) tab.pending += trailing;
            tab.exited = true;
            if (tabs.get(id) === tab) {
              tab.ended = true;
              tab.exitCode = event.evidence.exitCode ?? 0;
              clearTimeout(tab.timer);
              flush(id, tab);
            }
            return;
          }
        }
      } catch {
        // Helper stream failed; treat as terminal exit below.
      }
      if (!tab.exited) {
        const trailing = decoder.decode();
        if (trailing.length > 0) tab.pending += trailing;
        tab.exited = true;
        if (tabs.get(id) === tab) {
          tab.ended = true;
          tab.exitCode = tab.exitCode ?? 1;
          clearTimeout(tab.timer);
          flush(id, tab);
        }
      }
    })();
  }
  async function resolveDirectory(v: Record<string, unknown>): Promise<string | undefined> {
    const preferredCwd =
      typeof v.preferredCwd === "string" && v.preferredCwd.trim().length > 0 && v.preferredCwd.length <= 4096
        ? v.preferredCwd.trim()
        : undefined;
    const sessionId =
      typeof v.sessionId === "string" && v.sessionId.trim().length > 0 && v.sessionId.length <= 256
        ? v.sessionId.trim()
        : undefined;
    const autoOnly = v.autoOnly === true;
    if (preferredCwd !== undefined && options.resolveAuthorizedDirectory !== undefined) {
      const authorized = await options.resolveAuthorizedDirectory(preferredCwd, sessionId);
      if (authorized) return authorized;
    }
    if (autoOnly) return undefined;
    return await options.chooseDirectory();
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
        const view = new WebContentsView({ webPreferences: { partition: WORKBENCH_BROWSER_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false, disableDialogs: true } });
        const tab: BrowserTab = { kind: "browser", view, failed: false }; tabs.set(id, tab);
        const wc = view.webContents;
        wc.on("will-prevent-unload", event => event.preventDefault());
        wc.setWindowOpenHandler(({ url }) => {
          if (allowed(url)) {
            emit({ kind: "browser-open-tab", id, url: browserAddress(url) });
          }
          return { action: "deny" };
        });
        const existingPolicy = configuredWorkbenchSessions.get(wc.session);
        if (existingPolicy === undefined) {
          const policy: SharedWorkbenchSessionPolicy = { allowed };
          configuredWorkbenchSessions.set(wc.session, policy);
          wc.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
          wc.session.setPermissionCheckHandler(() => false);
          wc.session.on("will-download", event => event.preventDefault());
          wc.session.webRequest.onBeforeRequest((details, callback) => { callback({ cancel: !policy.allowed(details.url) }); });
        } else {
          existingPolicy.allowed = allowed;
        }
        attachedSessions.add(wc.session);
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
      if (v.type === "browser-clear-data") {
        const wc = requireBrowser(id).view.webContents;
        await wc.session.clearStorageData();
        return { cleared: true };
      }
      if (v.type === "terminal-open") {
        reserve(id); const attempt = {}; opening.set(id, attempt); const captured = epoch;
        try {
          const cwd = await resolveDirectory(v);
          if (!cwd || disposed || captured !== epoch || opening.get(id) !== attempt) return undefined;
          const program = resolveTerminalShell(process.platform, options.environment);
          const args = resolveTerminalShellArgs(process.platform, program);
          const processHandle = await options.spawnTerminal({
            id,
            program,
            args,
            cwd,
            environment: terminalEnvironment(options.environment),
            columns: 80,
            rows: 24,
          });
          if (disposed || captured !== epoch || opening.get(id) !== attempt) {
            void processHandle.terminate("cancelled").catch(() => {});
            void processHandle.wait().catch(() => {});
            return undefined;
          }
          const tab: TerminalTab = {
            kind: "terminal",
            process: processHandle,
            cwd,
            sequence: 0,
            ack: 0,
            pending: "",
            ended: false,
            exited: false,
            exitSent: false,
          };
          tabs.set(id, tab);
          pumpTerminalEvents(id, tab);
          return { cwd };
        } finally { if (opening.get(id) === attempt) opening.delete(id); }
      }
      if (v.type === "terminal-input") {
        if (typeof v.data !== "string" || v.data.length > 32768) throw new Error("Invalid terminal input");
        await requireTerminal(id).process.write(utf8Encoder.encode(v.data));
        return;
      }
      if (v.type === "terminal-resize") {
        if (![v.cols, v.rows].every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 2 && n <= 500)) throw new Error("Invalid terminal size");
        await requireTerminal(id).process.resize({ columns: v.cols as number, rows: v.rows as number });
        return;
      }
      if (v.type === "terminal-ack") {
        const tab = tabs.get(id);
        if (tab?.kind !== "terminal" || typeof v.sequence !== "number" || !Number.isSafeInteger(v.sequence) || v.sequence > tab.sequence || v.sequence <= tab.ack) return;
        tab.ack = v.sequence;
        if (tab.sequence - tab.ack < 8) {
          if (!tab.ended && tab.pending.length < 65536) wakeTerminalPump(tab);
          if (!tab.timer) tab.timer = setTimeout(() => flush(id, tab), 0);
        }
        return;
      }
      if (v.type === "files-open") {
        reserve(id); const attempt = {}; opening.set(id, attempt); const captured = epoch;
        try {
          const cwd = await resolveDirectory(v);
          if (!cwd || disposed || captured !== epoch || opening.get(id) !== attempt) return undefined;
          const root = await realpath(cwd);
          if (disposed || captured !== epoch || opening.get(id) !== attempt) return undefined;
          tabs.set(id, { kind: "files", root });
          return { rootName: basename(root) || root, cwd: root };
        } finally { if (opening.get(id) === attempt) opening.delete(id); }
      }
      if (v.type === "files-list") {
        const tab = requireFiles(id);
        const rel = v.relativePath === undefined ? "" : v.relativePath;
        if (typeof rel !== "string") throw new Error("Invalid workspace directory path");
        return await listWorkspaceDirectory(tab.root, rel);
      }
      if (v.type === "files-search") {
        const tab = requireFiles(id);
        if (typeof v.query !== "string") throw new Error("Invalid workspace search query");
        const limit = v.limit;
        if (limit !== undefined && (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1)) {
          throw new Error("Invalid workspace search limit");
        }
        return await searchWorkspaceFiles(tab.root, v.query, limit);
      }
      if (v.type === "files-grep") {
        const tab = requireFiles(id);
        if (typeof v.query !== "string") throw new Error("Invalid workspace content search query");
        const limit = v.limit;
        if (limit !== undefined && (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1)) {
          throw new Error("Invalid workspace content search limit");
        }
        return await searchWorkspaceContent(tab.root, v.query, limit);
      }
      if (v.type === "files-read") {
        const tab = requireFiles(id);
        if (typeof v.relativePath !== "string" || v.relativePath.trim().length === 0) throw new Error("Invalid workspace file path");
        return await readWorkspaceFilePreview(tab.root, v.relativePath);
      }
      if (v.type === "files-reveal") {
        const tab = requireFiles(id);
        if (typeof v.relativePath !== "string") throw new Error("Invalid workspace file path");
        if (!options.revealItem) throw new Error("Reveal in file manager is unavailable");
        const { absolute } = await resolveContainedPath(tab.root, v.relativePath);
        options.revealItem(absolute);
        return;
      }
      if (v.type === "files-git-status") {
        const tab = requireFiles(id);
        return await readWorkspaceGitStatus(tab.root, options.environment);
      }
      if (v.type === "files-git-diff") {
        const tab = requireFiles(id);
        if (typeof v.relativePath !== "string" || v.relativePath.trim().length === 0) throw new Error("Invalid git diff path");
        if (v.staged !== undefined && typeof v.staged !== "boolean") throw new Error("Invalid staged flag");
        if (v.untracked !== undefined && typeof v.untracked !== "boolean") throw new Error("Invalid untracked flag");
        return await readWorkspaceGitDiff(tab.root, v.relativePath, v.staged === true, v.untracked === true, options.environment);
      }
      if (v.type === "files-git-stage") {
        const tab = requireFiles(id);
        const paths = v.paths;
        if (paths !== undefined && (!Array.isArray(paths) || !paths.every((item) => typeof item === "string"))) {
          throw new Error("Invalid git paths");
        }
        return await stageWorkspaceGitPaths(tab.root, paths as readonly string[] | undefined, options.environment);
      }
      if (v.type === "files-git-unstage") {
        const tab = requireFiles(id);
        const paths = v.paths;
        if (paths !== undefined && (!Array.isArray(paths) || !paths.every((item) => typeof item === "string"))) {
          throw new Error("Invalid git paths");
        }
        return await unstageWorkspaceGitPaths(tab.root, paths as readonly string[] | undefined, options.environment);
      }
      if (v.type === "files-git-discard") {
        const tab = requireFiles(id);
        const paths = v.paths;
        if (!Array.isArray(paths) || paths.length === 0 || !paths.every((item) => typeof item === "string")) {
          throw new Error("Invalid git paths");
        }
        return await discardWorkspaceGitPaths(tab.root, paths as readonly string[], options.environment);
      }
      if (v.type === "files-git-commit") {
        const tab = requireFiles(id);
        if (typeof v.message !== "string") throw new Error("Invalid commit message");
        return await commitWorkspaceGitChanges(tab.root, v.message, options.environment);
      }
      throw new Error("Unknown tool request");
    },
    reset,
    dispose() {
      reset(); disposed = true;
      for (const session of attachedSessions) {
        const policy = configuredWorkbenchSessions.get(session);
        if (policy?.allowed === allowed) policy.allowed = () => false;
      }
      attachedSessions.clear();
    },
  };
}
