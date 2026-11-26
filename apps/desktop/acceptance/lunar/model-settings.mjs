import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, "Usage: model-settings.mjs <lunar-fixtures> <output>");
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory); await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const base = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
const evidence = { comparisons: [], paths: [], screenshots: [], errors: [], externalRequests: [], scope: "controlled real-CSP renderer; no upstream, user profile, foreground or Host persistence claim" };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split("?")[0];
    if (name === "fixture.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(active)); }
    if (["assistants.json", "resources.json"].includes(name)) { res.setHeader("Content-Type", "application/json"); return res.end(await readFile(join(fixtures, name))); }
    if (["app.js", "app.css"].includes(name)) { res.setHeader("Content-Type", name.endsWith("css") ? "text/css" : "application/javascript"); return res.end(await readFile(join(out, name))); }
    res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
    res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="app"></div><script type="module" src="/app.js"></script>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done)); const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test"); const browser = await chromium.launch({ channel: "chrome", headless: true });
const referenceUrl = pathToFileURL(resolve("/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html"));
const respond = (page, method, responses) => page.evaluate(({ method, responses }) => window.__lunarRespondProviders(method, responses), { method, responses });
async function settled(page) { await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect.getTiming().iterations)).map(a => a.finished.catch(() => {}))); }); }
async function photo(page, name) {
  await settled(page); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name}: no page overflow`);
  for (const layer of await page.locator('[data-ui-editor-dialog], [role="alertdialog"]').all()) {
    if (!await layer.isVisible()) continue; const b = await layer.boundingBox(), v = page.viewportSize();
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width + .5 && b.y + b.height <= v.height + .5, `${name}: dialog bounds`);
  }
  await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' }); evidence.screenshots.push(name);
}
const inspect = node => { const s = getComputedStyle(node); return Object.fromEntries(['fontSize', 'fontWeight', 'lineHeight', 'borderRadius', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'gap', 'minHeight'].map(key => [key, s[key]])); };
try {
  for (const cfg of [
    { width: 1440, height: 960, mode: 'light', language: 'zh-CN', motion: 'full' },
    { width: 768, height: 960, mode: 'light', language: 'en', motion: 'full' },
    { width: 390, height: 844, mode: 'light', language: 'zh-CN', motion: 'full' },
    { width: 390, height: 640, mode: 'dark', language: 'en', motion: 'reduce' },
  ]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: cfg.language, theme: cfg.mode, motion: cfg.motion };
    active.status.value.state.preferences = preferences; if (active.settings.ok) active.settings.value.renderer.preferences = preferences;
    Object.assign(active.view, { theme: cfg.mode, motion: cfg.motion });
    const context = await browser.newContext({ viewport: { width: cfg.width, height: cfg.height }, reducedMotion: cfg.motion === 'reduce' ? 'reduce' : 'no-preference' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(); page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin + '?provider-flow=1'); await page.locator('[data-ui-composer] textarea').waitFor(); await page.locator('[data-ui-composer] textarea').fill('keep my draft');
    if (cfg.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click();
    if (await page.locator('[data-ui-settings-navigation-open]').isVisible()) await page.locator('[data-ui-settings-navigation-open]').click();
    await page.locator('[data-ui-settings-nav="models"]').click();
    await page.locator('[data-ui-provider-select]').waitFor(); await photo(page, `${cfg.width}-${cfg.mode}-list`);
    if (cfg.width === 1440) {
      const reference = await context.newPage(); referenceUrl.search = 'quiet=1&motion=reduce&mode=light'; await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
      if (await reference.locator('.app').getAttribute('data-sidebar') === 'closed') await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
      await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="models"]').click(); await settled(page); await settled(reference);
      for (const [name, actual, expected] of [
        ['heading', '[data-ui-provider-settings] [data-ui-settings-heading]', '#settings-page .page-head'],
        ['provider row', '[data-ui-provider-select]', '#settings-page .pv-head > .set-row'],
        ['provider mark', '[data-ui-provider-select] > span:first-child', '#settings-page .pv-head .mark'],
        ['provider name', '[data-ui-provider-select] strong', '#settings-page .pv-head .t-medium'],
        ['provider description', '[data-ui-provider-select] small', '#settings-page .pv-head .grow p'],
      ]) {
        const a = await page.locator(actual).first().evaluate(inspect), b = await reference.locator(expected).first().evaluate(inspect);
        assert.deepEqual(a, b, name); evidence.comparisons.push({ name, actual: a, expected: b });
      }
      await reference.close();
    }
    await page.locator('[data-ui-provider-select]').click(); const row = page.locator('[data-ui-provider-select]'), model = page.locator('[data-ui-provider-model]'); await expect(model).toBeVisible();
    const rowNode = await row.elementHandle();
    // Exercise the actual capability form and advanced fields before connection setup.
    await model.locator('button').first().click();
    let detail = page.locator('[data-ui-editor-dialog]');
    await detail.locator('input[name="contextWindowTokens"]').fill('64000');
    await detail.locator('input[name="reasoning"]').check();
    await detail.locator('input[name="reasoningValues"]').fill('low, high');
    await detail.locator('input[name="maxOutputTokens"]').fill('16000');
    await photo(page, `${cfg.width}-${cfg.mode}-capabilities`);
    await respond(page, 'configure', [{ ok: false, message: 'PRIVATE_ERROR' }]);
    await detail.locator('button[type="submit"]').click();
    await expect(detail.locator('[role="alert"]')).toBeVisible();
    await expect(detail.locator('input[name="contextWindowTokens"]')).toHaveValue('64000');
    const capabilities = await page.evaluate(() => window.__lunarProviderCalls.filter(call => call.method === 'configure').at(-1).request);
    assert.deepEqual(capabilities, { action: 'configure-model', connectionId: 'fixture-provider', expectedModelsDigest: 'fixture-model-digest', endpointId: 'endpoint_react', overrides: {
      contextWindowTokens: 64000, maxOutputTokens: 16000,
      reasoning: { kind: 'openai-effort', source: 'custom', options: [{ id: 'low', value: 'low' }, { id: 'high', value: 'high' }] }
    } });
    await detail.locator('header button').click();
    await page.locator('[data-ui-settings-confirm-action="provider-draft"]').click();
    await detail.waitFor({ state: 'detached' });
    await page.locator('[data-ui-action="add-provider"]').click(); const editor = page.locator('[data-ui-editor-dialog]'); const key = editor.locator('input[name="credential"]');
    await expect(editor.locator('input[name="conversationModelId"]')).toHaveCount(0); await expect(editor.locator('input[name="baseUrl"]')).toHaveCount(0);
    await key.fill('PRIVATE_DRAFT'); await photo(page, `${cfg.width}-${cfg.mode}-connect`);
    await editor.locator('header button').click(); await page.locator('[data-ui-settings-cancel-action="provider-draft"]').click(); await expect(key).toHaveValue('PRIVATE_DRAFT');
    await respond(page, 'configure', [{ ok: false, message: 'PRIVATE_ERROR' }]); await editor.locator('button[type="submit"]').click(); await expect(editor.locator('[role="alert"]')).toBeVisible(); await expect(key).toHaveValue('PRIVATE_DRAFT'); await expect(page.locator('body')).not.toContainText('PRIVATE_ERROR');
    assert.equal(await row.evaluate((node, previous) => node === previous, rowNode), true, 'row preserved after rejected write');
    const zero = { connectionId: 'new-empty', providerId: 'openai', presetId: 'openai', credentialConfigured: true, active: false, endpoints: [], inventory: { connectionId: 'new-empty', connectionRevision: 2, modelsDigest: 'empty-digest', models: [] } };
    await respond(page, 'configure', [{ ok: true, result: { kind: 'web.provider-mutated', providers: { kind: 'assistant-host.configured-provider-list', providers: [zero], purposes: {} }, snapshot: active, discoveryFailure: 'provider_model_discovery_unsupported' } }]);
    await editor.locator('button[type="submit"]').click(); await editor.waitFor({ state: 'detached' }); await expect(page.locator('[data-ui-provider-select]')).toContainText('0 / 0');
    await page.locator('[data-ui-provider-select]').click(); await page.locator('[data-ui-add-model]').click(); await page.locator('input[name="modelId"]').fill('my-model'); await photo(page, `${cfg.width}-${cfg.mode}-manual`);
    const add = page.locator('[data-ui-editor-dialog]');
    await add.locator('[data-ui-select="modelOperation"]').click();
    await page.locator('[data-ui-select-option="image.generate"]').click();
    await add.locator('button[data-ui-field]').last().click();
    await page.locator('[data-ui-select-option="openai-responses-image"]').click();
    await add.locator('input[name="modelId"]').fill('gpt-mainline');
    await photo(page, `${cfg.width}-${cfg.mode}-responses-image`);
    await respond(page, 'configure', [{ ok: false, message: 'PRIVATE_ERROR' }]);
    await add.locator('button[type="submit"]').click();
    await expect(add.locator('[role="alert"]')).toBeVisible();
    const imageRequest = await page.evaluate(() => window.__lunarProviderCalls.filter(call => call.method === 'configure').at(-1).request);
    assert.deepEqual(imageRequest, { action: 'add-model', connectionId: 'new-empty', expectedModelsDigest: 'empty-digest', modelId: 'gpt-mainline', operation: 'image.generate', imageProtocol: 'openai-responses-image' });
    await add.locator('header button').click();
    await page.locator('[data-ui-settings-confirm-action="provider-draft"]').click();
    const calls = await page.evaluate(() => window.__lunarProviderCalls.filter(call => call.method === 'configure' && call.request.action === 'connect'));
    assert.equal(calls.length, 2); assert.equal(calls[0].request.action, 'connect'); assert.equal(calls[0].request.connectionId, calls[1].request.connectionId, 'explicit retry keeps connection identity');
    evidence.paths.push({ ...cfg, zeroModels: true, rejectedWriteDraft: true, exactRetryIdentity: true, underlyingNode: true, dirtyClose: true, manualAdd: true, capabilityOverrides: true, responsesImage: true });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally { await writeFile(join(out, 'model-settings.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done)); }
console.log(JSON.stringify({ configurations: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors.length }));
