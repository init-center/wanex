import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

// Controlled Client results exercise production UI. They do not certify Host
// persistence, real extension installation or a user's permission change.
const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, "Usage: settings-paths.mjs <lunar-fixtures> <output>");
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const base = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
const testSource = await readFile("packages/assistant-ui/test/client-renderer.test.tsx", "utf8");
const start = testSource.indexOf("function localExtensionReview()");
const review = new Function(stripTypeScriptTypes(testSource.slice(start, testSource.indexOf("\nfunction ", start + 1))) + ";return localExtensionReview();")();
const referencePath = resolve("/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html");
const evidence = { paths: [], comparisons: [], screenshots: [], errors: [], externalRequests: [], scope: "production renderer with controlled Client results; no user store or OS effects" };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split("?")[0];
    if (name === "fixture.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(active)); }
    if (["assistants.json", "resources.json"].includes(name)) { res.setHeader("Content-Type", "application/json"); return res.end(await readFile(join(fixtures, name))); }
    if (["app.js", "app.css"].includes(name)) { res.setHeader("Content-Type", name.endsWith("css") ? "text/css" : "application/javascript"); return res.end(await readFile(join(out, name))); }
    if (name.startsWith("bytes/")) { res.setHeader("Content-Type", "text/plain"); return res.end(await readFile(join(fixtures, name.slice(6) + ".bytes"))); }
    res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test");
const browser = await chromium.launch({ channel: "chrome", headless: true });
async function settled(page) {
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
}
async function photo(page, name) {
  await settled(page);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
  const modalBounds = await page.locator('[role="alertdialog"], dialog[open]').evaluateAll(nodes => nodes.filter(node => node.getClientRects().length > 0 && !node.closest('[hidden], [inert]')).map(node => {
    const rect = node.getBoundingClientRect(), footer = node.querySelector(':scope > footer, .dialog-foot')?.getBoundingClientRect(), alert = node.querySelector('[role="alert"]')?.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, height: innerHeight, footerTop: footer?.top, footerBottom: footer?.bottom, alertTop: alert?.top, alertBottom: alert?.bottom };
  }));
  for (const bounds of modalBounds) {
    assert.ok(bounds.top >= 0 && bounds.bottom <= bounds.height, `${name}: modal stays within viewport`);
    if (bounds.footerBottom !== undefined) assert.ok(bounds.footerTop >= bounds.top && bounds.footerBottom <= bounds.height, `${name}: actions remain visible`);
    if (bounds.alertBottom !== undefined) assert.ok(bounds.alertTop >= bounds.top && bounds.alertBottom <= (bounds.footerTop ?? bounds.bottom), `${name}: failure remains visible above actions`);
  }
  await page.screenshot({ path: join(out, `${name}.png`), animations: "disabled" });
  evidence.screenshots.push(name);
}
async function navigate(page, section) {
  const toggle = page.locator("[data-ui-settings-navigation-open]");
  if (await toggle.isVisible()) await toggle.click();
  await page.locator(`[data-ui-settings-nav="${section}"]`).click();
}
async function actions(page) { return page.evaluate(() => window.__lunarActions); }
async function respond(page, type, responses) { await page.evaluate(({ type, responses }) => window.__lunarRespondActions(type, responses), { type, responses }); }
async function cancel(page, dialog) {
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
}
function result(type, snapshot, output) { return { ok: true, action: type, snapshot, ...(output ? { output } : {}) }; }
function failure(type, snapshot) { return { ok: false, action: type, snapshot, message: "受控失败 / Controlled failure" }; }
function record(config, path) { evidence.paths.push({ ...config, path, authority: "controlled Client" }); }

