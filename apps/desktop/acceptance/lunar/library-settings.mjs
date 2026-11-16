import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

// Renderer-only controlled Client results; never a real connection or user store.
const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, "Usage: library-settings.mjs <lunar-fixtures> <output>");
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const base = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
const evidence = { comparisons: [], paths: [], screenshots: [], errors: [], externalRequests: [], scope: "controlled renderer only; no user store or OS effects" };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split("?")[0];
    if (name === "fixture.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(active)); }
    if (["assistants.json", "resources.json"].includes(name)) { res.setHeader("Content-Type", "application/json"); return res.end(await readFile(join(fixtures, name))); }
    if (["app.js", "app.css"].includes(name)) { res.setHeader("Content-Type", name.endsWith("css") ? "text/css" : "application/javascript"); return res.end(await readFile(join(out, name))); }
    res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const referenceUrl = pathToFileURL(resolve("/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html"));
async function settled(page) { await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); }); }
async function photo(page, name) {
  await settled(page);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
  for (const dialog of await page.locator('[role="alertdialog"]').all()) {
    if (!await dialog.isVisible()) continue;
    const bounds = await dialog.evaluate(node => { const r = node.getBoundingClientRect(), footer = node.querySelector('footer').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, footerBottom: footer.bottom, height: innerHeight }; });
    assert.ok(bounds.top >= 0 && bounds.bottom <= bounds.height && bounds.footerBottom <= bounds.bottom, `${name}: visible modal actions`);
  }
  await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" }); evidence.screenshots.push(name);
}
async function navigate(page, section) {
  const toggle = page.locator("[data-ui-settings-navigation-open]"); if (await toggle.isVisible()) await toggle.click();
  await page.locator(`[data-ui-settings-nav="${section}"]`).click();
}
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, background: s.backgroundColor, padding: s.padding, gap: s.gap, font: s.fontSize }; };
const inspectDialog = node => { const s = getComputedStyle(node), r = node.getBoundingClientRect(); return { width: r.width, border: s.borderWidth, radius: s.borderRadius, background: s.backgroundColor }; };
async function respond(page, method, responses) { await page.evaluate(({ method, responses }) => window.__lunarRespondConnections(method, responses), { method, responses }); }
try {
  for (const config of [{ width: 1440, mode: "light", locale: "zh-CN" }, { width: 768, mode: "dark", locale: "en" }, { width: 390, mode: "light", locale: "zh-CN" }, { width: 390, height: 480, touch: true, mode: "dark", locale: "en" }]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: "reduce" };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode;
    active.view.archivedSessions = [
      { sessionId: "archive-one", label: "把周报翻译成英文", kind: "chat", status: "archived", revision: 4, createdAt: 1, updatedAt: 1792450800000, archived: true, selected: false },
      { sessionId: "archive-two", label: "解释租约是什么，以及一段很长的会话标题 / A deliberately long archived conversation title", kind: "chat", status: "archived", revision: 7, createdAt: 1, updatedAt: 1791759600000, archived: true, selected: false },
    ];
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: config.touch ?? false, reducedMotion: "reduce" });
    await context.route("**/*", route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage();
    page.on("pageerror", error => evidence.errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") evidence.errors.push(message.text()); });
    const prefix = `${config.width}${config.height ? `x${config.height}` : ""}-${config.mode}-${config.locale}`;
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill("保留这份草稿");
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, "archived");
    referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator(".app").getAttribute("data-sidebar") === "closed") await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click();
    await reference.locator('#settings-nav [data-section="archived"]').click();
    const refRow = reference.locator('#settings-page .set-row').first(), actualRow = page.locator('[data-ui-archived-sessions] > li').first();
    const comparisons = [
      ["tray", await actualRow.locator('..').evaluate(inspect), await refRow.locator('..').evaluate(inspect)],
      ["row", await actualRow.evaluate(inspect), await refRow.evaluate(inspect)],
      ["restore", await page.locator('[data-ui-archive-restore]').first().evaluate(inspect), await reference.locator('[data-action="restore-conv"]').first().evaluate(inspect)],
    ];
    for (const [name, actual, expected] of comparisons) { assert.deepEqual(actual, expected, `${prefix}: ${name}`); evidence.comparisons.push({ config, name, actual, expected }); }
    await photo(page, `${prefix}-archives`); await photo(reference, `${prefix}-archives-reference`);
    const restore = page.locator('[data-ui-archive-restore="archive-one"]');
    await page.evaluate(value => window.__lunarRespondActions("restore-session", [{ ok: false, action: "restore-session", snapshot: value, message: "must-not-display-credential" }]), active);
    await restore.click(); await page.locator('[data-ui-session="archive-one"] [role="alert"]').waitFor();
    assert.ok(!(await page.locator('body').innerText()).includes("must-not-display-credential"));
    await photo(page, `${prefix}-archive-error`);
    active.view.archivedSessions = active.view.archivedSessions.slice(1);
    await page.evaluate(value => window.__lunarRespondActions("restore-session", [{ ok: true, action: "restore-session", snapshot: value }]), active);
    await restore.click(); await restore.waitFor({ state: "detached" });
    assert.equal(await page.locator('[data-ui-archive-restore="archive-two"]').evaluate(node => node === document.activeElement), true, "focused removal selects next restore");
    const archiveActions = await page.evaluate(() => window.__lunarActions.filter(action => action.type === "restore-session"));
    assert.deepEqual(archiveActions, [0, 1].map(() => ({ type: "restore-session", input: { sessionId: "archive-one", expectedRevision: 4 } })));
    const search = page.locator('[data-ui-archived-settings] input'); await search.fill("not found"); await photo(page, `${prefix}-archives-search-empty`); await search.fill("");
    active.view.archivedSessions = []; await page.evaluate(value => window.__lunarPublishSnapshot(value), active);
    await page.locator('[data-ui-archive-restore]').waitFor({ state: "detached" }); await photo(page, `${prefix}-archives-empty`);
    await reference.locator('[data-action="restore-conv"]').first().click(); await reference.locator('[data-action="restore-conv"]').first().click();
    await reference.locator('.empty-mark').waitFor();
    const actualEmpty = await page.locator('[data-ui-archived-settings] > div').last().evaluate(inspect), expectedEmpty = await reference.locator('#settings-page .empty').evaluate(inspect);
    assert.deepEqual(actualEmpty, expectedEmpty); evidence.comparisons.push({ config, name: "empty", actual: actualEmpty, expected: expectedEmpty });
    evidence.paths.push({ config, path: "archives: exact revision / direct restore / safe failure / explicit retry / removal focus / search / empty" });
    await navigate(page, "connections"); await photo(page, `${prefix}-connections`);
    const more = page.locator('[data-ui-server-profile-action="more"]');
    const openRemove = async () => { await more.click(); await page.locator('[data-ui-server-profile-action="remove"]').click(); };
    const dialog = page.locator('[data-ui-settings-confirmation="connection-remove"]'), confirm = page.locator('[data-ui-settings-confirm-action="connection-remove"]');
    await openRemove();
    await expect(page.locator('[data-ui-settings-cancel-action="connection-remove"]')).toBeFocused();
    await photo(page, `${prefix}-connection-confirm`);
    await reference.locator('#d-delete').evaluate(node => node.showModal());
    const actualDialog = await dialog.evaluate(inspectDialog), expectedDialog = await reference.locator('#d-delete').evaluate(inspectDialog);
    assert.deepEqual(actualDialog, expectedDialog); evidence.comparisons.push({ config, name: "confirmation", actual: actualDialog, expected: expectedDialog });
    await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
    await expect(more).toBeFocused();
    assert.deepEqual(await page.evaluate(() => window.__lunarConnectionCalls), []);
    await openRemove(); await respond(page, "remove", [{ ok: false, message: "Controlled write failure", hold: true }]);
    await confirm.click(); await page.keyboard.press("Escape");
    assert.equal(await dialog.isVisible(), true); await expect(dialog).toBeFocused();
    await photo(page, `${prefix}-connection-pending`);
    await page.evaluate(() => window.__lunarReleaseConnection("remove")); await dialog.locator('[role="alert"]').waitFor();
    await expect(confirm).toBeFocused();
    await photo(page, `${prefix}-connection-write-error`);
    await respond(page, "remove", [{ ok: true }]); await respond(page, "list", [{ ok: false, message: "Controlled readback failure" }]);
    await confirm.click(); await dialog.locator('.connection-refresh').waitFor(); assert.equal(await confirm.isDisabled(), true);
    await expect(dialog.locator('.connection-refresh')).toBeFocused();
    await photo(page, `${prefix}-connection-readback-error`);
    await respond(page, "list", [{ ok: true, profiles: [] }]); await dialog.locator('.connection-refresh').click();
    await dialog.waitFor({ state: "detached" }); await page.locator('[data-ui-server-profile]').waitFor({ state: "detached" });
    await expect(page.locator('[data-ui-server-profile-action="add"]')).toBeFocused();
    assert.deepEqual(await page.evaluate(() => window.__lunarConnectionCalls), [{ method: "remove", profileId: "workstation" }, { method: "remove", profileId: "workstation" }, { method: "list" }, { method: "list" }]);
    await photo(page, `${prefix}-connections-removed`);
    evidence.paths.push({ config, path: "connections: safe initial focus / cancel return / pending Escape lock / write error / explicit retry / readback error / refresh without write replay / removed focus" });
    const navToggle = page.locator("[data-ui-settings-navigation-open]");
    if (await navToggle.isVisible()) await navToggle.click();
    await page.locator('[data-ui-action="close-settings"]').click();
    assert.equal(await page.locator('[data-ui-composer] textarea').inputValue(), "保留这份草稿");
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally {
  await writeFile(join(out, "library-settings.json"), JSON.stringify(evidence, null, 2) + "\n");
  await browser.close(); await new Promise(done => server.close(done));
}
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests.length }));
