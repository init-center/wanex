import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

// Compare against the user-approved HTML itself, including both sides of each breakpoint.
const require = createRequire(new URL("../../package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const fixture = resolve(process.argv[2]);
const out = resolve(process.argv[3]);
const reference = "/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html";
await mkdir(out, { recursive: true });
const csp = "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'";
const server = createServer(async (request, response) => {
  const path = request.url.slice(1);
  if (["app.js", "app.css", "fixture.json", "assistants.json", "resources.json"].includes(path)) {
    response.setHeader("Content-Type", path.endsWith("js") ? "text/javascript" : path.endsWith("css") ? "text/css" : "application/json");
    response.end(await readFile(join(fixture, path))); return;
  }
  response.setHeader("Content-Security-Policy", csp); response.setHeader("Content-Type", "text/html");
  response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const evidence = [], errors = [];
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} vs prototype ${expected}`);
async function settled(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    await Promise.all(document.getAnimations().filter(a => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => {})));
  });
}
try {
  for (const width of process.argv.includes("--touch-only") ? [] : [390, 560, 561, 768, 860, 861, 1180, 1181, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: "reduce" });
    const actual = await context.newPage(), original = await context.newPage();
    actual.on("pageerror", error => errors.push(error.message));
    actual.on("request", request => { if (!request.url().startsWith(url)) errors.push(`External request: ${request.url()}`); });
    await original.goto(`file://${reference}?quiet=1&motion=reduce&mode=light&view=settings&section=appearance`);
    await original.waitForFunction(() => !document.querySelector('[data-booting]'));
    await actual.goto(url); await actual.locator('[data-ui-composer] textarea').waitFor();
    if (width <= 860) await actual.locator('[data-ui-action="open-conversations"]').click();
    await actual.locator('[data-ui-action="open-settings"]').click();
    const trigger = actual.locator('[data-ui-settings-navigation-open]');
    if (width <= 860) await trigger.click();
    await actual.locator('[data-ui-settings-nav="appearance"]').click();
    await settled(original); await settled(actual);
    const expected = await original.evaluate(() => {
      const box = document.querySelector('.sheet').getBoundingClientRect();
      return { sheetLeft: box.left, sheetRight: box.right, radius: getComputedStyle(document.querySelector('.sheet')).borderTopLeftRadius,
        columns: getComputedStyle(document.querySelector('#settings-page .pick-grid')).gridTemplateColumns.split(' ').length,
        navPosition: getComputedStyle(document.querySelector('.sidebar')).position };
    });
    const observed = await actual.evaluate(() => {
      const sheet = document.querySelector('[data-ui-settings-panel]'), content = sheet.querySelector('[class*="settings-content_"]');
      const header = sheet.querySelector('header'), box = header.getBoundingClientRect();
      return { sheetLeft: box.left, sheetRight: box.right, radius: getComputedStyle(content).borderBottomLeftRadius,
        columns: getComputedStyle(sheet.querySelector('[class*="theme-options"]')).gridTemplateColumns.split(' ').length,
        navPosition: getComputedStyle(sheet.querySelector('nav')).position,
        overflow: document.documentElement.scrollWidth > innerWidth };
    });
    near(observed.sheetLeft, expected.sheetLeft, `${width} settings left`);
    near(observed.sheetRight, expected.sheetRight, `${width} settings right`);
    assert.equal(observed.radius, expected.radius, `${width} sheet radius`);
    assert.equal(observed.columns, expected.columns, `${width} appearance columns`);
    assert.equal(observed.navPosition === "fixed", expected.navPosition === "fixed", `${width} drawer breakpoint`);
    assert.equal(observed.overflow, false);
    await actual.screenshot({ path: join(out, `${width}-settings-production.png`) });
    await original.screenshot({ path: join(out, `${width}-settings-prototype.png`) });
    if (width <= 860) {
      await trigger.focus(); await trigger.press("Enter");
      await actual.locator('[data-ui-settings-nav="appearance"]').waitFor({ state: "visible" });
      await original.locator('.sheet-head [data-action="toggle-sidebar"]').click();
      await settled(original); await settled(actual);
      near(await actual.locator('nav[aria-modal="true"]').evaluate(node => node.getBoundingClientRect().width), await original.locator('.sidebar').evaluate(node => node.getBoundingClientRect().width), `${width} drawer width`);
      for (const [production, prototype, label] of [
        ['[data-ui-action="close-settings"]', '[data-pane="settings"] [data-action="close-settings"]', "drawer back"],
        ['[data-ui-settings-nav="general"]', '[data-section="general"]', "drawer first section"],
      ]) {
        const observed = await actual.locator(production).evaluate(node => node.getBoundingClientRect().toJSON());
        const expected = await original.locator(prototype).evaluate(node => node.getBoundingClientRect().toJSON());
        near(observed.top, expected.top, `${width} ${label} top`);
        near(observed.left, expected.left, `${width} ${label} left`);
        near(observed.right, expected.right, `${width} ${label} right`);
      }
      await actual.screenshot({ path: join(out, `${width}-drawer-production.png`) });
      await original.screenshot({ path: join(out, `${width}-drawer-prototype.png`) });
      await actual.locator('[data-ui-settings-nav="appearance"]').focus();
      await actual.keyboard.press("Escape");
      await writeFile(join(out, `${width}-escape-diagnostic.json`), JSON.stringify(await actual.evaluate(() => ({ active: document.activeElement?.outerHTML.slice(0, 800), navigation: document.querySelector('[data-ui-settings-panel]')?.dataset.uiSettingsNavigation, header: document.querySelector('[data-ui-settings-panel] header')?.outerHTML.slice(0, 800) })), null, 2));
      await actual.waitForFunction(() => document.querySelector('[data-ui-settings-navigation-open]') === document.activeElement);
      assert.equal(await actual.locator('[data-ui-settings-panel]').getAttribute('data-ui-settings-section'), 'appearance');
      await trigger.click();
    }
    await actual.locator('[data-ui-action="close-settings"]').click();
    await actual.locator('[data-ui-action="open-results"]').click();
    await original.goto(`file://${reference}?quiet=1&motion=reduce&mode=light&conv=weather&panel=results`);
    await original.waitForFunction(() => !document.querySelector('[data-booting]'));
    await settled(original); await settled(actual);
    const panel = await actual.locator('[data-ui-workbench]').evaluate(node => { const box = node.getBoundingClientRect(); return { width: box.width, right: box.right, top: box.top, position: getComputedStyle(node).position }; });
    const expectedPanel = await original.locator('.panel-inner').evaluate(node => { const box = node.getBoundingClientRect(); return { width: box.width, right: box.right, top: box.top, position: getComputedStyle(node.parentElement).position }; });
    near(panel.width, expectedPanel.width, `${width} panel width`); near(panel.right, expectedPanel.right, `${width} panel right`); near(panel.top, expectedPanel.top, `${width} panel top`);
    assert.equal(panel.position === "fixed", expectedPanel.position === "fixed", `${width} floating panel breakpoint`);
    await actual.screenshot({ path: join(out, `${width}-panel-production.png`) });
    await original.screenshot({ path: join(out, `${width}-panel-prototype.png`) });
    evidence.push({ width, expected, observed, panel, expectedPanel });
    await context.close();
  }
  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true, isMobile: true });
  const touch = await touchContext.newPage();
  await touch.goto(url); await touch.locator('[data-ui-composer] textarea').waitFor();
  await touch.locator('[data-ui-action="open-conversations"]').click();
  await touch.locator('[data-ui-action="close-conversations"]').click();
  await touch.waitForFunction(() => document.querySelector('[data-ui-action="open-conversations"]') === document.activeElement);
  await touch.locator('[data-ui-action="open-conversations"]').click();
  await touch.locator('[data-ui-action="open-settings"]').click();
  const toggle = touch.locator('[data-ui-settings-navigation-open]');
  assert.ok(await toggle.evaluate(node => node.getBoundingClientRect().height >= 44));
  await toggle.click();
  const last = touch.locator('[data-ui-settings-nav="archived"]');
  await last.waitFor({ state: "visible" });
  await touch.evaluate(() => {
    window.__focusEvidence = [];
    for (const type of ["keydown", "focusin"]) document.addEventListener(type, event => window.__focusEvidence.push({ type, key: event.key, target: event.target.outerHTML.slice(0, 500), active: document.activeElement?.outerHTML.slice(0, 500) }), true);
  });
  await last.focus();
  await touch.waitForFunction(() => document.activeElement?.getAttribute("data-ui-settings-nav") === "archived");
  await touch.keyboard.press('Tab');
  await writeFile(join(out, "touch-focus-diagnostic.json"), JSON.stringify(await touch.evaluate(() => ({ events: window.__focusEvidence, active: document.activeElement?.outerHTML, buttons: [...document.querySelectorAll('[data-ui-settings-panel] nav button')].map(node => ({ html: node.outerHTML.slice(0, 500), rect: node.getBoundingClientRect().toJSON(), visibility: getComputedStyle(node).visibility, display: getComputedStyle(node).display })) })), null, 2));
  assert.equal(await touch.locator('[data-ui-settings-navigation-close]').evaluate(node => node === document.activeElement), true);
  await touch.keyboard.press('Escape');
  await touch.waitForFunction(() => document.querySelector('[data-ui-settings-navigation-open]') === document.activeElement);
  await toggle.click(); await touch.locator('[data-ui-settings-nav="appearance"]').click();
  await touch.setViewportSize({ width: 861, height: 844 });
  await touch.locator('[data-ui-settings-nav="appearance"]').waitFor({ state: 'visible' });
  await touch.locator('[data-ui-settings-nav="appearance"]').focus();
  await touch.setViewportSize({ width: 390, height: 844 });
  await touch.waitForFunction(() => document.querySelector('[data-ui-settings-navigation-open]') === document.activeElement);
  assert.equal(await touch.locator('[data-ui-settings-panel]').getAttribute('data-ui-settings-section'), 'appearance');
  await touch.screenshot({ path: join(out, 'touch-resized-settings.png') });
  await touchContext.close();
  assert.deepEqual(errors, []);
  await writeFile(join(out, "evidence.json"), JSON.stringify({ evidence, touch: { keyboardBoundary: true, escapeOwnership: true, returnFocus: true, resizeSelection: true, targets44: true }, errors }, null, 2));
  console.log(`Prototype comparison passed${evidence.length ? ` at ${evidence.map(row => row.width).join(', ')}px` : ""}; touch and keyboard checks passed`);
} finally { await browser.close(); await new Promise(done => server.close(done)); }
