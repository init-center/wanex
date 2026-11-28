import { mkdir, readFile, writeFile, cp } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { buildTerminalFrame } from "../../scripts/terminal-frame.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const out = resolve(root, process.argv[2] || "target/1921-lunar/native"); await mkdir(join(out, "cwd"), { recursive: true }); await mkdir(join(out, "home"), { recursive: true });
for (const file of ["app.js", "app.css", "fixture.json", "assistants.json", "resources.json", "md.bytes", "html.bytes"]) await cp(join(resolve(root, process.argv[3] || join(out, "../browser")), file), join(out, file));
await buildNode({ cwd: root, entry: { main: join(root, "apps/desktop/acceptance/lunar/native-main.ts") }, outDir: out, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"] });
await cp(join(root, "target/distribution/desktop/staging-app/preload.cjs"), join(out, "preload.cjs"));
await buildTerminalFrame(root, out);
await writeFile(join(out, "package.json"), JSON.stringify({ name: "wanex-lunar-acceptance", main: "main.cjs", private: true }));
const require = createRequire(new URL("../../package.json", import.meta.url)); const { _electron } = require("@playwright/test");
const fixture = createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(`<!doctype html><html><head><title>${req.url === "/b" ? "Second page" : "Design reference"}</title></head><body><h1>Browser fixture</h1><p>Verified public page text.</p><a href="/b">Next page</a><script>document.body.dataset.node = typeof require; document.body.dataset.bridge = typeof wanexWorkbench;</script></body></html>`);
});
await new Promise(done => fixture.listen(0, "127.0.0.1", done)); const browserUrl = `http://127.0.0.1:${fixture.address().port}`;
const serviceBin = process.env.WANEX_SYSTEM_SERVICE_BIN ?? join(root, `target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`);
const env = { ...process.env, WANEX_LUNAR_FIXTURE: out, WANEX_SYSTEM_SERVICE_BIN: serviceBin, HOME: join(out, "home"), ZDOTDIR: join(out, "home") }; delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [out], env });
let shellPid;
try {
  const page = await app.firstWindow(); const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.locator('[data-ui-composer] textarea').waitFor();
  const chromeGeometry = await page.locator('[data-ui-topbar]').evaluate(node => {
    const center = element => { const box = element.getBoundingClientRect(); return box.top + box.height / 2; };
    return { header: center(node), sidebar: center(node.querySelector('[data-ui-action="toggle-sidebar"]')), title: center(node.querySelector('h1')), panel: center(node.querySelector('[data-ui-action="open-results"]')) };
  });
  const nativePosition = await app.evaluate(() => process.platform === "darwin" ? globalThis.__lunarAcceptance.window.getWindowButtonPosition() : null);
  for (const value of Object.values(chromeGeometry)) assert.equal(value, 34);
  if (process.platform === "darwin") assert.deepEqual(nativePosition, { x: 20, y: 27 });
  await writeFile(join(out, "chrome-geometry.json"), JSON.stringify({ chromeGeometry, nativePosition, nativePixelsVerified: false }, null, 2));
  await page.locator('[data-ui-action="open-results"]').click();
  const newTab = () => page.getByRole("button", { name: "新建工具标签", exact: true });
  await newTab().click(); await page.getByRole("menuitem", { name: "浏览器", exact: true }).click();
  const address = page.getByRole("textbox", { name: "地址", exact: true }); await address.fill(browserUrl); await address.press("Enter");
  await page.waitForFunction(() => document.querySelector('[data-ui-workbench] [role="tab"][aria-selected="true"]')?.textContent?.includes("Design reference"));
  await page.waitForFunction(() => document.querySelector('[data-ui-browser-viewport]')?.getBoundingClientRect().width > 300);
  await app.evaluate(async () => {
    const window = globalThis.__lunarAcceptance.window;
    const child = window.contentView.children.find(view => view.webContents);
    const deadline = Date.now() + 5000;
    while ((!child.getVisible() || child.getBounds().width <= 300) && Date.now() < deadline) await new Promise(done => setTimeout(done, 20));
    if (!child.getVisible() || child.getBounds().width <= 300) throw new Error("Browser view did not appear in its viewport");
  });
  await writeFile(join(out, "bounds-diagnostic.json"), JSON.stringify(await page.evaluate(() => ({ viewport: [...document.querySelectorAll('[data-ui-browser-viewport]')].map(n => ({ bounds: n.getBoundingClientRect().toJSON(), display: getComputedStyle(n).display })), blockers: [...document.querySelectorAll('dialog[open], [role="alertdialog"], [role="dialog"]:not([data-ui-workbench]), [role="menu"][data-open]')].map(n => n.outerHTML.slice(0, 500)), window: { width: innerWidth, height: innerHeight }, panel: document.querySelector('[data-ui-workbench]')?.outerHTML.slice(0, 1500) })), null, 2));
  const browserEvidence = await app.evaluate(async ({ webContents }) => {
    const state = globalThis.__lunarAcceptance;
    const child = state.window.contentView.children.find(view => view.webContents);
    return { visible: child.getVisible(), bounds: child.getBounds(), prefs: child.webContents.getLastWebPreferences(), isolation: await child.webContents.executeJavaScript('({node:document.body.dataset.node,bridge:document.body.dataset.bridge})'), screenshot: (await child.webContents.capturePage()).toPNG().toString("base64") };
  });
  assert.ok(browserEvidence.bounds.width > 300); assert.equal(browserEvidence.visible, true); assert.equal(browserEvidence.prefs.disableDialogs, true); assert.equal(browserEvidence.prefs.sandbox, true); assert.equal(browserEvidence.prefs.nodeIntegration, false); assert.equal(browserEvidence.prefs.preload, undefined);
  assert.deepEqual(browserEvidence.isolation, { node: "undefined", bridge: "undefined" }); await writeFile(join(out, "browser-page.png"), Buffer.from(browserEvidence.screenshot, "base64"));
  const checkBrowser = async visible => {
    await app.evaluate(async (_, visible) => {
      const child = globalThis.__lunarAcceptance.window.contentView.children.find(view => view.webContents);
      const deadline = Date.now() + 5000;
      while (child.getVisible() !== visible && Date.now() < deadline) await new Promise(done => setTimeout(done, 20));
      if (child.getVisible() !== visible) throw new Error(`Browser visibility did not become ${visible}`);
    }, visible);
  };
  await newTab().click(); await checkBrowser(false); await page.keyboard.press("Escape"); await checkBrowser(true);
  await page.getByRole("tab", { name: "成果", exact: true }).click(); await checkBrowser(false);
  await page.getByRole("tab", { name: "Design reference", exact: true }).click(); await checkBrowser(true);
  await page.locator('[data-ui-close-workbench]').click(); await checkBrowser(false);
  await page.locator('[data-ui-action="open-results"]').click(); await checkBrowser(true);
  await page.evaluate(async () => {
    const owners = [document.querySelector('[data-ui-layout]'), document.querySelector('[data-ui-workbench]')];
    await Promise.all(owners.flatMap(node => node.getAnimations()).map(animation => animation.finished.catch(() => {})));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  const reopenedBounds = await page.locator('[data-ui-browser-viewport]').evaluate(node => {
    const box = node.getBoundingClientRect();
    return { x: Math.ceil(box.left), y: Math.ceil(box.top), width: Math.min(Math.floor(box.width), innerWidth - Math.ceil(box.left)), height: Math.min(Math.floor(box.height), innerHeight - Math.ceil(box.top)) };
  });
  const actualBounds = await app.evaluate(() => globalThis.__lunarAcceptance.window.contentView.children.find(view => view.webContents).getBounds());
  assert.deepEqual(actualBounds, reopenedBounds, 'native page must follow the final animated viewport, not its initial offscreen position');
  await page.locator('[data-ui-action="open-settings"]').click(); await checkBrowser(false);
  await page.locator('[data-ui-action="close-settings"]').click(); await checkBrowser(true);
  await page.getByRole("button", { name: "加入对话", exact: true }).click(); await page.waitForFunction(() => document.querySelector('[data-ui-composer] textarea')?.value.includes("Verified public page text."));
  await page.screenshot({ path: join(out, "browser-panel.png") });
  await newTab().click(); await page.getByRole("menuitem", { name: "终端", exact: true }).click();
  await page.getByRole("button", { name: "选择工作目录", exact: true }).click();
  await page.locator(".workbench-terminal-cwd").waitFor();
  await page.evaluate(() => {
    window.__lunarOutput = "";
    window.__lunarUnsubscribe = window.wanexWorkbench.subscribe(event => { if (event.kind === "output") { window.__lunarOutput += event.data; window.__lunarTerminalId = event.id; } });
  });
  const frames = page.frames().filter(frame => frame.url().includes("terminal.html")); assert.equal(frames.length, 1);
  const frame = frames[0];
  await frame.locator('.xterm-helper-textarea').pressSequentially("printf 'LUNAR_READY\\n'; pwd; stty size; printf 'SHELL_PID=%s\\n' $$", { delay: 1 });
  await frame.locator('.xterm-helper-textarea').press("Enter");
  await page.waitForFunction(() => /SHELL_PID=\d+/.test(window.__lunarOutput));
  const observed = await page.evaluate(() => window.__lunarOutput);
  assert.ok(observed.includes("LUNAR_READY")); assert.ok(observed.includes("/cwd"));
  assert.match(observed, /\d+ +\d+/); assert.equal(/\r\n24 80\r\n/.test(observed), false, "terminal remained at its default size instead of fitting the panel");
  shellPid = Number(observed.match(/SHELL_PID=(\d+)/)[1]);
  const terminalId = await page.evaluate(() => window.__lunarTerminalId);
  await page.screenshot({ path: join(out, "terminal-panel.png") });
  assert.deepEqual(errors, []);
  const effects = await app.evaluate(() => globalThis.__lunarAcceptance.effects); assert.equal(effects.shown, 0); assert.equal(effects.focused, 0); assert.equal(effects.dialogs, 0);
  await page.locator('[data-ui-close-workbench]').click();
  await checkBrowser(false);
  await page.locator('[data-ui-action="open-results"]').click();
  await page.getByRole("button", { name: "关闭cwd", exact: true }).click();
  await page.waitForTimeout(300);
  let alive = true; try { process.kill(shellPid, 0); } catch (error) { if (error.code === "ESRCH") alive = false; else throw error; }
  assert.equal(alive, false, "closed terminal left its shell running");
  await page.reload(); await page.locator('[data-ui-composer] textarea').waitFor();
  assert.equal(await app.evaluate(() => globalThis.__lunarAcceptance.window.contentView.children.filter(view => view.webContents).length), 0, "reload left a browser view alive");
  // Close the window with live tool resources; app quit later repeats disposal.
  await page.evaluate(async () => {
    window.__lunarOutput = "";
    window.wanexWorkbench.subscribe(event => { if (event.kind === "output") window.__lunarOutput += event.data; });
    await window.wanexWorkbench.request({ type: "browser-create", id: "tool_close_browser" });
    await window.wanexWorkbench.request({ type: "terminal-open", id: "tool_close_terminal" });
    await window.wanexWorkbench.request({ type: "terminal-input", id: "tool_close_terminal", data: "printf 'CLOSE_PID=%s\\n' $$\r" });
  });
  await page.waitForFunction(() => /CLOSE_PID=\d+/.test(window.__lunarOutput));
  const closingShellPid = Number((await page.evaluate(() => window.__lunarOutput)).match(/CLOSE_PID=(\d+)/)[1]);
  const windowClose = await app.evaluate(async () => {
    const state = globalThis.__lunarAcceptance;
    const contents = state.window.contentView.children.filter(view => view.webContents).map(view => view.webContents);
    const destroyed = Promise.all(contents.map(wc => new Promise(done => wc.once("destroyed", done))));
    await new Promise(done => { state.window.once("closed", done); state.window.close(); });
    state.dispose(); state.dispose();
    let timeout;
    try {
      await Promise.race([destroyed, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Window close left browser contents alive")), 5000); })]);
    } finally { clearTimeout(timeout); }
    return { destroyed: state.window.isDestroyed(), browserCount: contents.length, browsersDestroyed: contents.every(wc => wc.isDestroyed()) };
  });
  assert.deepEqual(windowClose, { destroyed: true, browserCount: 1, browsersDestroyed: true });
  const deadline = Date.now() + 5000;
  let closingShellAlive = true;
  while (closingShellAlive && Date.now() < deadline) {
    try { process.kill(closingShellPid, 0); } catch (error) { if (error.code === "ESRCH") closingShellAlive = false; else throw error; }
    if (closingShellAlive) await new Promise(done => setTimeout(done, 25));
  }
  assert.equal(closingShellAlive, false, "closed window left its terminal shell running");
  await writeFile(join(out, "evidence.json"), JSON.stringify({ effects, browser: { ...browserEvidence, screenshot: undefined }, terminalId, output: observed, errors, windowClose, closingShellAlive }, null, 2));
} finally { await app.close(); await new Promise(done => fixture.close(done)); }
