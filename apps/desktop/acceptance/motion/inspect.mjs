import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
import { sendHtml, sendCss, sendJavascript } from "../../../assistant-host/src/web-host/response.ts";

const here = dirname(fileURLToPath(import.meta.url));
const assets = await mkdtemp(join(tmpdir(), "wanex-motion-assets-"));
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), "wanex-motion-proof-"));
await mkdir(output, { recursive: true });
const graph = await buildBrowser({ root: resolve(here, "../../../../packages/assistant-ui"), entry: join(here, "fixture.tsx"), outDir: assets });
assert.deepEqual(graph.renderedModules.filter(path => /\/node_modules\/(?:motion|motion-dom|motion-utils|framer-motion)\//.test(path)), []);
const script = await readFile(join(assets, "app.js"), "utf8"), css = await readFile(join(assets, "app.css"), "utf8");
const server = createServer((request, response) => {
  if (request.url === "/app.js") return sendJavascript(response, script);
  if (request.url === "/app.css") return sendCss(response, css);
  sendHtml(response, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const evidence = [];
let activePage;
try {
  for (const width of [1280, 390]) for (const reducedMotion of ["no-preference", "reduce"]) {
    const theme = width === 1280 ? "dark" : "light", locale = width === 1280 ? "zh-CN" : "en";
    const context = await browser.newContext({ viewport: { width, height: 850 }, reducedMotion, recordVideo: { dir: output } });
    const page = await context.newPage();
    activePage = page;
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      window.motionEvents = []; window.motionViolations = []; window.motionInputs = [];
      for (const type of ["pointerdown", "click", "keydown", "focusin"]) document.addEventListener(type, event => {
        window.motionInputs.push({ type, key: event.key, tag: event.target.tagName, label: event.target.getAttribute?.("aria-label"), text: event.target.textContent?.slice(0, 40), expanded: document.querySelector('[data-ui-select="model"]')?.getAttribute("aria-expanded") });
      }, true);
      document.addEventListener("animationstart", event => {
        const style = getComputedStyle(event.target);
        window.motionEvents.push({ name: event.animationName, state: event.target.getAttribute("data-state"), duration: style.animationDuration, pointer: style.pointerEvents });
      });
      document.addEventListener("securitypolicyviolation", event => window.motionViolations.push({ directive: event.effectiveDirective, source: event.sourceFile }));
    });
    const response = await page.goto(`http://127.0.0.1:${server.address().port}/?theme=${theme}&locale=${locale}`);
    assert.match(response.headers()["content-security-policy"], /style-src 'self'/);
    const trigger = page.locator("[data-menu-trigger]");
    // Real keyboard input: close during entry, immediately reopen and select once.
    await trigger.focus(); await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Select" })).toBeFocused();
    await page.waitForFunction(() => window.motionEvents.some(event => event.name.includes("layer-in")));
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-motion-menu]")).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Select" })).toBeFocused();
    await page.keyboard.press("Escape"); await trigger.focus(); await page.keyboard.press("Enter");
    await expect(page.locator("[data-motion-menu]")).toHaveCount(1);
    await expect(page.locator("[data-motion-menu]")).toHaveAttribute("data-state", "open");
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-motion-menu]")).toHaveCount(0);
    await expect(trigger).toBeFocused();
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Enter"); await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
    await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await page.keyboard.press("Enter");
    await expect(page.locator("[data-selections]")).toHaveText("1");
    await expect(page.locator("[data-motion-menu]")).toHaveCount(0);
    await page.locator("[data-confirm-trigger]").click();
    await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.locator("[data-confirm-trigger]")).toBeFocused();
    await expect(page.locator("[data-selections]")).toHaveText("1");
    await page.locator("[data-confirm-trigger]").click();
    await page.keyboard.press("Escape");
    await page.locator("[data-after-model]").focus();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.locator("[data-after-model]")).toBeFocused();
    await page.locator('[data-ui-select="choice"]').click();
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(page.locator('[data-ui-select="choice"]')).toBeFocused();
    const model = page.locator('[data-ui-select="model"]');
    await model.click(); await page.getByRole("combobox", { name: "Search" }).fill("Alpha");
    await page.keyboard.press("Escape"); await expect(model).toBeFocused();
    await model.click(); await page.keyboard.press("Tab");
    await expect(page.locator("[data-after-model]")).toBeFocused();
    await expect(page.getByRole("combobox", { name: "Search" })).toHaveCount(0);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(model).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("[data-after-model]")).toBeFocused();
    await model.click(); await expect(page.getByRole("combobox", { name: "Search" })).toBeFocused();
    await page.keyboard.press("Tab"); await expect(page.locator("[data-after-model]")).toBeFocused();
    await page.locator("[data-motion-details] [data-ui-disclosure-trigger]").click();
    await page.keyboard.press("Tab"); await expect(page.getByRole("button", { name: "Detail action" })).toBeFocused();
    if (width === 390) {
      const drawer = page.locator("[data-motion-drawer]");
      await page.locator("[data-drawer-trigger]").click();
      await expect(drawer).toHaveCSS("visibility", "visible");
      await page.getByRole("button", { name: "Close drawer" }).click();
      // Reopen by keyboard before the closing transition has to finish.
      await page.locator("[data-drawer-trigger]").focus(); await page.keyboard.press("Enter");
      await expect(drawer).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
      await page.getByRole("button", { name: "Close drawer" }).click();
      await expect(drawer).toHaveCSS("visibility", "hidden");
      assert.equal(await drawer.getAttribute("inert"), "");
    }
    const events = await page.evaluate(() => window.motionEvents);
    assert.ok(events.some(event => event.name.includes("layer-in")));
    if (reducedMotion === "no-preference") {
      assert.ok(events.some(event => event.name.includes("fade-out") && event.state === "closed" && event.pointer === "none"));
      assert.ok(events.filter(event => event.state === "closed").every(event => event.pointer === "none"));
      assert.ok(events.some(event => event.name.includes("popup-in")));
    } else assert.ok(events.every(event => parseFloat(event.duration) < .001));
    // Radix's existing injected viewport/scroll-lock sheets can be refused by
    // Host CSP. New motion must neither inject styles nor require a CSP waiver.
    const violations = await page.evaluate(() => window.motionViolations);
    assert.ok(violations.every(event => event.directive === "style-src-elem"));
    assert.deepEqual(errors, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(output, `${width}-${reducedMotion}.png`) });
    evidence.push({ width, theme, locale, reducedMotion, events, violations });
    await context.close();
  }
  await writeFile(join(output, "result.json"), JSON.stringify({ passed: true, evidence }, null, 2));
  console.log(JSON.stringify({ passed: true, output, cases: evidence.length }));
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: join(output, "failure.png") });
    await writeFile(join(output, "failure.html"), await activePage.content());
    console.error(await activePage.evaluate(() => ({ active: document.activeElement?.outerHTML, events: window.motionEvents, inputs: window.motionInputs })));
  }
  throw error;
} finally {
  await browser.close(); await new Promise(resolve => server.close(resolve));
  await rm(assets, { recursive: true, force: true });
}
