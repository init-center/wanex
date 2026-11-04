#!/usr/bin/env node
import { prepareAcceptancePage } from "../apps/desktop/acceptance/session.mjs";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdtemp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { chromium, expect } = createRequire(join(root, "apps/desktop/package.json"))("@playwright/test");
const evidenceRoot = join(root, "target/desktop-dev-proof");
await mkdir(evidenceRoot, { recursive: true });
const output = await mkdtemp(join(evidenceRoot, "run-")), profile = join(output, "profile");
const paths = Object.fromEntries(Object.entries({ main: "apps/desktop/src/main.ts", preload: "apps/desktop/src/preload.ts", component: "packages/assistant-ui/src/ui/composer/context-chip.tsx", css: "apps/desktop/src/renderer/styles.css" }).map(([key, path]) => [key, join(root, path)]));
const sources = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, await readFile(path, "utf8")])));
const child = spawn(process.execPath, [join(root, "apps/desktop/scripts/dev.mjs")], { cwd: root, env: { ...process.env, WANEX_DESKTOP_DEV_PORT: "0", WANEX_DESKTOP_DEV_USER_DATA: profile, WANEX_DESKTOP_ACCEPTANCE_MODE: "background", WANEX_DESKTOP_DEV_INSPECT: "1" }, stdio: ["ignore", "pipe", "pipe"] });
let stdout = "", stderr = "", browser, page;
let interrupted = false;
child.stdout.on("data", data => { stdout += data; });
child.stderr.on("data", data => { stderr += data; });
const exited = new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
const interrupt = () => { interrupted = true; child.kill("SIGTERM"); void browser?.close(); };
process.once("SIGINT", interrupt); process.once("SIGTERM", interrupt);
async function edit(key, source) {
  if (interrupted) throw new Error("Desktop development proof interrupted");
  await writeFile(paths[key], source);
}
const pids = () => [...stdout.matchAll(/Launched Electron (\d+)/g)].map(match => Number(match[1]));
const urls = () => [...stdout.matchAll(/Wanex desktop development: (http:\/\/127\.0\.0\.1:\d+\/)/g)].map(match => match[1]);
const nativePids = new Set(), pageErrors = [];
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
function collectChildren(pid) {
  const rows = execFileSync("ps", ["-Ao", "pid=,ppid=,args="], { encoding: "utf8" }).split("\n").map(line => /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line)).filter(Boolean);
  for (const row of rows) if (Number(row[2]) === pid && row[3].includes("wanex-system-service")) nativePids.add(Number(row[1]));
}
async function connect(generation) {
  await expect.poll(() => urls().length, { timeout: 30000 }).toBe(generation);
  const port = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  page = browser.contexts()[0].pages()[0];
  await prepareAcceptancePage(page);
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => pageErrors.push(error.message));
  await expect(page.locator("[data-ui-assistant-shell]")).toBeVisible();
  await expect(page.locator("[data-ui-action=close-settings]")).toBeVisible();
  await page.locator("[data-ui-action=close-settings]").click();
  await expect(page.locator("[data-ui-composer] textarea")).toBeVisible();
  const bridge = await page.evaluate(async () => ({ require: typeof window.require, profiles: await window.wanexServer.listProfiles(), locale: (await window.wanexLocalization.readState()).locale }));
  assert.equal(bridge.require, "undefined"); assert.deepEqual(bridge.profiles, []);
  assert.ok(["en", "zh-CN"].includes(bridge.locale));
  collectChildren(pids().at(-1));
}
async function stop() {
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  let timer;
  try {
    const result = await Promise.race([exited, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Desktop development did not shut down")), 15000); })]);
    assert.equal(result.code, 0);
  } finally { clearTimeout(timer); }
}
let passed = false;
try {
  await connect(1);
  const composer = page.locator("[data-ui-composer] textarea");
  await composer.fill("Desktop HMR preserves this draft");
  await composer.focus();
  await page.evaluate(() => { window.desktopDocumentIdentity = "preserved"; });
  for (const phase of ["first", "second"]) {
    await edit("component", sources.component.replace("<button ref={ref}", `<button data-desktop-dev-proof="${phase}" ref={ref}`));
    await expect(page.locator(`[data-desktop-dev-proof="${phase}"]`).first()).toBeVisible();
    await expect(composer).toHaveValue("Desktop HMR preserves this draft");
    await expect(composer).toBeFocused();
    assert.equal(await page.evaluate(() => window.desktopDocumentIdentity), "preserved");
  }
  await edit("css", `${sources.css}\nhtml { --desktop-dev-proof: css-updated; }\n`);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--desktop-dev-proof").trim())).toBe("css-updated");
  await expect(composer).toHaveValue("Desktop HMR preserves this draft");
  assert.equal(pids().length, 1);
  await page.screenshot({ path: join(output, "desktop-hmr.png") });
  // A compile error must leave the last working generation alive.
  await edit("main", `${sources.main}\nconst desktopDevelopmentBroken = ;\n`);
  await expect.poll(() => stderr.includes("[desktop-dev] Build failed"), { timeout: 30000 }).toBe(true);
  assert.equal(pids().length, 1);
  await expect(composer).toHaveValue("Desktop HMR preserves this draft");
  assert.equal(alive(pids()[0]), true);
  await browser.close(); browser = undefined;
  await edit("main", `${sources.main}\nconsole.log("desktop-development-main-updated");\n`);
  await connect(2);
  assert.equal(alive(pids()[0]), false);
  await expect.poll(() => stdout.includes("desktop-development-main-updated")).toBe(true);
  await browser.close(); browser = undefined;
  await edit("preload", `${sources.preload}\ncontextBridge.exposeInMainWorld("wanexDesktopDevelopmentProof", Object.freeze({revision: "updated"}));\n`);
  await connect(3);
  assert.deepEqual(await page.evaluate(() => window.wanexDesktopDevelopmentProof), { revision: "updated" });
  assert.equal(alive(pids()[1]), false);
  await page.screenshot({ path: join(output, "desktop-restarted.png") });
  // Navigation remains confined to the owned development origin.
  const origin = page.url();
  await page.evaluate(() => { const link = document.createElement("a"); link.href = "http://127.0.0.1:9/foreign"; link.textContent = "foreign navigation"; link.id = "foreign-navigation"; document.body.append(link); });
  // Electron intentionally cancels this navigation; there is no navigation
  // completion for Playwright to await after the actual click.
  await page.locator("#foreign-navigation").click({ noWaitAfter: true });
  assert.equal(page.url(), origin);
  assert.deepEqual(await page.evaluate(() => window.wanexServer.listProfiles()), []);
  assert.deepEqual(pageErrors, []);
  passed = true;
} finally {
  try { await browser?.close(); }
  finally {
    try { await stop(); }
    finally {
      for (const [key, path] of Object.entries(paths)) await writeFile(path, sources[key]);
      await writeFile(join(output, "stdout.log"), stdout); await writeFile(join(output, "stderr.log"), stderr);
      process.off("SIGINT", interrupt); process.off("SIGTERM", interrupt);
    }
  }
}
for (const pid of [...pids(), ...nativePids]) assert.equal(alive(pid), false, `Owned process ${pid} remains`);
for (const url of urls()) await assert.rejects(fetch(url, { signal: AbortSignal.timeout(1000) }));
for (const [key, path] of Object.entries(paths)) assert.equal(await readFile(path, "utf8"), sources[key]);
await writeFile(join(output, "result.json"), JSON.stringify({ passed, desktopUI: true, componentHMR: true, cssHMR: true, stateAndFocusPreserved: true, compileErrorRecovery: true, mainRestart: true, preloadRestart: true, nativeIpc: true, foreignNavigationDenied: true, closedProcesses: [...pids(), ...nativePids], closedOrigins: urls(), pageErrors }, null, 2));
console.log(JSON.stringify({ passed, output }));
