import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';
const fixtures = resolve('target/1936-lunar-repair'), out = resolve(process.argv[2] ?? 'target/1967-lunar-map/current');
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
let active, currentPage;
const evidence = { configurations: [], comparisons: [], motion: [], screenshots: [], errors: [], external: [], csp: [] };
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split('?')[0];
    if (name === 'fixture.json') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(active)); }
    if (['assistants.json', 'resources.json'].includes(name)) { res.setHeader('Content-Type', 'application/json'); return res.end(await readFile(join(fixtures, name))); }
    if (['app.js', 'app.css'].includes(name)) { res.setHeader('Content-Type', name.endsWith('css') ? 'text/css' : 'application/javascript'); return res.end(await readFile(join(out, name))); }
    res.setHeader('Content-Security-Policy', "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self'; frame-src 'self'");
    res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="app"></div><script type="module" src="/app.js"></script>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve('apps/desktop/package.json'))('@playwright/test');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const referenceURL = pathToFileURL('/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html').href;

function snapshot(cfg, count = 8) {
  const x = structuredClone(base), now = Date.now(), preferences = { ...x.status.value.state.preferences, theme: cfg.mode, language: cfg.locale, motion: 'full' };
  x.status.value.state.preferences = x.settings.value.renderer.preferences = preferences; Object.assign(x.view, preferences);
  x.conversation.historyRows = Array.from({ length: count }, (_, i) => [
    { id: `q-${i}`, kind: 'message', role: 'user', status: 'completed', createdAt: now + i * 2, updatedAt: now + i * 2, parts: [{ key: 'q', type: 'text', text: `问题 ${i + 1}：核对这一轮对话里的布局、边距、字体和实际交互。` }], capabilityRequests: [] },
    { id: `a-${i}`, kind: 'message', role: 'assistant', status: 'completed', createdAt: now + i * 2 + 1, updatedAt: now + i * 2 + 1, parts: [{ key: 'a', type: 'text', text: '保留真实会话的阅读位置。\n\n'.repeat(12) }], capabilityRequests: [] },
  ]).flat();
  x.conversation.operation.transcript.rows = x.conversation.historyRows.map(({ id, ...row }) => ({ key: id, ...row }));
  x.conversation.operation.transcript.totalRows = x.conversation.historyRows.length;
  return x;
}
async function settle(page) { await page.evaluate(async () => { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished.catch(() => {}))); }); }
const style = (n, props) => Object.fromEntries(props.map(p => [p, getComputedStyle(n).getPropertyValue(p)]));
async function compare(a, e, props, name, pseudo) {
  const read = pseudo ? (n, props) => Object.fromEntries(props.map(p => [p, getComputedStyle(n, '::after').getPropertyValue(p)])) : style;
  const actual = await a.evaluate(style, props), expected = await e.evaluate(read, props);
  evidence.comparisons.push({ name, actual, expected }); assert.deepEqual(actual, expected, name);
}
async function motion(actual, expected, props, name, pseudo = false) {
  const capture = (n, props) => {
    n._mapMotion = n.getAnimations({ subtree: true }).filter(a => props.includes(a.transitionProperty));
    for (const a of n._mapMotion) a.pause();
    return n._mapMotion.map(a => ({ property: a.transitionProperty, timing: a.effect.getTiming() })).sort((a, b) => a.property.localeCompare(b.property));
  };
  const aTiming = await actual.evaluate(capture, props), eTiming = await expected.evaluate(capture, props);
  assert(aTiming.length, name + ' is animated'); assert.deepEqual(aTiming, eTiming, name + ' timing');
  const frames = [];
  for (const progress of [0, .25, .5, .75, 1]) {
    const sample = (n, { props, progress, pseudo }) => {
      for (const a of n._mapMotion) { const t = a.effect.getTiming(); a.currentTime = t.delay + Number(t.duration) * progress; }
      return Object.fromEntries(props.map(p => [p, getComputedStyle(n, pseudo ? '::after' : null).getPropertyValue(p)]));
    };
    const a = await actual.evaluate(sample, { props, progress }), e = await expected.evaluate(sample, { props, progress, pseudo });
    assert.deepEqual(a, e, name + ' ' + progress); frames.push({ progress, actual: a, expected: e });
  }
  evidence.motion.push({ name, timing: aTiming, frames });
  for (const node of [actual, expected]) await node.evaluate(n => { for (const a of n._mapMotion) a.finish(); });
}
async function photo(page, name) { await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' }); evidence.screenshots.push(name); }
try {
  for (const cfg of [{ width: 1440, mode: 'light', locale: 'zh-CN' }, { width: 861, height: 480, mode: 'dark', locale: 'en' }, { width: 860, mode: 'light', locale: 'zh-CN' }, { width: 390, mode: 'dark', locale: 'en', touch: true }]) {
    active = snapshot(cfg); const context = await browser.newContext({ viewport: { width: cfg.width, height: cfg.height ?? 960 }, hasTouch: !!cfg.touch });
    const page = currentPage = await context.newPage(), ref = await context.newPage();
    await page.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : (evidence.external.push(r.request().url()), r.abort()));
    await page.addInitScript(() => { window._csp = []; document.addEventListener('securitypolicyviolation', e => window._csp.push(e.effectiveDirective)); });
    page.on('pageerror', e => evidence.errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') evidence.errors.push(m.text()); });
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill('保留地图导航时的草稿'); await ref.goto(referenceURL); await ref.waitForFunction(() => window.WX);
    await ref.evaluate(mode => { document.documentElement.dataset.mode = mode; document.documentElement.dataset.theme = 'moon'; document.querySelector('.cmap')?.remove(); const map = document.createElement('nav'); map.className = 'cmap'; for (let i = 0; i < 8; i++) { const b = document.createElement('button'); b.dataset.tip = `问题 ${i+1}`; b.append(document.createElement('i')); map.append(b); } document.querySelector('main.sheet').append(map); }, cfg.mode);
    const map = page.locator('[data-ui-conversation-map]'); await expect(map).toHaveCount(1);
    if (cfg.width <= 860) { await expect(map).toBeHidden(); await expect(ref.locator('.cmap')).toBeHidden(); evidence.configurations.push(cfg); await context.close(); continue; }
    await expect(map).toBeVisible(); await settle(page);
    await compare(map, ref.locator('.cmap'), ['width', 'padding', 'gap'], `${cfg.width}-map`);
    const center = await map.evaluate(n => { const b = n.getBoundingClientRect(); return b.y + b.height / 2; });
    const expectedCenter = await ref.locator('.cmap').evaluate(n => { const b = n.getBoundingClientRect(); return b.y + b.height / 2; });
    assert(Math.abs(center - expectedCenter) < .5, `sheet center ${center} vs ${expectedCenter}`);
    const button = map.locator('button').first(), original = ref.locator('.cmap button').first(); await button.hover(); await original.hover();
    await motion(button.locator('> span').first(), original.locator('i'), ['width'], `${cfg.width}-tick`);
    await motion(button.locator('[data-ui-map-preview]'), original, ['opacity', 'translate'], `${cfg.width}-tip`, true);
    await settle(page); await settle(ref);
    await compare(button.locator('> span').first(), original.locator('i'), ['width', 'height', 'background-color', 'border-radius'], 'hover tick');
    const tip = button.locator('[data-ui-map-preview]'); await expect(tip).toBeVisible();
    await compare(tip, original, ['font-size', 'line-height', 'font-weight', 'color', 'background-color', 'padding', 'border-radius'], 'tooltip', true);
    const boxes = await button.evaluate(n => { const b = n.getBoundingClientRect(), t = n.querySelector('[role="tooltip"]').getBoundingClientRect(); return { cy: b.y + b.height / 2, tip: t.y + t.height / 2, gap: b.x - t.right }; });
    assert(Math.abs(boxes.cy - boxes.tip) < .1 && Math.abs(boxes.gap - 8) < .1, 'tooltip follows this marker');
    await photo(page, `${cfg.width}-${cfg.mode}-hover`);
    await button.focus(); await page.keyboard.press('End'); await expect(map.locator('button').last()).toBeFocused(); await page.keyboard.press('Home'); await expect(button).toBeFocused(); await page.keyboard.press('ArrowDown'); await expect(map.locator('button').nth(1)).toBeFocused();
    await page.keyboard.press('Escape'); await expect(map.locator('[data-ui-map-preview][aria-hidden="false"]')).toHaveCount(0);
    await page.keyboard.press('Enter'); await expect.poll(() => page.locator('[data-ui-conversation-row="q-1"]').evaluate(n => Math.abs(n.getBoundingClientRect().top - document.querySelector('[data-ui-conversation-timeline]').getBoundingClientRect().top - 12))).toBeLessThan(2);
    await expect(map.locator('[data-ui-map-row="q-1"]')).toHaveAttribute('aria-current', 'location');
    await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('保留地图导航时的草稿');
    // Large histories stay virtualized; navigation explicitly reveals an absent row.
    active = snapshot(cfg, 40); await page.evaluate(x => window.__lunarPublishSnapshot(x), active); await expect(map.locator('button')).toHaveCount(40); await settle(page);
    await expect(page.locator('[data-ui-virtual-timeline]')).toHaveAttribute('data-ui-virtual-timeline', 'true');
    assert(await page.locator('[data-ui-timeline-item]').count() < 30);
    const missing = await page.evaluate(() => [...document.querySelectorAll('[data-ui-map-row]')].map(n => n.dataset.uiMapRow).find(id => !document.querySelector(`[data-ui-conversation-row="${id}"]`)));
    assert(missing); await page.locator(`[data-ui-map-row="${missing}"]`).click(); await expect(page.locator(`[data-ui-conversation-row="${missing}"]`)).toBeVisible();
    await expect(page.locator(`[data-ui-map-row="${missing}"]`)).toHaveAttribute('aria-current', 'location');
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(a => !['read-context-compaction'].includes(a.type)).length), 0, 'local navigation performs no action or replay');
    await photo(page, `${cfg.width}-${cfg.mode}-virtual`); await page.emulateMedia({ reducedMotion: 'reduce' });
    await map.locator('button').first().focus(); assert.equal(await map.locator('button > span').first().evaluate(n => n.getAnimations().length), 0);
    await page.emulateMedia({ forcedColors: 'active' }); await expect(map).toBeVisible();
    const reduced = structuredClone(active); reduced.view.motion = reduced.status.value.state.preferences.motion = reduced.settings.value.renderer.preferences.motion = 'reduce';
    await page.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'none' }); await page.evaluate(x => window.__lunarPublishSnapshot(x), reduced);
    await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute('data-motion', 'reduce');
    assert.equal(await map.locator('button > span').first().evaluate(n => getComputedStyle(n).transitionProperty), 'none');
    evidence.csp.push(...await page.evaluate(() => window._csp));
    evidence.configurations.push(cfg); await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.external, []); assert.deepEqual(evidence.csp, []);
  await writeFile(join(out, 'conversation-map.json'), JSON.stringify(evidence, null, 2)); console.log(JSON.stringify({ passed: true, configurations: evidence.configurations.length, comparisons: evidence.comparisons.length, motion: evidence.motion.length, screenshots: evidence.screenshots.length }));
} catch (error) { if (currentPage && !currentPage.isClosed()) { await currentPage.screenshot({ path: join(out, 'failure.png') }); await writeFile(join(out, 'failure.html'), await currentPage.content()); } throw error; }
finally { await browser.close(); await new Promise(done => server.close(done)); }