try {
  for (const config of [{ width: 1440, mode: "light", locale: "zh-CN" }, { width: 390, mode: "dark", locale: "zh-CN" }, { width: 390, mode: "light", locale: "en" }, { width: 390, height: 480, touch: true, mode: "dark", locale: "en" }]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: "reduce" };
    active.status.value.state.preferences = preferences;
    active.settings.value.renderer.preferences = preferences;
    active.view.theme = config.mode;
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: config.touch ?? false, reducedMotion: "reduce" });
    await context.route("**/*", route => {
      if (/^(?:file:|data:|blob:)/u.test(route.request().url()) || route.request().url().startsWith(origin)) return route.continue();
      evidence.externalRequests.push(route.request().url()); return route.abort();
    });
    const page = await context.newPage(), reference = await context.newPage();
    page.on("pageerror", error => evidence.errors.push(error.message));
    const prefix = `${config.width}${config.height ? `x${config.height}` : ""}-${config.mode}-${config.locale}`;
    await page.goto(origin); await page.locator("[data-ui-composer] textarea").waitFor();
    await page.locator("[data-ui-composer] textarea").fill("保留这份草稿");
    // Permission results, cancellation, canonical readback and stale confirmation.
    const openFull = async () => { await page.locator("[data-ui-permission-selector]").click(); await page.locator('[data-ui-permission-mode="full_access"] button').click(); };
    const confirmation = page.locator('[data-ui-confirm-dialog="full-access"]');
    await openFull();
    await confirmation.waitFor();
    const initial = await actions(page);
    await photo(page, `${prefix}-permission`);
    await cancel(page, confirmation);
    assert.equal((await actions(page)).length, initial.length);
    await openFull();
    const confirm = page.locator('[data-ui-confirm-action="full-access"]');
    assert.equal(await confirm.isEnabled(), false);
    await page.locator('[data-ui-confirm-acknowledgement="full-access"] input').check();
    await respond(page, "configure-workspace-permissions", [failure("configure-workspace-permissions", active)]);
    await confirm.click();
    await confirmation.locator('[role="alert"]').waitFor();
    assert.equal(await page.locator('[data-ui-error]').count(), 0, "Permission failure belongs to its confirmation");
    await photo(page, `${prefix}-permission-error`);
    assert.equal(await page.locator("[data-ui-permission-selector]").getAttribute("data-ui-permission-selector"), "workspace_edit");
    const permitted = structuredClone(active);
    for (const model of [permitted.workspaceFolders.value, permitted.view.workspaceFolders]) { model.permissions.preset = "full_access"; model.permissions.revision++; }
    await respond(page, "configure-workspace-permissions", [result("configure-workspace-permissions", permitted)]);
    await confirm.click(); await confirmation.waitFor({ state: "hidden" });
    assert.equal(await page.locator("[data-ui-permission-selector]").getAttribute("data-ui-permission-selector"), "full_access");
    assert.equal(await page.locator("[data-ui-composer] textarea").inputValue(), "保留这份草稿");
    await page.evaluate(value => window.__lunarPublishSnapshot(value), active);
    await openFull(); await page.locator('[data-ui-confirm-acknowledgement="full-access"] input').check();
    const switched = structuredClone(active); switched.view.workspaceFolders.sessionId = "session-two"; switched.conversation.sessionId = "session-two";
    await page.evaluate(value => window.__lunarPublishSnapshot(value), switched);
    await confirmation.waitFor({ state: "hidden" });
    record(config, "full access: Escape / rejected / explicit retry / canonical label / scope invalidation / retained draft");
    await page.evaluate(value => window.__lunarPublishSnapshot(value), active);
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click();
    await navigate(page, "extensions");
    const mark = page.locator('[data-ui-extension] > span').first();
    await mark.waitFor();
    const rowGeometry = await page.locator('[data-ui-extension]').first().evaluate(node => {
      const mark = node.querySelector(':scope > span').getBoundingClientRect(), controls = node.querySelector('[data-ui-extension-menu]').getBoundingClientRect(), summary = node.querySelector('strong').getBoundingClientRect();
      return { markWidth: mark.width, markRadius: getComputedStyle(node.firstElementChild).borderRadius, markCenter: mark.y + mark.height / 2, controlsCenter: controls.y + controls.height / 2, summaryBottom: summary.bottom, controlsBottom: controls.bottom };
    });
    assert.equal(rowGeometry.markWidth, 36);
    assert.ok(Math.abs(rowGeometry.markCenter - rowGeometry.controlsCenter) < 1, "Extension controls remain beside content at phone width");
    await photo(page, `${prefix}-extensions`);
    await page.locator('[data-ui-extension-menu]').first().click();
    await page.locator('[data-ui-extension-remove]').waitFor();
    await page.keyboard.press("Escape");
    await page.locator('[data-ui-extension-remove]').waitFor({ state: "hidden" });
    assert.equal(await page.locator('[data-ui-extension-menu]').first().evaluate(node => node === document.activeElement), true);
    const remove = async () => { await page.locator('[data-ui-extension-menu]').first().click(); await page.locator('[data-ui-extension-remove]').click(); };
    await remove();
    const extensionDialog = page.locator('[data-ui-extension-remove-dialog]');
    await extensionDialog.waitFor();
    await photo(page, `${prefix}-extension-remove`);
    await cancel(page, extensionDialog);
    await remove();
    await respond(page, "set-plugin-install-state", [failure("set-plugin-install-state", active)]);
    await page.locator('[data-ui-extension-remove-confirm]').click();
    await extensionDialog.locator('[role="alert"]').waitFor();
    await photo(page, `${prefix}-extension-remove-error`);
    await cancel(page, extensionDialog);
    record(config, "extension row: mark / controls geometry / menu keyboard / remove cancel / rejected removal retains dialog and safe feedback");
    await respond(page, "request-local-plugin-review", [result("request-local-plugin-review", active, { kind: "web.plugin-management-action", action: "request-local-plugin-review", result: review })]);
    await page.locator('[data-ui-extension-add]').click();
    const reviewDialog = page.locator('[data-ui-extension-review]');
    await reviewDialog.waitFor();
    await photo(page, `${prefix}-extension-review`);
    await respond(page, "approve-local-plugin-review", [failure("approve-local-plugin-review", active)]);
    await page.locator('[data-ui-extension-approve]').click();
    await reviewDialog.locator('[role="alert"]').waitFor();
    await photo(page, `${prefix}-extension-review-error`);
    await respond(page, "cancel-local-plugin-review", [result("cancel-local-plugin-review", active, { kind: "web.plugin-management-action", action: "cancel-local-plugin-review", result: { kind: "plugin.management.review-cancelled" } })]);
    await cancel(page, reviewDialog);
    record(config, "extension review: actual capability/evidence / approve rejection / exact review cancel");
    await navigate(page, "schedules");
    await page.locator('[data-ui-schedule-menu]').first().click();
    await page.locator('[data-ui-schedule-remove]').click();
    const scheduleDialog = page.locator('[data-ui-schedule-remove-dialog]');
    await scheduleDialog.waitFor();
    await photo(page, `${prefix}-schedule-remove`);
    await respond(page, "remove-schedule", [failure("remove-schedule", active)]);
    await page.locator('[data-ui-schedule-remove-confirm]').click();
    await scheduleDialog.locator('[role="alert"]').waitFor();
    await photo(page, `${prefix}-schedule-remove-error`);
    await cancel(page, scheduleDialog);
    record(config, "schedule: contextual remove / exact title / rejected removal / Escape");
    await navigate(page, "skills"); await page.locator('[data-ui-skill-id]').first().click();
    await page.getByRole("button", { name: config.locale === "en" ? "Remove skill" : "移除技能", exact: true }).click();
    const skillDialog = page.getByRole("alertdialog");
    await photo(page, `${prefix}-skill-remove`);
    await skillDialog.getByRole("button", { name: config.locale === "en" ? "Remove skill" : "移除技能", exact: true }).click();
    await skillDialog.locator('[role="alert"]').waitFor();
    await photo(page, `${prefix}-skill-remove-error`);
    await cancel(page, skillDialog);
    // Cancelling the nested removal returns to the actual skill detail editor.
    // Close that owner explicitly before using the background navigation.
    await page.keyboard.press('Escape');
    await page.locator('[data-ui-editor-dialog]').waitFor({ state: 'hidden' });
    record(config, "skill: detail / remove / Client rejection visible inside modal / cancel");
    await navigate(page, "tool-servers");
    const serverRow = page.locator('[data-ui-mcp-server]').first();
    await serverRow.locator('button[aria-haspopup="menu"]').click();
    await page.getByRole("menuitem", { name: config.locale === "en" ? "Remove server" : "移除服务器", exact: true }).click();
    const mcpDialog = page.getByRole("alertdialog");
    await photo(page, `${prefix}-mcp-remove`);
    await mcpDialog.getByRole("button", { name: config.locale === "en" ? "Remove server" : "移除服务器", exact: true }).click();
    await mcpDialog.locator('[role="alert"]').waitFor();
    await photo(page, `${prefix}-mcp-remove-error`);
    await cancel(page, mcpDialog);
    record(config, "MCP: row menu / remove / Client rejection visible inside modal / cancel");
    // Exact geometry and tones are read from the real approved HTML, not copied constants.
    const referenceUrl = pathToFileURL(referencePath); referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    await reference.locator('#d-delete').evaluate(node => node.showModal());
    const inspectDialog = node => {
      const s = getComputedStyle(node), r = node.getBoundingClientRect();
      return { width: r.width, border: s.borderWidth, radius: s.borderRadius, background: s.backgroundColor };
    };
    await navigate(page, "extensions"); await remove();
    const expected = await reference.locator('#d-delete').evaluate(inspectDialog), actual = await extensionDialog.evaluate(inspectDialog);
    assert.deepEqual(actual, expected);
    await photo(reference, `${prefix}-confirmation-reference`);
    await photo(page, `${prefix}-confirmation-actual`);
    evidence.comparisons.push({ ...config, reference: "d-delete", expected, actual, rowGeometry });
    await cancel(page, extensionDialog);
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally {
  await writeFile(join(out, "settings-paths.json"), JSON.stringify(evidence, null, 2) + "\n");
  await browser.close(); await new Promise(done => server.close(done));
}
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests.length }));
