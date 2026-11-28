import { app, BrowserWindow } from "electron";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { installWorkbenchIpc } from "../../src/workbench/ipc.js";
import { resolveWanexDesktopWindowChrome } from "../../src/window-policy.js";
import { sendHtml, sendJavascript, sendCss, sendTerminalDocument, sendTerminalCss, sendDiagramScript } from "../../../assistant-host/src/web-host/response.js";
const fixtureRoot = process.env.WANEX_LUNAR_FIXTURE!;
app.setPath("userData", join(fixtureRoot, "profile"));
if (process.platform === "darwin") app.setActivationPolicy("accessory");
const effects = { shown: 0, focused: 0, dialogs: 0, requests: [] as string[] };
const chrome = resolveWanexDesktopWindowChrome(process.platform);
const server = createServer(async (req, res) => {
  effects.requests.push(req.url ?? "");
  if (req.url === "/resources.json") { res.setHeader("content-type", "application/json"); res.end(await readFile(join(fixtureRoot, "resources.json"))); }
  else if (req.url === "/bytes/md" || req.url === "/bytes/html") { res.setHeader("content-type", "text/plain"); res.end(await readFile(join(fixtureRoot, `${req.url.slice(7)}.bytes`))); }
  else if (req.url === "/assistants.json") { res.setHeader("content-type", "application/json"); res.end(await readFile(join(fixtureRoot, "assistants.json"))); }
  else if (req.url === "/fixture.json") { res.setHeader("content-type", "application/json"); res.end(await readFile(join(fixtureRoot, "fixture.json"))); }
  else if (req.url === "/app.js") sendJavascript(res, await readFile(join(fixtureRoot, "app.js"), "utf8"));
  else if (req.url === "/app.css") sendCss(res, await readFile(join(fixtureRoot, "app.css"), "utf8"));
  else if (req.url === "/assets/terminal.html") sendTerminalDocument(res);
  else if (req.url === "/assets/terminal.js") sendDiagramScript(res, await readFile(join(fixtureRoot, "terminal.js"), "utf8"));
  else if (req.url === "/assets/terminal.css") sendTerminalCss(res, await readFile(join(fixtureRoot, "terminal.css"), "utf8"));
  else sendHtml(res, `<!doctype html><html lang="zh-CN" data-window-chrome="${chrome.documentChrome}"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>`);
});
async function start() {
await app.whenReady();
await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
const address = server.address(); if (!address || typeof address === "string") throw new Error("No app address");
const origin = `http://127.0.0.1:${address.port}`;
const window = new BrowserWindow({ width: 1440, height: 960, show: false, focusable: false, skipTaskbar: true,
  ...(chrome.titleBarStyle ? { titleBarStyle: chrome.titleBarStyle } : {}),
  ...(chrome.trafficLightPosition ? { trafficLightPosition: chrome.trafficLightPosition } : {}),
  webPreferences: { preload: join(fixtureRoot, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false } });
window.on("show", () => effects.shown++); window.on("focus", () => effects.focused++);
const dispose = installWorkbenchIpc(window, origin, {
  environment: process.env,
  ...(process.env.WANEX_SYSTEM_SERVICE_BIN ? { serviceBin: process.env.WANEX_SYSTEM_SERVICE_BIN } : {}),
  canOpenNativeDialog: false,
  chooseDirectory: async () => join(fixtureRoot, "cwd"),
});
Object.assign(globalThis, { __lunarAcceptance: { window, effects, origin, dispose } });
app.on("before-quit", () => { dispose(); server.close(); });
await window.loadURL(origin);
}
void start().catch(error => { console.error(error); app.exit(1); });
