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
const output = resolve(process.argv[2] ?? "target/context-motion/browser");
const assets = await mkdtemp(join(tmpdir(), "wanex-context-motion-"));
await mkdir(output, { recursive: true });
let browser, server, active;
const evidence = [];
async function expectPercent(trigger, value) {
  await expect.poll(async () => Number(await trigger.locator("[data-ui-context-moon]").getAttribute("data-ui-context-moon"))).toBeCloseTo(value, 6);
}
try {
  const graph = await buildBrowser({
    root: resolve(here, "../../../../packages/assistant-ui"),
    entry: join(here, "fixture.tsx"), outDir: assets,
  });
  assert.deepEqual(graph.renderedModules.filter(path => /\/node_modules\/(?:motion|motion-dom|motion-utils|framer-motion)\//.test(path)), []);
  const script = await readFile(join(assets, "app.js"), "utf8");
  const css = await readFile(join(assets, "app.css"), "utf8");
  server = createServer((request, response) => {
    if (request.url === "/app.js") return sendJavascript(response, script);
    if (request.url === "/app.css") return sendCss(response, css);
    sendHtml(response, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const width of [1440, 768, 390]) for (const theme of ["light", "dark"]) {
    const locale = theme === "light" ? "en" : "zh-CN";
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, reducedMotion: "no-preference", recordVideo: { dir: output } });
    const page = await context.newPage();
    active = page;
    const errors = [], external = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (!request.url().startsWith("http://127.0.0.1:")) external.push(request.url()); });
    await page.addInitScript(() => {
      window.contextViolations = [];
      document.addEventListener("securitypolicyviolation", event => window.contextViolations.push(event.effectiveDirective));
    });
    const response = await page.goto(`http://127.0.0.1:${server.address().port}/?theme=${theme}&locale=${locale}`);
    assert.match(response.headers()["content-security-policy"], /style-src 'self'/);
    const trigger = page.locator('[data-ui-statistics-trigger="context"]');
    const ring = trigger.locator("circle").last();
    assert.equal(await ring.evaluate(node => node.getAnimations().length), 0, "Initial context has no fake countdown");
    await trigger.focus();
    await page.keyboard.press("Enter");
    const popup = page.locator("[data-ui-statistics-details]");
    const messages = popup.locator('[data-ui-context-segment="messages"]');
    await expect(popup).toBeVisible();
    await expect(trigger).toBeFocused();
    await expect(popup).not.toHaveAttribute("data-starting-style");
    await expect(popup).toHaveCSS("transform", "none");
    const compress = popup.locator("[data-ui-compact-context]");
    await expect(compress).toBeEnabled();
    const buttonBefore = await compress.boundingBox();
    const barBefore = await popup.locator("[data-ui-context-composition]").boundingBox();
    assert(Math.abs(buttonBefore.y + buttonBefore.height / 2 - barBefore.y - barBefore.height / 2) < 1);
    assert(barBefore.x + barBefore.width < buttonBefore.x);
    if (width === 390) assert(buttonBefore.height >= 44 && buttonBefore.width >= 44);
    await page.screenshot({ path: join(output, `${width}-${theme}-manual-ready.png`) });
    const box = await popup.boundingBox();
    const composerBox = await page.locator(".context-fixture-composer").boundingBox();
    const before = await messages.evaluate(node => node.getBoundingClientRect().width);
    const fixed = await popup.locator('[data-ui-context-segment="system"], [data-ui-context-segment="tools"]').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
    await page.evaluate(() => { window.contextRing = document.querySelector("[data-ui-context-moon]"); window.contextPopup = document.querySelector("[data-ui-statistics-details]"); window.dispatchEvent(new CustomEvent("fixture-context", { detail: "reduce" })); });
    await expectPercent(trigger, 7.67);
    assert(await page.evaluate(() => window.contextRing === document.querySelector("[data-ui-context-moon]") && window.contextPopup === document.querySelector("[data-ui-statistics-details]")));
    await page.waitForFunction(() => document.querySelector('[data-ui-context-segment="messages"]').getAnimations().length > 0);
    const frames = [];
    for (const time of [0, 130, 325, 650]) {
      await page.evaluate(time => {
        for (const animation of document.querySelector("[data-ui-context-moon]").getAnimations({ subtree: true }).concat(document.querySelector("[data-ui-context-composition]").getAnimations({ subtree: true }))) { animation.pause(); animation.currentTime = time; }
      }, time);
      const frame = await messages.evaluate(node => ({ width: node.getBoundingClientRect().width, gap: parseFloat(getComputedStyle(node.firstElementChild).gap), ringOffset: 100 - 100 * parseFloat(getComputedStyle(document.querySelector("[data-ui-context-moon] [data-ui-moon]")).getPropertyValue("--wanex-lunar-phase")) }));
      assert(frame.width <= before + .1 && frame.width > 0);
      assert(frame.gap >= 0 && frame.gap <= 2.01);
      if (frames.length) { assert(frame.width <= frames.at(-1).width + .1); assert(frame.ringOffset >= frames.at(-1).ringOffset - .01); }
      frames.push({ time, ...frame });
      assert.deepEqual(await popup.boundingBox(), box, "Compaction does not shift the popup");
      assert.deepEqual(await page.locator(".context-fixture-composer").boundingBox(), composerBox);
      if (width === 1440 || time === 650) await page.screenshot({ path: join(output, `${width}-${theme}-${time}.png`) });
    }
    assert(frames[1].width < frames[0].width && frames[1].width > frames.at(-1).width);
    assert(Math.abs(frames.at(-1).ringOffset - 92.33) < .01);
    assert(frames.at(-1).width < before / 10);
    assert.deepEqual(await popup.locator('[data-ui-context-segment="system"], [data-ui-context-segment="tools"]').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width)), fixed);
    await page.evaluate(() => {
      for (const node of [document.querySelector("[data-ui-context-moon]"), document.querySelector("[data-ui-context-composition]")]) for (const animation of node.getAnimations({ subtree: true })) animation.finish();
    });
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);
    await expect(trigger).toBeFocused();
    if (width === 390) await trigger.tap(); else await trigger.click();
    await expect(popup).toBeVisible();
    assert.equal(await messages.evaluate(node => node.getAnimations({ subtree: true }).length), 0, "Reopening never replays a historical compression");
    // Interrupted reductions/growth must settle at the newest value, retaining the reader.
    for (const state of ["grow", "reduce", "reset", "reduce"]) {
      await page.evaluate(state => window.dispatchEvent(new CustomEvent("fixture-context", { detail: state })), state);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
    await expectPercent(trigger, 7.67);
    await expect.poll(async () => Number.parseFloat(await ring.evaluate(node => getComputedStyle(node).strokeDashoffset))).toBeCloseTo(92.33, 2);
    await expect.poll(() => messages.evaluate(node => node.getAnimations({ subtree: true }).filter(animation => animation.playState !== "finished").length)).toBe(0);
    assert.equal(await popup.count(), 1);
    // Controlled visibility events exercise cancellation without touching the OS desktop.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-context", { detail: "reset" })));
    await expectPercent(trigger, 60.41);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-context", { detail: "reduce" })));
    await expect.poll(() => messages.evaluate(node => node.firstElementChild.getAnimations().length)).toBe(1);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await messages.evaluate(node => node.firstElementChild.getAnimations().length), 0);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await messages.evaluate(node => node.firstElementChild.getAnimations().length), 0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-context", { detail: "reset" })));
    await expectPercent(trigger, 60.41);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-context", { detail: "reduce" })));
    await expectPercent(trigger, 7.67);
    assert.equal(await messages.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
    assert.equal(await ring.evaluate(node => node.getAnimations().length), 0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // The production control invokes its Client action; only confirmed success updates usage.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-context", { detail: "reset" })));
    await expectPercent(trigger, 60.41);
    await expect.poll(() => messages.evaluate(node => node.getAnimations().filter(animation => animation.playState === "running").length)).toBe(0);
    await expect(compress).toBeEnabled();
    await compress.focus();
    await page.keyboard.press("Enter");
    await expect(compress).toBeDisabled();
    await expect(compress).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("main")).toHaveAttribute("data-manual-starts", "1");
    const pendingButton = await compress.boundingBox();
    assert.equal(pendingButton.width, buttonBefore.width, "Processing text keeps its reserved width");
    await expectPercent(trigger, 60.41);
    await page.screenshot({ path: join(output, `${width}-${theme}-manual-running.png`) });
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("fixture-context", { detail: "read-failure" }));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(compress).toHaveAttribute("aria-label", locale === "en" ? "Retry" : "重试");
    await expect(compress).toBeEnabled();
    if (width === 390) await compress.tap(); else await compress.click();
    await expect(compress).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("main")).toHaveAttribute("data-manual-starts", "1");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-context", { detail: "complete" })));
    await expectPercent(trigger, 7.67);
    await expect(page.locator("main")).toHaveAttribute("data-manual-refreshes", "1");
    await expect(compress).toHaveAttribute("aria-busy", "false");
    await expect(compress).toBeDisabled();
    await expect(compress).toHaveAccessibleDescription(locale === "en" ? "No older conversation to compress." : "暂无可压缩的早期对话。");
    await expect(popup.getByRole("status")).toHaveCount(0);
    await expect(popup.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Draft" })).toHaveValue("Keep this draft while the context changes.");
    await expect.poll(() => messages.evaluate(node => node.getAnimations().filter(animation => animation.playState === "running").length)).toBe(0);
    await page.screenshot({ path: join(output, `${width}-${theme}-manual-complete.png`) });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-context", { detail: "capacity" })));
    await expectPercent(trigger, 3.835);
    assert.equal(await ring.evaluate(node => node.getAnimations().length), 0, "Model capacity changes reset the visual baseline");
    assert.equal(await messages.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-context", { detail: "session" })));
    await expect(popup).toHaveCount(0);
    await expect(trigger).toHaveCount(1);
    assert.equal(await ring.evaluate(node => node.getAnimations().length), 0, "Sessions never animate each other's data");
    await expect(page.getByRole("textbox", { name: "Draft" })).toHaveValue("Keep this draft while the context changes.");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(await page.evaluate(() => window.contextViolations), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    evidence.push({ width, theme, locale, touch: width === 390, frames, fixedLayout: true, reducedMotion: true, interruptedUpdates: true, controlledVisibilityCancellation: true, scopedIdentity: true, manualControl: true, fixedProcessingWidth: true, completionRefresh: true });
    await context.close();
  }
  await writeFile(join(output, "result.json"), JSON.stringify({ passed: true, evidence }, null, 2));
  console.log(JSON.stringify({ passed: true, output, cases: evidence.length }));
} catch (error) {
  if (active && !active.isClosed()) { await active.screenshot({ path: join(output, "failure.png") }); await writeFile(join(output, "failure.html"), await active.content()); }
  throw error;
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(assets, { recursive: true, force: true });
}
