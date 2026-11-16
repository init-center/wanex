import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

// Production renderer/CSP and controlled Client; never upstream credentials or model requests.
const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, "Usage: model-settings.mjs <lunar-fixtures> <output>");
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory); await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const base = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
const evidence = { comparisons: [], paths: [], screenshots: [], errors: [], externalRequests: [], scope: "controlled renderer only; no Host persistence, upstream requests or user data" };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split("?")[0];
    if (name === "fixture.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(active)); }
    if (["assistants.json", "resources.json"].includes(name)) { res.setHeader("Content-Type", "application/json"); return res.end(await readFile(join(fixtures, name))); }
    if (["app.js", "app.css"].includes(name)) { res.setHeader("Content-Type", name.endsWith("css") ? "text/css" : "application/javascript"); return res.end(await readFile(join(out, name))); }
    res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
    res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done)); const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test"); const browser = await chromium.launch({ channel: "chrome", headless: true });
const referenceUrl = pathToFileURL(resolve("/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html"));
const respond = (page, method, responses) => page.evaluate(({ method, responses }) => window.__lunarRespondProviders(method, responses), { method, responses });
async function navigate(page, section) { const toggle = page.locator('[data-ui-settings-navigation-open]'); if (await toggle.isVisible()) await toggle.click(); await page.locator(`[data-ui-settings-nav="${section}"]`).click(); }
async function settled(page) { await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect.getTiming().iterations)).map(a => a.finished.catch(() => {}))); }); }
async function photo(page, name) {
  await settled(page); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name}: page overflow`);
  assert.equal(await page.locator('body').innerText().then(text => text.includes('PRIVATE_PROVIDER')), false, `${name}: safe error`);
  for (const layer of await page.locator('[data-ui-editor-dialog], [role="alertdialog"]').all()) {
    if (!await layer.isVisible()) continue; const b = await layer.boundingBox(), v = page.viewportSize();
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width + .5 && b.y + b.height <= v.height + .5, `${name}: layer bounds`);
  }
  await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' }); evidence.screenshots.push(name);
}
const inspect = node => { const s = getComputedStyle(node); return { border: s.borderWidth, radius: s.borderRadius, padding: s.padding, background: s.backgroundColor, color: s.color, gap: s.gap === 'normal' ? '0px' : s.gap, font: s.fontSize, weight: s.fontWeight, line: s.lineHeight, tracking: s.letterSpacing }; };
async function compare(page, reference, config, name, actual, expected) { const a = await page.locator(actual).first().evaluate(inspect), e = await reference.locator(expected).first().evaluate(inspect); assert.deepEqual(a, e, `${config.width}: ${name}`); evidence.comparisons.push({ config, name, actual: a, expected: e }); }
async function selectModel(page, editor, id) {
  await editor.locator('[data-ui-select="conversationModelId"]').click();
  const search = page.locator('[data-ui-model-search]:visible'); await search.waitFor(); await search.fill(id);
  await search.press('ArrowDown'); await search.press('Enter');
  await expect(editor.locator('input[name="conversationModelId"]')).toHaveValue(id);
}
const backgroundGeometry = page => page.locator('[data-ui-provider-settings]').evaluate(node => {
  const box = selector => { const target = node.querySelector(selector), b = target.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; };
  return { heading: box('header'), list: box('[data-ui-provider-list]'), summary: box('[data-ui-provider-details]'), scroll: node.closest('[data-ui-settings-panel]')?.scrollTop ?? 0 };
});
try {
  for (const config of [{ width: 1440, mode: 'light', locale: 'zh-CN' }, { width: 1181, mode: 'dark', locale: 'en' }, { width: 1180, mode: 'light', locale: 'zh-CN' }, { width: 861, mode: 'dark', locale: 'en' }, { width: 860, mode: 'light', locale: 'zh-CN' }, { width: 561, mode: 'dark', locale: 'en' }, { width: 560, mode: 'light', locale: 'zh-CN' }, { width: 390, mode: 'dark', locale: 'en' }, { width: 390, height: 480, mode: 'light', locale: 'zh-CN', touch: true }]) {
    active = structuredClone(base); const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'reduce' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode; active.view.motion = 'reduce';
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage(), zh = config.locale === 'zh-CN', prefix = `${config.width}${config.height ? `x${config.height}` : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin + '?provider-flow=1'); await page.locator('[data-ui-composer] textarea').fill('保留主对话草稿');
    await respond(page, 'list', [{ ok: false, message: 'PRIVATE_PROVIDER_LIST' }]);
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, 'models');
    await page.locator('[data-ui-provider-load-error]').waitFor(); await photo(page, prefix + '-list-error'); await page.locator('[data-ui-action="retry-load-providers"]').click();
    await page.locator('[data-ui-provider-select="fixture-provider"]').waitFor();
    referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`; await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator('.app').getAttribute('data-sidebar') === 'closed') await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="models"]').click(); await settled(page); await settled(reference);
    for (const [name, actual, expected] of [
      ['heading', '[data-ui-provider-settings] [data-ui-settings-heading]', '#settings-page .page-head'], ['title', '[data-ui-provider-settings] h2', '#settings-page h1'],
      ['tray', '[data-ui-provider-list]', '#settings-page .set-group .tray'], ['row', '[data-ui-provider-select]', '#settings-page .row-wrap > .set-row'],
      ['mark', '[data-ui-provider-select] > span:first-child', '#settings-page .row-wrap .mark'], ['name', '[data-ui-provider-select] strong', '#settings-page .row-wrap .t-medium'],
      ['description', '[data-ui-provider-select] small', '#settings-page .row-wrap .grow p'], ['default', '[data-ui-provider-select] > span:nth-last-child(2)', '#settings-page .row-wrap .tag-accent'],
      ['add button', '[data-ui-action="add-provider"]', '#settings-page [data-dialog="d-provider"]'],
    ]) await compare(page, reference, config, name, actual, expected);
    const gap = await page.locator('[data-ui-provider-settings]').evaluate(node => node.querySelector('[data-ui-provider-list]').getBoundingClientRect().top - node.querySelector('header').getBoundingClientRect().bottom); assert.equal(gap, 20, 'no idle catalog row');
    await photo(page, prefix + '-list'); await page.locator('[data-ui-provider-select]').click(); await expect(page.locator('[data-ui-provider-select]')).toHaveAttribute('aria-expanded', 'true'); await photo(page, prefix + '-detail');
    const beforeEditor = await backgroundGeometry(page);
    await page.locator('[data-ui-provider-edit]').click(); await settled(page); assert.deepEqual(await backgroundGeometry(page), beforeEditor, 'edit preserves background geometry');
    await page.locator('[data-ui-editor-dialog] header button').click(); await settled(page);
    await expect(page.locator('[data-ui-provider-edit]')).toBeFocused(); assert.deepEqual(await backgroundGeometry(page), beforeEditor, 'edit close preserves background geometry');
    await page.locator('[data-ui-action="add-provider"]').click(); const editor = page.locator('[data-ui-editor-dialog]'), credential = editor.locator('input[name="credential"]');
    await settled(page); assert.deepEqual(await backgroundGeometry(page), beforeEditor, 'create preserves background geometry');
    await reference.locator('#settings-page [data-dialog="d-provider"]').click(); await page.mouse.move(0, 0); await reference.mouse.move(0, 0); await settled(page); await settled(reference);
    for (const [name, actual, expected] of [
      ['editor header', '[data-ui-editor-dialog] > header', '#d-provider .dialog-head'], ['preset', '[data-ui-provider-preset="openai"]', '#provider-presets [aria-checked="true"]'],
      ['preset mark', '[data-ui-provider-preset="openai"] > span', '#provider-presets [aria-checked="true"] .mark'], ['credential label', '[data-ui-provider-form] label > span:first-child', '#d-provider label'],
      ['credential', '[data-ui-provider-form] input[name="credential"]', '#pv-key'], ['save', '[data-ui-provider-form] button[type="submit"]', '#pv-save'],
    ]) await compare(page, reference, config, name, actual, expected);
    await photo(page, prefix + '-create');
    for (const preset of ['anthropic', 'deepseek', 'openai-compatible', 'openai']) {
      await editor.locator(`[data-ui-provider-preset="${preset}"]`).click(); await expect(credential).toHaveValue('');
      await credential.fill('fixture-preserved-secret'); if (preset === 'openai-compatible') await editor.locator('input[name="baseUrl"]').fill('https://fixture.invalid/v1');
      await selectModel(page, editor, { openai: 'gpt-react', anthropic: 'claude-fixture', deepseek: 'deepseek-fixture', 'openai-compatible': 'custom-fixture' }[preset]);
      await photo(page, prefix + '-' + preset);
    }
    const model = editor.locator('input[name="conversationModelId"]'), discover = editor.locator('[data-ui-action="discover-models"]');
    await respond(page, 'discover', [{ ok: false, message: 'PRIVATE_PROVIDER_DISCOVERY', hold: true }]); await discover.click(); await expect(discover).toBeDisabled(); await expect(credential).toHaveValue('fixture-preserved-secret');
    await page.evaluate(() => window.__lunarReleaseProvider('discover')); await editor.locator('[data-ui-discovery-status]').waitFor(); await expect(model).toHaveValue('gpt-react'); await photo(page, prefix + '-discovery-error');
    await respond(page, 'discover', [{ ok: true, result: { kind: 'assistant-host.provider-model-list', source: 'provider', models: [{ id: 'discovered-fixture' }] } }]); await discover.click();
    await selectModel(page, editor, 'discovered-fixture'); await expect(credential).toHaveValue('fixture-preserved-secret'); await photo(page, prefix + '-discovered');
    await respond(page, 'save', [{ ok: false, message: 'PRIVATE_PROVIDER_SAVE', hold: true }]); await editor.locator('button[type="submit"]').click(); await expect(credential).toBeDisabled();
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }); await page.keyboard.press('Escape'); await expect(editor).toBeVisible();
    await page.evaluate(() => window.__lunarReleaseProvider('save')); await editor.locator('[data-ui-form-actions] [role="alert"]').waitFor(); await expect(credential).toHaveValue('fixture-preserved-secret'); await photo(page, prefix + '-save-error');
    const save = await page.evaluate(() => window.__lunarProviderCalls.find(call => call.method === 'save').request); assert.equal(save.conversationModelId, 'discovered-fixture'); assert.equal(save.credential, 'fixture-preserved-secret');
    assert.equal(await page.evaluate(() => window.__lunarProviderCalls.filter(call => call.method === 'save').length), 1);
    await editor.locator('header button').click(); const discard = page.locator('[data-ui-settings-confirmation="provider-discard"]'); await discard.waitFor(); await discard.locator('[data-ui-action="keep-provider-draft"]').click(); await expect(credential).toHaveValue('fixture-preserved-secret');
    await editor.locator('header button').click(); await discard.locator('[data-ui-action="discard-provider-draft"]').click(); await editor.waitFor({ state: 'detached' });
    await expect(page.locator('[data-ui-action="add-provider"]')).toBeFocused(); assert.deepEqual(await backgroundGeometry(page), beforeEditor, 'discard restores original expanded provider');
    await respond(page, 'refresh', [{ ok: false, message: 'PRIVATE_PROVIDER_CATALOG', hold: true }]); await page.locator('[data-ui-action="refresh-model-catalog"]').click();
    await page.locator('[data-ui-action="add-provider"]').click(); await credential.fill('refresh-preserved-secret'); await selectModel(page, editor, 'gpt-react');
    await page.evaluate(() => window.__lunarReleaseProvider('refresh'));
    await expect(page.locator('[data-ui-catalog-feedback]')).toHaveAttribute('data-failed', 'true'); await expect(credential).toHaveValue('refresh-preserved-secret'); await expect(model).toHaveValue('gpt-react');
    await photo(page, prefix + '-refresh-error-draft');
    await editor.locator('header button').click(); await discard.locator('[data-ui-action="discard-provider-draft"]').click(); await editor.waitFor({ state: 'detached' });
    await respond(page, 'refresh', [{ ok: true, result: { kind: 'web.model-catalog-refreshed', revision: 'fixture-new', providerCount: 1, modelCount: 1, suggestions: { 'openai-compatible': ['refreshed-custom'] } }, hold: true }]);
    await page.locator('[data-ui-action="refresh-model-catalog"]').click(); await page.locator('[data-ui-action="add-provider"]').click();
    await editor.locator('[data-ui-provider-preset="openai-compatible"]').click(); await editor.locator('input[name="baseUrl"]').fill('https://custom.fixture.invalid/v1'); await credential.fill('custom-fixture-secret'); await selectModel(page, editor, 'custom-fixture');
    await page.evaluate(() => window.__lunarReleaseProvider('refresh')); await expect(page.locator('[data-ui-catalog-feedback]')).not.toHaveAttribute('data-failed', 'true');
    await expect(credential).toHaveValue('custom-fixture-secret'); await expect(model).toHaveValue('custom-fixture');
    await respond(page, 'discover', [{ ok: true, result: { kind: 'assistant-host.provider-model-list', source: 'provider', models: [{ id: 'stale-custom' }] }, hold: true }]); await discover.click();
    await editor.locator('input[name="baseUrl"]').fill('https://replacement.fixture.invalid/v1'); await page.evaluate(() => window.__lunarReleaseProvider('discover')); await settled(page);
    await expect(credential).toHaveValue(''); await expect(model).toHaveValue('custom-fixture'); await expect(page.locator('body')).not.toContainText('stale-custom');
    await credential.fill('custom-final-secret'); await respond(page, 'discover', [{ ok: true, result: { kind: 'assistant-host.provider-model-list', source: 'provider', models: [] } }]); await discover.click(); await expect(model).toHaveValue('custom-fixture');
    await editor.locator('[data-ui-action="enter-model-id"]').click(); await editor.locator('input[name="conversationModelId"]').fill('custom/exact-model');
    await editor.locator('[data-ui-provider-advanced] > [data-ui-disclosure-trigger]').click();
    await editor.locator('input[name="conversationInputImage"]').check(); await editor.locator('input[name="conversationToolCalling"]').check();
    await editor.locator('[data-ui-select="conversationReasoningKind"]').click(); await page.locator('[data-ui-select-option="openai-effort"]:visible').click();
    await editor.locator('input[name="conversationReasoningValues"]').fill('low, medium, high'); await editor.locator('input[name="imageGenerationModelId"]').fill('image/custom');
    await editor.locator('input[name="imageGenerationAcceptsImages"]').check(); await photo(page, prefix + '-custom-advanced');
    const saved = { connectionId: 'saved-fixture', providerId: 'openai-compatible', presetId: 'openai-compatible', active: false, credentialConfigured: true, baseUrl: 'https://replacement.fixture.invalid/v1', endpoints: [{ id: 'saved-chat', active: false, protocol: { id: 'openai.chat.completions' }, model: { id: 'custom/exact-model', operations: ['conversation'], inputModalities: ['text', 'image'], outputModalities: ['text'], features: ['tool_calling', 'reasoning'] } }] };
    const previous = { connectionId: 'fixture-provider', providerId: 'openai', presetId: 'openai', active: true, credentialConfigured: true, endpoints: [{ id: 'endpoint_react', protocol: { id: 'openai.chat.completions' }, active: true, model: { id: 'gpt-react', operations: ['conversation'], inputModalities: ['text'], outputModalities: ['text'], features: ['tool_calling'] } }] };
    await respond(page, 'save', [{ ok: true, result: { kind: 'web.provider-mutated', providers: { kind: 'assistant-host.configured-provider-list', providers: [previous, saved] }, snapshot: active } }]);
    await editor.locator('button[type="submit"]').click(); await editor.waitFor({ state: 'detached' });
    const savedRequest = await page.evaluate(() => window.__lunarProviderCalls.filter(call => call.method === 'save').at(-1).request);
    assert.deepEqual(savedRequest, { presetId: 'openai-compatible', conversationModelId: 'custom/exact-model', baseUrl: 'https://replacement.fixture.invalid/v1', credential: 'custom-final-secret', conversationInputModalities: ['text', 'image'], conversationFeatures: ['tool_calling'], conversationReasoning: { kind: 'openai-effort', options: ['low', 'medium', 'high'].map(value => ({ id: value, value })) }, conversationReasoningTemplate: null, imageGenerationModelId: 'image/custom', imageGenerationAcceptsImages: true, makeConversationActive: false });
    await expect(page.locator('[data-ui-provider-select="saved-fixture"]')).toBeFocused().catch(async error => {
      await writeFile(join(out, prefix + '-focus-error.json'), JSON.stringify(await page.evaluate(() => ({ active: document.activeElement?.outerHTML, row: document.querySelector('[data-ui-provider-select="saved-fixture"]')?.outerHTML, parent: document.querySelector('[data-ui-provider-settings]')?.parentElement?.outerHTML.slice(0, 1200) })), null, 2)); throw error;
    }); await expect(page.locator('[data-ui-provider-select="saved-fixture"]')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('body')).not.toContainText('custom-final-secret'); await photo(page, prefix + '-saved');
    if (await page.locator('[data-ui-settings-navigation-open]').isVisible()) await page.locator('[data-ui-settings-navigation-open]').click(); await page.locator('[data-ui-action="close-settings"]').click(); await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('保留主对话草稿');
    evidence.paths.push({ config, listRetry: true, listDetail: true, presets: 4, modelSearchKeyboard: true, discoveryFailureSuccessEmptyStale: true, preservedCredential: true, busyEscape: true, saveFailureSuccess: true, dirtyDiscard: true, stableBackground: true, refreshFailureSuccess: true, manualCustomCapabilitiesExactPayload: true, savedFocus: true, mainDraft: true });
    await context.close();
  }
  for (const width of [1440, 390]) {
    active = structuredClone(base); const preferences = { ...active.status.value.state.preferences, language: 'zh-CN', theme: 'light', motion: 'full' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = 'light'; active.view.motion = 'full';
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'no-preference' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage();
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin + '?provider-flow=1'); await page.locator('[data-ui-composer] textarea').waitFor();
    if (width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, 'models');
    referenceUrl.search = 'quiet=1&motion=full&mode=light'; await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator('.app').getAttribute('data-sidebar') === 'closed') await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="models"]').click(); await settled(page); await settled(reference);
    const freeze = async (target, selector) => {
      await target.waitForFunction(selector => document.querySelector(selector)?.getAnimations({ subtree: true }).filter(a => ['grid-template-rows', 'opacity', 'translate', 'transform'].includes(a.transitionProperty)).length === 4, selector);
      await target.locator(selector).first().evaluate(node => { window.__modelMotion = node.getAnimations({ subtree: true }).filter(a => ['grid-template-rows', 'opacity', 'translate', 'transform'].includes(a.transitionProperty)); for (const a of window.__modelMotion) a.pause(); });
    };
    const sample = (target, time) => target.evaluate(time => window.__modelMotion.map(animation => {
      animation.currentTime = time; const timing = animation.effect.getTiming(), property = animation.transitionProperty;
      const value = property === 'grid-template-rows' ? undefined : getComputedStyle(animation.effect.target).getPropertyValue(property);
      return { property, duration: timing.duration, delay: timing.delay, easing: timing.easing, progress: animation.effect.getComputedTiming().progress, ...(value === undefined ? {} : { value: property === 'transform' && value === 'none' ? 'matrix(1, 0, 0, 1, 0, 0)' : value }) };
    }).sort((a, b) => a.property.localeCompare(b.property)), time);
    for (const direction of ['open', 'close']) {
      await page.locator('[data-ui-provider-select="fixture-provider"]').click(); await freeze(page, '[data-ui-provider="fixture-provider"]');
      if (direction === 'close') await expect(page.locator('[data-ui-provider-panel="fixture-provider"]')).toHaveAttribute('inert', '');
      await reference.locator('#settings-page .row-wrap > .set-row').first().click(); await freeze(reference, '#settings-page .row-wrap');
      for (const fraction of [0, .25, .5, .75, 1]) {
        const actual = await sample(page, fraction * 420), expected = await sample(reference, fraction * 420);
        assert.deepEqual(actual, expected, `${width}: disclosure ${direction} at ${fraction}`); evidence.comparisons.push({ width, name: 'provider disclosure motion', direction, fraction, actual, expected });
        for (const [target, label] of [[page, 'production'], [reference, 'reference']]) { const name = `${width}-${direction}-${fraction}-${label}`; await target.screenshot({ path: join(out, name + '.png') }); evidence.screenshots.push(name); }
      }
      await page.evaluate(() => window.__modelMotion.forEach(a => a.finish())); await reference.evaluate(() => window.__modelMotion.forEach(a => a.finish())); await settled(page); await settled(reference);
    }
    await expect(page.locator('[data-ui-provider-panel="fixture-provider"]')).toBeHidden();
    preferences.motion = 'reduce'; active.view.motion = 'reduce'; await page.evaluate(value => window.__lunarPublishSnapshot(value), active); await page.locator('[data-ui-assistant-shell][data-motion="reduce"]').waitFor();
    await page.locator('[data-ui-provider-select="fixture-provider"]').click(); assert.equal(await page.locator('[data-ui-provider="fixture-provider"]').evaluate(node => node.getAnimations({ subtree: true }).length), 0);
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' }); preferences.motion = 'full'; active.view.motion = 'full'; await page.evaluate(value => window.__lunarPublishSnapshot(value), active);
    await page.locator('[data-ui-provider-select="fixture-provider"]').click(); await expect(page.locator('[data-ui-provider-panel="fixture-provider"]')).toBeHidden(); await photo(page, `${width}-reduced-forced-colors`);
    evidence.paths.push({ width, path: 'provider disclosure/chevron both directions at 0/25/50/75/100%; actual content heights differ; app/system reduced motion and forced colors' }); await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally {
  await writeFile(join(out, 'model-settings.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done));
}
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests.length }));
