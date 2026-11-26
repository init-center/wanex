import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: workbench.mjs <fixtures> <output>');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], errors: [], externalRequests: [], scope: 'production renderer, actual CSP, controlled workbench bridge; no browser navigation, shell, user store or OS effects' };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split('?')[0];
    if (name === 'fixture.json') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(active)); }
    if (['assistants.json', 'resources.json'].includes(name)) { res.setHeader('Content-Type', 'application/json'); return res.end(await readFile(join(fixtures, name))); }
    if (name === 'assets/terminal.html') { res.setHeader('Content-Type', 'text/html'); return res.end('<!doctype html><html><body></body></html>'); }
    if (['app.js', 'app.css'].includes(name)) { res.setHeader('Content-Type', name.endsWith('css') ? 'text/css' : 'application/javascript'); return res.end(await readFile(join(out, name))); }
    if (name.startsWith('bytes/')) { res.setHeader('Content-Type', 'text/plain'); return res.end(await readFile(join(fixtures, name.slice(6) + '.bytes'))); }
    res.setHeader('Content-Security-Policy', "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve('apps/desktop/package.json'))('@playwright/test');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const configs = [{ width: 1440, mode: 'light', locale: 'zh-CN' }, { width: 1181, mode: 'dark', locale: 'en' }, { width: 1180, mode: 'light', locale: 'zh-CN' }, { width: 861, mode: 'dark', locale: 'en' }, { width: 860, mode: 'light', locale: 'zh-CN' }, { width: 561, mode: 'dark', locale: 'en' }, { width: 560, mode: 'light', locale: 'zh-CN' }, { width: 390, mode: 'dark', locale: 'en' }, { width: 390, height: 480, mode: 'light', locale: 'zh-CN', touch: true }];
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, padding: s.padding, color: s.color, background: s.backgroundColor, size: s.fontSize, family: s.fontFamily, weight: s.fontWeight, line: s.lineHeight, gap: s.gap }; };
const panel = page => page.locator('[data-ui-workbench]');
const tab = (page, name) => panel(page).getByRole('tab', { name, exact: true });
const label = (config, zh, en) => config.locale === 'zh-CN' ? zh : en;
async function photo(page, name) { await page.screenshot({ path: join(out, name + '.png') }); evidence.screenshots.push(name); }
async function settle(page) { await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => {}))); }); }
async function compare(page, reference, config, stage) {
  await page.mouse.move(0, 0); await reference.mouse.move(0, 0); await settle(page); await settle(reference);
  for (const [name, a, e] of [['header', '[data-ui-workbench] > header', '.panel-head'], ['strip', '[data-ui-workbench] [role="tablist"]', '#ptabs'], ['tab', '[data-ui-workbench] [role="tab"][aria-selected="true"]', '#ptabs [role="tab"][aria-selected="true"]'], ['wrapper', '[data-ui-workbench] [role="tab"][aria-selected="true"]', '#ptabs [role="tab"][aria-selected="true"]']]) {
    const actual = await page.locator(a).evaluate(name === 'wrapper' ? node => { const s = getComputedStyle(node.parentElement); return { background: s.backgroundColor, radius: s.borderRadius, height: s.height }; } : inspect);
    const expected = await reference.locator(e).evaluate(name === 'wrapper' ? node => { const s = getComputedStyle(node.parentElement); return { background: s.backgroundColor, radius: s.borderRadius, height: s.height }; } : inspect);
    if (config.touch && name === 'wrapper') expected.height = '44px';
    assert.deepEqual(actual, expected, `${config.width} ${stage} ${name}`); evidence.comparisons.push({ config, stage, name, actual, expected });
  }
  const actual = await panel(page).boundingBox(), expected = await reference.locator('.panel-inner').boundingBox();
  for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(actual[key] - expected[key]) < 1, `${config.width} ${stage} panel ${key}: ${actual[key]} vs ${expected[key]}`);
  const surface = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, color: s.color, background: s.backgroundColor, shadow: s.boxShadow }; };
  assert.deepEqual(await panel(page).evaluate(surface), await reference.locator('.panel-inner').evaluate(surface), 'sheet surface');
  evidence.comparisons.push({ config, stage, name: 'panel geometry', actual, expected });
  const position = await panel(page).locator('header').evaluate(node => { const strip = node.querySelector('[role="tablist"]').getBoundingClientRect(), add = node.querySelector('[data-ui-workbench-add]').getBoundingClientRect(), close = node.querySelector('[data-ui-close-workbench]').getBoundingClientRect(); return { strip: strip.right, add: add.x, end: add.right, close: close.x }; });
  const referencePosition = await reference.locator('.panel-head').evaluate(node => { const strip = node.querySelector('[role="tablist"]').getBoundingClientRect(), add = node.querySelector('.ptabs-add').getBoundingClientRect(), close = node.querySelector('[data-action="close-panel"]').getBoundingClientRect(); return { strip: strip.right, add: add.x, end: add.right, close: close.x }; });
  if (!config.touch) for (const key of ['strip', 'add', 'end', 'close']) assert.ok(Math.abs(position[key] - referencePosition[key]) < 1, `${stage} ${key} position: ${JSON.stringify({ position, referencePosition })}`);
  evidence.comparisons.push({ config, stage, name: 'header positions', actual: position, expected: referencePosition });
  const icon = node => { const s = getComputedStyle(node); return { width: s.width, height: s.height, viewBox: node.getAttribute('viewBox'), stroke: s.strokeWidth, shapes: [...node.children].map(child => [child.tagName, [...child.attributes].map(a => [a.name, a.value]).sort()]) }; };
  for (const [name, a, e] of [['selected', '[role="tab"][aria-selected="true"] > svg', '[role="tab"][aria-selected="true"] > svg'], ['add', '[data-ui-workbench-add] > svg', '.ptabs-add > svg'], ['close', '[data-ui-close-workbench] > svg', '[data-action="close-panel"] > svg']]) {
    const actual = await panel(page).locator(a).evaluate(icon), expected = await reference.locator('.panel-head').locator(e).evaluate(icon);
    assert.deepEqual(actual, expected, `${stage} ${name} icon`); evidence.comparisons.push({ config, stage, name: name + ' icon', actual, expected });
  }
  assert.ok(position.end <= position.close && actual.x >= 0 && actual.x + actual.width <= config.width, 'controls within panel');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no horizontal document overflow');
}
async function createTool(page, config, kind) {
  await page.locator('[data-ui-workbench-add]').click();
  await page.getByRole('menuitem', { name: kind === 'browser' ? label(config, '浏览器', 'Browser') : label(config, '终端', 'Terminal'), exact: true }).click();
  await expect(panel(page).locator('[role="tab"][aria-selected="true"]')).toBeFocused();
}
async function bridge(context) {
  await context.addInitScript(() => {
    const calls = [], listeners = new Set();
    window.__workbenchCalls = calls;
    window.__workbenchEvent = event => { for (const listen of listeners) listen(event); };
    window.wanexWorkbench = { subscribe: listen => { listeners.add(listen); return () => listeners.delete(listen); }, request: async input => {
      calls.push(input);
      if (input.type === 'browser-create') return { title: '', url: '', loading: false, back: false, forward: false };
      if (input.type === 'terminal-open') return { cwd: '/fixture/project' };
      if (input.type === 'browser-extract') return { title: 'Fixture page', url: 'https://fixture.invalid/', text: 'Explicit page text' };
    } };
  });
}
try {
  for (const config of configs) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'reduce' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode; active.view.motion = 'reduce';
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    await bridge(context);
    const page = await context.newPage(), reference = await context.newPage(), prefix = `${config.width}${config.height ? 'x' + config.height : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin); const draft = page.locator('[data-ui-composer] textarea'); await draft.fill('保留工作面主草稿');
    const opener = page.locator('[data-ui-action="open-results"]'); await opener.click();
    const results = label(config, '成果', 'Results'), goal = label(config, '目标', 'Goal');
    const referenceUrl = pathToFileURL(referencePath); referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}&panel=results`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !!window.WX_APP);
    // Reference labels are Chinese; typography and geometry are compared using the same labels.
    await reference.evaluate(({ results, goal }) => { document.querySelector('[data-pane-tab="results"] span').textContent = results; document.querySelector('[data-pane-tab="goal"] span').textContent = goal; }, { results, goal });
    await compare(page, reference, config, 'ordinary');
    const sheetBefore = await page.locator('[data-ui-topbar]').boundingBox();
    await photo(page, prefix + '-ordinary'); await photo(reference, prefix + '-ordinary-reference');
    await tab(page, results).focus(); await tab(page, results).press('ArrowRight'); await expect(tab(page, goal)).toBeFocused();
    await tab(page, goal).evaluate(node => { for (const key of ['Escape', 'ArrowRight']) node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, isComposing: true })); });
    await expect(tab(page, goal)).toBeFocused(); await expect(panel(page)).toBeVisible();
    await tab(page, goal).press('Home'); await expect(tab(page, results)).toBeFocused(); await tab(page, results).press('End'); await expect(tab(page, goal)).toBeFocused();
    await createTool(page, config, 'browser');
    await reference.evaluate(() => window.WX_APP.openTool('browser'));
    await reference.evaluate(({ results, goal, browser }) => { document.querySelector('[data-pane-tab="results"] span').textContent = results; document.querySelector('[data-pane-tab="goal"] span').textContent = goal; document.querySelector('[data-pane-tab^="tool:"] span').textContent = browser; }, { results, goal, browser: label(config, '浏览器', 'Browser') });
    await compare(page, reference, config, 'browser');
    if (config.width <= 1180) { const after = await page.locator('[data-ui-topbar]').boundingBox(); assert.deepEqual(after, sheetBefore, 'overlay must not squeeze main sheet'); }
    await photo(page, prefix + '-browser'); await photo(reference, prefix + '-browser-reference');
    if (!config.touch && config.width * .44 >= 360) {
      for (const [name, a, e] of [['browser bar', '.workbench-browser-bar', '.browser-bar'], ['browser address', '.workbench-browser-bar input', '.browser-url input'], ['browser action', '.workbench-adopt', '[data-pin]']]) {
        const actual = await page.locator(a).evaluate(inspect), expected = await reference.locator(e).evaluate(inspect);
        assert.deepEqual(actual, expected, name); evidence.comparisons.push({ config, name, actual, expected });
      }
    }
    const address = panel(page).locator('[data-ui-browser-tool] input'); await address.fill('https://typed.invalid/');
    const controls = await page.locator('.workbench-browser-bar').evaluate(node => { const r = node.getBoundingClientRect(); return [...node.querySelectorAll('button, input')].map(child => { const c = child.getBoundingClientRect(); return { x: c.x - r.x, right: c.right - r.x, width: c.width, height: c.height, bar: r.width }; }); });
    assert.ok(controls.every(c => c.x >= 0 && c.right <= c.bar), 'every browser action remains inside its toolbar');
    if (config.touch) assert.ok(controls.every(c => c.width >= 44 && c.height >= 44), 'touch toolbar targets');
    const first = await panel(page).locator('[role="tab"][aria-selected="true"]').getAttribute('id');
    const browserNode = await panel(page).locator('[data-ui-browser-tool]').evaluateHandle(node => node);
    const toolId = first.slice(first.indexOf('-tab-') + 5);
    assert.equal(await page.evaluate(() => window.__workbenchCalls.filter(c => c.type === 'browser-extract').length), 0, 'never adopt implicitly');
    await address.press('Enter');
    assert.deepEqual(await page.evaluate(() => window.__workbenchCalls.filter(c => c.type === 'browser-navigate')), [{ type: 'browser-navigate', id: toolId, url: 'https://typed.invalid/' }]);
    const state = { title: 'Fixture page', url: 'https://typed.invalid/', loading: true, back: true, forward: false };
    await page.evaluate(({ id, state }) => window.__workbenchEvent({ id, state, kind: 'browser' }), { id: toolId, state });
    await panel(page).getByRole('button', { name: label(config, '停止', 'Stop'), exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.__workbenchCalls.filter(c => c.type === 'browser-action')), [{ type: 'browser-action', id: toolId, action: 'stop' }]);
    await page.evaluate(({ id, state }) => window.__workbenchEvent({ id, state, kind: 'browser' }), { id: toolId, state: { ...state, loading: false, failed: true } });
    await expect(panel(page).getByRole('alert')).toBeVisible();
    await expect(panel(page).getByRole('button', { name: label(config, '加入对话', 'Add to chat'), exact: true })).toBeDisabled();
    await photo(page, prefix + '-browser-error');
    await page.evaluate(({ id, state }) => window.__workbenchEvent({ id, state, kind: 'browser' }), { id: toolId, state: { ...state, loading: false, failed: false } });
    await panel(page).getByRole('button', { name: label(config, '加入对话', 'Add to chat'), exact: true }).click();
    assert.equal(await page.evaluate(() => window.__workbenchCalls.filter(c => c.type === 'browser-extract').length), 1, 'explicit extraction only');
    await createTool(page, config, 'terminal');
    await photo(page, prefix + '-terminal');
    await tab(page, label(config, '终端', 'Terminal')).press('ArrowLeft'); await expect(page.locator(`[id="${first}"]`)).toBeFocused();
    await expect(address).toHaveValue('https://typed.invalid/');
    assert.ok(await browserNode.evaluate(node => node.isConnected), 'switch retains browser DOM');
    await page.locator('[data-ui-close-workbench]').click(); await expect(panel(page)).toBeHidden(); await expect(opener).toBeFocused();
    await opener.click(); await expect(page.locator(`[id="${first}"]`)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue('https://typed.invalid/');
    assert.equal(await page.evaluate(() => window.__workbenchCalls.filter(c => c.type === 'browser-create').length), 1, 'hide/reopen does not replay create');
    const closeBrowser = page.locator(`[id="${first}"]`).locator('..').getByRole('button', { name: label(config, '关闭Fixture page', 'Close Fixture page'), exact: true });
    await closeBrowser.click(); await expect(tab(page, label(config, '终端', 'Terminal'))).toBeFocused();
    assert.equal(await page.evaluate(() => window.__workbenchCalls.filter(c => c.type === 'close').length), 1, 'exact browser cleanup');
    await page.locator('[data-ui-workbench-add]').click(); await expect(page.getByRole('menu')).toBeFocused(); await page.keyboard.press('Escape'); await expect(page.locator('[data-ui-workbench-add]')).toBeFocused(); await expect(panel(page)).toBeVisible();
    await panel(page).getByRole('button', { name: label(config, '关闭终端', 'Close Terminal'), exact: true }).click();
    await expect(tab(page, results)).toBeFocused(); await expect(panel(page).locator('[data-ui-terminal-tool]')).toHaveCount(0);
    assert.equal(await page.evaluate(() => window.__workbenchCalls.filter(c => c.type === 'close').length), 2, 'each tool closes once');
    await page.keyboard.press('Escape'); await expect(panel(page)).toBeHidden(); await expect(opener).toBeFocused();
    await expect(draft).toHaveValue('保留工作面主草稿\n\nFixture page\nhttps://fixture.invalid/\n\nExplicit page text');
    assert.deepEqual(await page.evaluate(() => window.__lunarActions.filter(c => !['read-group-folders', 'list-assistants', 'read-context-compaction'].includes(c.type))), [], 'no execution actions');
    evidence.paths.push({ config, checks: ['prototype shell/tab geometry', 'overlay without squeeze', 'Plus menu/focus', 'arrows/Home/End/IME', 'persistent tool DOM/address', 'hide/reopen without creation replay', 'exact cleanup/neighbor focus', 'menu Escape/panel Escape/opener', 'main draft'] });
    await context.close();
  }
  for (const width of [1440, 390]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: 'zh-CN', theme: 'light', motion: 'full' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = 'light'; active.view.motion = 'full';
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'no-preference' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    await bridge(context);
    const page = await context.newPage(), reference = await context.newPage();
    page.on('pageerror', error => evidence.errors.push(error.message));
    await page.goto(origin); await page.locator('[data-ui-action="open-results"]').waitFor();
    const referenceUrl = pathToFileURL(referencePath); referenceUrl.search = 'quiet=1&motion=full&mode=light'; await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !!window.WX_APP);
    await settle(page); await settle(reference);
    const freezePanel = async (target, selector) => {
      await target.waitForFunction(selector => document.querySelector(selector)?.getAnimations().filter(a => ['opacity', 'translate'].includes(a.transitionProperty)).length === 2, selector);
      await target.locator(selector).evaluate(node => { window.__panelMotion = node.getAnimations().filter(a => ['opacity', 'translate'].includes(a.transitionProperty)); window.__allPanelMotion = document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)); window.__allPanelMotion.forEach(a => a.pause()); });
    };
    const sample = (target, time) => target.evaluate(time => { window.__allPanelMotion.forEach(a => { a.currentTime = Math.min(time, a.effect.getComputedTiming().endTime); }); return window.__panelMotion.map(a => { const timing = a.effect.getTiming(), s = getComputedStyle(a.effect.target), property = a.transitionProperty; const value = s.display === 'none' ? a.effect.getKeyframes().at(-1)[property] : s.getPropertyValue(property); return { property, duration: timing.duration, easing: timing.easing, delay: timing.delay, value }; }).sort((a, b) => a.property.localeCompare(b.property)); }, time);
    for (const direction of ['open', 'close']) {
      if (direction === 'open') { await page.locator('[data-ui-action="open-results"]').click(); await freezePanel(page, '[data-ui-workbench]'); await reference.evaluate(() => document.querySelector('[data-action="panel-toggle"]').click()); }
      else { await page.locator('[data-ui-close-workbench]').click(); await freezePanel(page, '[data-ui-workbench]'); await reference.evaluate(() => document.querySelector('[data-action="close-panel"]').click()); }
      await freezePanel(reference, '.panel-inner');
      for (const fraction of [0, .25, .5, .75, 1]) {
        const actual = await sample(page, fraction * 460), expected = await sample(reference, fraction * 460);
        assert.deepEqual(actual, expected, `${width} ${direction} ${fraction}`); evidence.comparisons.push({ width, name: 'panel motion', direction, fraction, actual, expected });
        await photo(page, `${width}-${direction}-${fraction}-production`); await photo(reference, `${width}-${direction}-${fraction}-reference`);
      }
      await page.evaluate(() => window.__allPanelMotion.forEach(a => a.finish())); await reference.evaluate(() => window.__allPanelMotion.forEach(a => a.finish()));
    }
    // Same-progress reader motion on Results -> Goal, preserving the existing body node.
    await page.locator('[data-ui-action="open-results"]').click(); await reference.evaluate(() => document.querySelector('[data-action="panel-toggle"]').click()); await settle(page); await settle(reference);
    await tab(page, '目标').click(); await reference.evaluate(() => document.querySelector('[data-pane-tab="goal"]').click());
    const freezePane = async (target, selector) => { await target.locator(selector).evaluate(node => { window.__paneMotion = node.getAnimations().find(a => a.effect?.getKeyframes().some(k => k.transform)); window.__paneMotion.pause(); }); };
    await freezePane(page, '[data-ui-workbench-page]'); await freezePane(reference, '.pane[data-pane="goal"]');
    const paneSample = (target, time) => target.evaluate(time => { const a = window.__paneMotion; a.currentTime = time; const timing = a.effect.getTiming(), s = getComputedStyle(a.effect.target); return { duration: timing.duration, easing: timing.easing === 'linear' ? a.effect.getKeyframes()[0].easing : timing.easing, opacity: Number(s.opacity), matrix: Array.from(new DOMMatrix(s.transform === 'none' ? undefined : s.transform).toFloat64Array(), n => Number(n.toFixed(6))) }; }, time);
    for (const fraction of [0, .25, .5, .75, 1]) {
      const actual = await paneSample(page, fraction * 380), expected = await paneSample(reference, fraction * 380);
      assert.deepEqual(actual, expected, `${width} pane ${fraction}`); evidence.comparisons.push({ width, name: 'pane motion', fraction, actual, expected });
      await photo(page, `${width}-pane-${fraction}-production`); await photo(reference, `${width}-pane-${fraction}-reference`);
    }
    await page.evaluate(() => window.__paneMotion.finish());
    await createTool(page, { locale: 'zh-CN' }, 'browser'); await reference.evaluate(() => window.WX_APP.openTool('browser'));
    await freezePane(page, '[data-ui-workbench-tool-pane]:not([hidden])'); await freezePane(reference, '.pane-tool[data-active="true"]');
    for (const fraction of [0, .25, .5, .75, 1]) {
      const actual = await paneSample(page, fraction * 380), expected = await paneSample(reference, fraction * 380);
      assert.deepEqual(actual, expected, `${width} tool pane ${fraction}`); evidence.comparisons.push({ width, name: 'tool pane motion', fraction, actual, expected });
      await photo(page, `${width}-tool-pane-${fraction}-production`); await photo(reference, `${width}-tool-pane-${fraction}-reference`);
    }
    await page.evaluate(() => window.__paneMotion.finish()); await reference.evaluate(() => window.__paneMotion.finish());
    await tab(page, '成果').click(); await settle(page);
    const beforeMove = await page.evaluate(() => window.__workbenchCalls.filter(c => c.type === 'browser-bounds' && c.bounds).length);
    await tab(page, '浏览器').click(); await settle(page);
    await expect.poll(() => page.evaluate(() => window.__workbenchCalls.filter(c => c.type === 'browser-bounds' && c.bounds).length)).toBeGreaterThan(beforeMove + 2);
    const liveBounds = await page.locator('[data-ui-browser-viewport]').evaluate(node => { const r = node.getBoundingClientRect(); return { x: Math.ceil(r.x), y: Math.ceil(r.y), width: Math.max(0, Math.min(Math.floor(r.width), innerWidth - Math.ceil(r.x))), height: Math.max(0, Math.min(Math.floor(r.height), innerHeight - Math.ceil(r.y))) }; });
    await expect.poll(() => page.evaluate(() => window.__workbenchCalls.filter(c => c.type === 'browser-bounds').at(-1)?.bounds)).toEqual(liveBounds);
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' }); await tab(page, '成果').click();
    assert.ok(await panel(page).evaluate(node => node.getAnimations({ subtree: true }).every(a => Number(a.effect.getTiming().duration) <= .01)), 'reduced motion has no visible duration');
    await settle(page);
    await expect.poll(() => panel(page).evaluate(node => node.getAnimations({ subtree: true }).filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => ({ target: a.effect.target.tagName, property: a.transitionProperty, name: a.animationName, timing: a.effect.getTiming() })))).toEqual([]);
    await photo(page, `${width}-reduced-forced-colors`);
    evidence.paths.push({ width, checks: ['panel open/close at 0/25/50/75/100%', 'existing reader/tool pane motion at same progress', 'native rectangle follows finite pane motion and settles exactly', 'reduced motion and forced colors'] }); await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally { await writeFile(join(out, 'workbench.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done)); }
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests }));
