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
assert(fixtureDirectory && outputDirectory, "Usage: extension-settings.mjs <lunar-fixtures> <output>");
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
const { chromium, expect } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test");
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

function installedSnapshot(installs) {
  const next = structuredClone(active);
  next.view.settings.plugins = { state: 'ready', revision: 'fixture-extensions', installs };
  next.pluginManagement = { ...next.pluginManagement, ok: true, value: { kind: 'plugin.management.snapshot', revision: 'fixture-extensions', installs } };
  return next;
}
function pluginResult(type, snapshot, kind = 'plugin.management.applied', extra = {}) {
  return result(type, snapshot, { kind: 'web.plugin-management-action', action: type, result: { kind, snapshot: snapshot.pluginManagement.value, catalogRevision: 'fixture-catalog', ...extra } });
}
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, padding: s.padding, color: s.color, background: s.backgroundColor, size: s.fontSize, weight: s.fontWeight, line: s.lineHeight, gap: s.gap === 'normal' ? '0px' : s.gap }; };
async function compare(page, reference, config, name, actual, expected) {
  const a = await page.locator(actual).first().evaluate(inspect), e = await reference.locator(expected).first().evaluate(inspect);
  assert.deepEqual(a, e, `${config.width}: ${name}`); evidence.comparisons.push({ config, name, actual: a, expected: e });
}
try {
  for (const config of [{ width: 1440, mode: 'light', locale: 'zh-CN' }, { width: 1181, mode: 'dark', locale: 'en' }, { width: 1180, mode: 'light', locale: 'zh-CN' }, { width: 861, mode: 'dark', locale: 'en' }, { width: 860, mode: 'light', locale: 'zh-CN' }, { width: 561, mode: 'dark', locale: 'en' }, { width: 560, mode: 'light', locale: 'zh-CN' }, { width: 390, mode: 'dark', locale: 'en' }, { width: 390, height: 480, mode: 'light', locale: 'zh-CN', touch: true }]) {
    active = structuredClone(base); const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'reduce' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode; active.view.motion = 'reduce';
    const original = structuredClone(active.view.settings.plugins.installs[0]), ready = structuredClone(active);
    active.view.settings.plugins = { state: 'failed', installs: [], message: '受控读取失败 / Controlled read failure' };
    const readError = { code: 'command_error', category: 'runtime', message: '受控读取失败 / Controlled read failure' };
    active.pluginManagement = { ok: false, command: 'readPluginManagement', error: readError, event: { id: 'fixture-plugin-read', sequence: 0, type: 'assistant.surface.command_rejected', command: 'readPluginManagement', at: 1, error: readError } };
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage(), prefix = `${config.width}${config.height ? `x${config.height}` : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill('保留主对话草稿');
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, 'extensions'); await photo(page, prefix + '-read-error');
    await respond(page, 'read-plugin-management', [pluginResult('read-plugin-management', ready)]); await page.locator('[data-ui-extension-read-retry]').click(); active = ready;
    const add = page.locator('[data-ui-extension-add]'), row = page.locator('[data-ui-extension]'), toggle = page.locator('[data-ui-extension-toggle]'); await row.waitFor();
    const referenceUrl = pathToFileURL(referencePath); referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator('.app').getAttribute('data-sidebar') === 'closed') await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="extensions"]').click(); await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
    for (const [name, actual, expected] of [
      ['title', '[data-ui-extension-settings] h2', '#settings-page h1'], ['install', '[data-ui-extension-add]', '#settings-page .page-head .btn-primary'],
      ['tray', '[data-ui-extension-list]', '#settings-page .tray'], ['row', '[data-ui-extension]', '#settings-page .set-row'], ['mark', '[data-ui-extension] > span', '#settings-page .mark'],
      ['name', '[data-ui-extension] strong', '#settings-page .t-medium'], ['description', '[data-ui-extension] p', '#settings-page .set-row p'],
    ]) await compare(page, reference, config, name, actual, expected);
    const gap = await page.locator('[data-ui-extension-settings]').evaluate(node => node.querySelector('[data-ui-extension-list]').getBoundingClientRect().top - node.querySelector('header').getBoundingClientRect().bottom); assert.equal(gap, 20);
    await photo(page, prefix + '-list'); await page.locator('[data-ui-extension-menu]').click(); await page.locator('[data-ui-extension-details-action]').click();
    const details = page.locator('[data-ui-extension-details]'); await expect(details).toBeVisible(); await expect(details).toContainText(config.locale === 'en' ? 'Read configuration' : '读取配置'); await photo(page, prefix + '-details');
    await page.locator('[data-ui-extension-menu]').click(); await page.locator('[data-ui-extension-details-action]').click(); await expect(details).toBeHidden();
    await respond(page, 'set-plugin-install-state', [failure('set-plugin-install-state', active)]); await toggle.click(); await page.locator('[data-ui-extension-error]').waitFor(); await expect(toggle).toBeChecked(); await photo(page, prefix + '-toggle-error');
    let next = installedSnapshot([{ ...original, state: 'disabled', runtimeState: 'inactive' }]); await respond(page, 'set-plugin-install-state', [pluginResult('set-plugin-install-state', next)]); await toggle.click(); active = next; await expect(toggle).not.toBeChecked();
    next = installedSnapshot([{ ...original, runtimeState: 'attention_required', diagnostic: { code: 'catalog_refresh_failed', message: '目录需要刷新 / Catalog needs refresh' } }]);
    await respond(page, 'set-plugin-install-state', [pluginResult('set-plugin-install-state', next, 'plugin.management.attention-required', { diagnostic: next.view.settings.plugins.installs[0].diagnostic })]); await toggle.click(); active = next;
    await page.locator('[data-ui-extension-retry]').waitFor();
    await expect(page.getByText(next.view.settings.plugins.installs[0].diagnostic.message, { exact: true })).toHaveCount(1);
    assert.equal(await page.locator('[data-ui-extension-retry]').evaluate(node => !!node.closest('[data-ui-extension-diagnostic]')), true, 'retry belongs to the affected diagnostic');
    assert.ok(await page.locator('[data-ui-extension] strong').evaluate(node => node.getBoundingClientRect().width) >= 130, 'attention controls preserve the extension name width');
    await photo(page, prefix + '-attention');
    const writesBeforeRetry = (await actions(page)).filter(a => a.type === 'set-plugin-install-state').length;
    await respond(page, 'retry-plugin-refresh', [failure('retry-plugin-refresh', active)]); await page.locator('[data-ui-extension-retry]').click(); await page.locator('[data-ui-extension-error]').waitFor();
    next = installedSnapshot([original]); await respond(page, 'retry-plugin-refresh', [pluginResult('retry-plugin-refresh', next)]); await page.locator('[data-ui-extension-retry]').click(); active = next; await expect(page.locator('[data-ui-extension-retry]')).toHaveCount(0);
    assert.equal((await actions(page)).filter(a => a.type === 'set-plugin-install-state').length, writesBeforeRetry, 'catalog retry never repeats mutation');
    const remove = async () => { await page.locator('[data-ui-extension-menu]').click(); await page.locator('[data-ui-extension-remove]').click(); };
    await remove(); const removal = page.locator('[data-ui-extension-remove-dialog]'), confirm = page.locator('[data-ui-extension-remove-confirm]'); await photo(page, prefix + '-remove');
    await page.keyboard.press('Escape'); await removal.waitFor({ state: 'detached' }); await expect(page.locator('[data-ui-extension-menu]')).toBeFocused();
    await remove(); await respond(page, 'set-plugin-install-state', [{ ...failure('set-plugin-install-state', active), hold: true }]); await confirm.click(); await expect(confirm).toBeDisabled();
    await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Escape'); await expect(removal).toBeVisible();
    await page.evaluate(() => window.__lunarReleaseAction('set-plugin-install-state')); await removal.locator('[role="alert"]').waitFor(); await photo(page, prefix + '-remove-error');
    next = installedSnapshot([{ ...original, state: 'removed', runtimeState: 'inactive' }]); await respond(page, 'set-plugin-install-state', [pluginResult('set-plugin-install-state', next)]); await confirm.click(); active = next;
    await removal.waitFor({ state: 'detached' }); await expect(add).toBeFocused(); await expect(page.locator('[data-ui-extension-empty]')).toBeVisible(); await expect(row).toHaveCount(0); await photo(page, prefix + '-empty');
    const stateRequests = (await actions(page)).filter(a => a.type === 'set-plugin-install-state').map(a => a.input);
    assert.deepEqual(stateRequests, ['disabled', 'disabled', 'installed', 'removed', 'removed'].map((state, i) => ({ pluginId: original.pluginId, version: original.version, expectedState: i === 2 ? 'disabled' : 'installed', state })));
    await respond(page, 'request-local-plugin-review', [result('request-local-plugin-review', active, { kind: 'web.plugin-management-action', action: 'request-local-plugin-review', result: { kind: 'plugin.management.review-cancelled' } })]); await add.click(); await expect(add).toBeFocused();
    const prepare = async () => { await respond(page, 'request-local-plugin-review', [result('request-local-plugin-review', active, { kind: 'web.plugin-management-action', action: 'request-local-plugin-review', result: review })]); await add.click(); };
    await prepare(); const dialog = page.locator('[data-ui-extension-review]'), approve = page.locator('[data-ui-extension-approve]');
    await expect(dialog).toContainText(original.pluginId); await expect(dialog).toContainText('Echo'); await photo(page, prefix + '-review');
    await respond(page, 'approve-local-plugin-review', [{ ...failure('approve-local-plugin-review', active), hold: true }]); await approve.click(); await expect(approve).toBeDisabled(); await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Escape'); await expect(dialog).toBeVisible();
    await page.evaluate(() => window.__lunarReleaseAction('approve-local-plugin-review')); await dialog.locator('[role="alert"]').waitFor(); await photo(page, prefix + '-review-error');
    await respond(page, 'cancel-local-plugin-review', [failure('cancel-local-plugin-review', active)]); await page.keyboard.press('Escape'); await dialog.locator('[role="alert"]').waitFor(); await expect(dialog).toBeVisible();
    await respond(page, 'cancel-local-plugin-review', [result('cancel-local-plugin-review', active, { kind: 'web.plugin-management-action', action: 'cancel-local-plugin-review', result: { kind: 'plugin.management.review-cancelled' } })]); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' }); await expect(add).toBeFocused();
    await prepare(); await respond(page, 'approve-local-plugin-review', [result('approve-local-plugin-review', active, { kind: 'web.plugin-management-action', action: 'approve-local-plugin-review', result: { kind: 'plugin.management.rejected', reason: 'review_expired' } })]); await approve.click(); await dialog.waitFor({ state: 'detached' }); await page.locator('[data-ui-extension-error]').waitFor(); await photo(page, prefix + '-expired');
    await prepare(); next = installedSnapshot([original]); await respond(page, 'approve-local-plugin-review', [pluginResult('approve-local-plugin-review', next)]); await approve.click(); active = next; await dialog.waitFor({ state: 'detached' }); await expect(add).toBeFocused(); await expect(toggle).toBeChecked(); await photo(page, prefix + '-installed');
    assert.deepEqual((await actions(page)).filter(a => a.type === 'approve-local-plugin-review').map(a => a.input), Array.from({ length: 3 }, () => ({ reviewId: review.review.reviewId, reason: 'Approved after local extension review' })));
    assert.deepEqual((await actions(page)).filter(a => a.type === 'cancel-local-plugin-review').map(a => a.input), Array.from({ length: 2 }, () => ({ reviewId: review.review.reviewId })));
    if (await page.locator('[data-ui-settings-navigation-open]').isVisible()) await page.locator('[data-ui-settings-navigation-open]').click(); await page.locator('[data-ui-action="close-settings"]').click(); await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('保留主对话草稿');
    record(config, 'list retry and prototype styles; details; toggle failure/success/attention and explicit refresh; remove cancel/pending/error/retry/empty/focus; picker cancel; review pending/error/cancel failure/retry/expired/success; exact state/review IDs; main draft'); await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally { await writeFile(join(out, 'extension-settings.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done)); }
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests.length }));
