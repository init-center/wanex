import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
import { sendHtml, sendCss, sendJavascript } from "../../../assistant-host/src/web-host/response.ts";

const here = dirname(fileURLToPath(import.meta.url));
const output = resolve(process.argv[2] ?? "target/1974-statistics-refresh/browser");
const snapshots = await readFile(resolve(process.argv[3] ?? "target/1974-statistics-refresh/snapshots.json"), "utf8");
const data = JSON.parse(snapshots);
assert.equal(data.controlledProviderRequests, 2);
assert.deepEqual(data.snapshots.initial.statistics, data.snapshots.cached.statistics);
assert.deepEqual(data.snapshots.initial.statistics, data.snapshots.current.statistics);
assert.deepEqual(data.snapshots.initial.statistics, data.snapshots.failed.statistics);
assert.notDeepEqual(data.snapshots.initial.statistics, data.snapshots.completed.statistics);
const assets = await mkdtemp(join(tmpdir(), "wanex-statistics-refresh-"));
await mkdir(output, { recursive: true });
let browser, server, active;
const evidence = [];
try {
  await buildBrowser({ root: resolve(here, "../../../../packages/assistant-ui"), entry: join(here, "fixture.tsx"), outDir: assets });
  const script = await readFile(join(assets, "app.js"), "utf8"), css = await readFile(join(assets, "app.css"), "utf8");
  server = createServer((request, response) => {
    if (request.url === "/app.js") return sendJavascript(response, script);
    if (request.url === "/app.css") return sendCss(response, css);
    if (request.url === "/snapshots.json") { response.setHeader("content-type", "application/json"); return response.end(snapshots); }
    sendHtml(response, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const width of [1440, 768, 390]) for (const theme of ["light", "dark"]) {
    const locale = theme === "light" ? "en" : "zh-CN";
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, reducedMotion: "reduce" });
    const page = await context.newPage(); active = page; page.setDefaultTimeout(10000);
    const errors = [], external = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (!request.url().startsWith(origin + "/")) external.push(request.url()); });
    await page.addInitScript(() => {
      window.violations = [];
      document.addEventListener("securitypolicyviolation", event => window.violations.push(event.effectiveDirective));
    });
    const response = await page.goto(`${origin}/?theme=${theme}&locale=${locale}`);
    assert.match(response.headers()["content-security-policy"], /style-src 'self'/);
    const triggers = page.locator('[data-ui-statistics-trigger]');
    await expect(triggers).toHaveCount(3);
    const contextTrigger = page.locator('[data-ui-statistics-trigger="context"]');
    await contextTrigger.focus(); await page.keyboard.press("Enter");
    const popup = page.locator('[data-ui-statistics-details]');
    await expect(popup).toBeVisible();
    const before = await page.evaluate(() => {
      window.savedPopup = document.querySelector('[data-ui-statistics-details]');
      window.savedTriggers = [...document.querySelectorAll('[data-ui-statistics-trigger]')];
      window.savedFocus = document.activeElement;
      return { positions: window.savedTriggers.map(node => node.getBoundingClientRect().x), text: document.querySelector('[data-ui-conversation-statistics]').textContent,
        popup: window.savedPopup.textContent, composer: document.querySelector('textarea').getBoundingClientRect().y };
    });
    for (const name of ["cached", "current", "failed", "cached", "current"]) {
      await page.evaluate(name => window.selectSnapshot(name), name);
      await expect(triggers).toHaveCount(3);
      assert.deepEqual(await page.evaluate(() => ({ positions: [...document.querySelectorAll('[data-ui-statistics-trigger]')].map(node => node.getBoundingClientRect().x),
        text: document.querySelector('[data-ui-conversation-statistics]').textContent, popup: document.querySelector('[data-ui-statistics-details]').textContent,
        composer: document.querySelector('textarea').getBoundingClientRect().y })), before);
      assert(await page.evaluate(() => window.savedPopup === document.querySelector('[data-ui-statistics-details]') &&
        window.savedFocus === document.activeElement && window.savedTriggers.every((node, index) => node === document.querySelectorAll('[data-ui-statistics-trigger]')[index])));
    }
    await page.screenshot({ path: join(output, `${width}-${theme}-pending.png`) });
    for (const name of ["completed", "reopened"]) {
      await page.evaluate(name => window.selectSnapshot(name), name);
      await expect(triggers).toHaveCount(3);
      const percent = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(data.snapshots[name].statistics.contextUsage.inputTokens / 10);
      await expect(popup.locator("h2")).toHaveAttribute("aria-label", locale === "en" ? `Context used ${percent}%` : `上下文已用 ${percent}%`);
      assert(await page.evaluate(() => window.savedPopup === document.querySelector('[data-ui-statistics-details]') && window.savedFocus === document.activeElement));
    }
    await page.screenshot({ path: join(output, `${width}-${theme}-complete.png`) });
    assert.equal(await page.locator("textarea").inputValue(), "Keep my draft");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    assert.deepEqual(await page.evaluate(() => window.violations), []);
    evidence.push({ width, theme, locale, pendingEntryCount: 3, heldGeometry: true, popupAndFocusRetained: true, wholeSnapshotReplacement: true, externalRequests: 0 });
    await context.close();
  }
  await writeFile(join(output, "result.json"), JSON.stringify({ passed: true, evidence }, null, 2));
  console.log(JSON.stringify({ passed: true, output, cases: evidence.length, screenshots: 12 }));
} catch (error) {
  if (active && !active.isClosed()) await active.screenshot({ path: join(output, "failure.png") });
  throw error;
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(assets, { recursive: true, force: true });
}
