import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';
const fixtures = resolve('target/1936-lunar-repair'), out = resolve(process.argv[2] ?? 'target/1966-lunar-statistics/current');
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
function snapshot(cfg) {
  const x = structuredClone(base), prefs = { ...x.status.value.state.preferences, theme: cfg.mode, language: cfg.locale, motion: 'full' };
  x.status.value.state.preferences = x.settings.value.renderer.preferences = prefs; x.view.theme = cfg.mode;
  x.conversation.operation.statistics = { scope: 'session', turns: 2, steps: 4, providerInvocations: 4, reportedInvocations: 4,
    totalTokens: 120000, inputTokens: 100000, outputTokens: 20000, reasoningTokens: 10000, cacheReadTokens: 80000, cacheWriteTokens: 0, cacheInputTokens: 100000,
    durationMs: 1500, toolDurationMs: 500, ttftDurationMs: 800, ttftSteps: 4, decodeDurationMs: 1000, decodeTokens: 236,
    contextUsage: { inputTokens: 60000, contextWindowTokens: 100000, systemPromptTokens: 1000, toolDefinitionTokens: 9000, conversationTokens: 50000 } };
  return x;
}
const idle = { kind: 'assistant.context-compaction', sessionId: 'session_react', state: 'idle', canCompact: true, sourceDigest: 'a'.repeat(64) };
async function respond(page, type, result, count = 1, ok = true, hold = false, next = active) {
  await page.evaluate(({ type, result, count, ok, hold, next }) => window.__lunarRespondActions(type, Array.from({ length: count }, () => ({ ok, hold, action: type, snapshot: next, ...(result ? { output: { kind: 'web.context-compaction', result } } : {}) }))), { type, result, count, ok, hold, next });
}
async function read(page, result) { await respond(page, 'read-context-compaction', result, 100); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); }
async function settle(node) { await node.evaluate(async n => { await Promise.all(n.getAnimations().filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished.catch(() => {}))); }); }
async function photo(page, name) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name + ' overflow');
  await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' }); evidence.screenshots.push(name);
}
const style = (n, props) => Object.fromEntries(props.map(p => [p, getComputedStyle(n).getPropertyValue(p)]));
async function compare(actual, expected, props, name) {
  const a = await actual.evaluate(style, props), e = await expected.evaluate(style, props);
  evidence.comparisons.push({ name, actual: a, expected: e }); assert.deepEqual(a, e, name);
}
async function motion(actual, expected, props, name) {
  for (const node of [actual, expected]) await node.evaluate(n => { n._motions = n.getAnimations().filter(a => a.constructor.name === 'CSSAnimation' || a.effect.getKeyframes().some(f => f.scale)); for (const a of n._motions) a.pause(); if (!n._motions.length) throw new Error('Missing authored motion'); });
  const aTime = await actual.evaluate(n => n._motions[0].effect.getTiming().duration), eTime = await expected.evaluate(n => n._motions[0].effect.getTiming().duration);
  assert.equal(aTime, eTime, name + ' duration');
  const frames = [];
  for (const progress of [0, .25, .5, .75, 1]) {
    const sample = (n, { progress, props }) => { for (const a of n._motions) a.currentTime = Number(a.effect.getTiming().duration) * progress; return Object.fromEntries(props.map(p => [p, getComputedStyle(n).getPropertyValue(p)])); };
    const a = await actual.evaluate(sample, { progress, props }), e = await expected.evaluate(sample, { progress, props });
    assert.deepEqual(a, e, `${name} ${progress}`); frames.push({ progress, actual: a, expected: e });
  }
  evidence.motion.push({ name, duration: aTime, frames });
  for (const node of [actual, expected]) await node.evaluate(n => { for (const a of n._motions) Number.isFinite(a.effect.getComputedTiming().endTime) ? a.finish() : a.cancel(); });
}
try {
  for (const cfg of [{ width: 1440, mode: 'light', locale: 'zh-CN' }, { width: 1440, mode: 'dark', locale: 'en' }, { width: 390, height: 480, touch: true, mode: 'light', locale: 'zh-CN' }, { width: 390, touch: true, mode: 'dark', locale: 'en' }]) {
    active = snapshot(cfg);
    const context = await browser.newContext({ viewport: { width: cfg.width, height: cfg.height ?? 960 }, hasTouch: !!cfg.touch, reducedMotion: 'no-preference' });
    const page = currentPage = await context.newPage(), ref = await context.newPage();
    await page.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : (evidence.external.push(r.request().url()), r.abort()));
    await page.addInitScript(() => { window._csp = []; document.addEventListener('securitypolicyviolation', e => window._csp.push(e.effectiveDirective)); });
    page.on('pageerror', e => evidence.errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') evidence.errors.push(m.text()); });
    await page.goto(origin); await ref.goto(referenceURL); await ref.waitForFunction(() => window.WX);
    await ref.evaluate(mode => { document.documentElement.dataset.mode = mode; document.documentElement.dataset.theme = 'moon'; }, cfg.mode);
    const prefix = `${cfg.width}-${cfg.mode}-${cfg.locale}`, draft = page.locator('[data-ui-composer] textarea'); await draft.fill('保持草稿');
    await read(page, idle);
    const popup = page.locator('[data-ui-statistics-details][data-open]');
    for (const [kind, id] of [['usage', '#m-tokens'], ['performance', '#m-runs']]) {
      const trigger = page.locator(`[data-ui-statistics-trigger="${kind}"]`);
      if (!(await trigger.isVisible())) { assert.equal(kind, 'performance'); continue; }
      await trigger.focus(); await page.keyboard.press('Enter'); await expect(popup).toBeVisible(); await settle(popup);
      await ref.locator(id).evaluate(n => { n.showPopover(); }); await settle(ref.locator(id));
      await compare(popup, ref.locator(id), ['width', 'padding', 'border-width', 'border-radius', 'background-color', 'box-shadow'], prefix + '-' + kind + '-surface');
      await compare(popup.locator('h2'), ref.locator(id + ' h3'), ['font-size', 'line-height', 'font-weight', 'color', 'margin-bottom'], prefix + '-' + kind + '-title');
      await compare(popup.locator('dl > div').first(), ref.locator(id + ' .kv').first(), ['padding', 'gap', 'font-size', 'line-height', 'color'], prefix + '-' + kind + '-row');
      await compare(popup.locator('dd').first(), ref.locator(id + ' b').first(), ['font-size', 'font-weight', 'color'], prefix + '-' + kind + '-value');
      if (kind === 'usage') {
        await compare(popup.locator('[data-ui-usage-subset]').first(), ref.locator(id + ' .sub').first(), ['padding-inline-start', 'font-size', 'color'], prefix + '-subset');
        await compare(popup.locator('[data-ui-usage-subset] dd').first(), ref.locator(id + ' .sub b').first(), ['font-weight', 'color'], prefix + '-subset-value');
        await expect(popup).toContainText('120,000 tok'); await expect(popup).toContainText('80%'); assert(!(await popup.textContent()).includes('~'));
      } else { await expect(popup).toContainText('236 tok/s'); await expect(popup).toContainText('0.2'); }
      await photo(page, prefix + '-' + kind); await page.keyboard.press('Escape'); await expect(popup).toHaveCount(0); await expect(trigger).toBeFocused(); await ref.locator(id).evaluate(n => n.hidePopover());
    }
    const trigger = page.locator('[data-ui-statistics-trigger="context"]'); await trigger.focus(); await page.keyboard.press('Enter'); await expect(popup).toBeVisible(); await settle(popup);
    await ref.locator('#m-context').evaluate(n => n.showPopover()); await settle(ref.locator('#m-context'));
    await compare(popup, ref.locator('#m-context'), ['width', 'padding', 'border-radius', 'background-color', 'box-shadow'], prefix + '-context-surface');
    await compare(trigger, ref.locator('#ctx-stat').locator('..'), ['font-size', 'font-weight', 'line-height', 'border-radius', 'padding', 'gap'], prefix + '-footer-trigger');
    await compare(trigger.locator('[data-ui-moon]'), ref.locator('#ctx-moon'), ['width', 'height'], prefix + '-footer-moon');
    await compare(popup.locator('[data-ui-context-part="system"]'), ref.locator('.ctx-row[data-k="system"]'), ['font-size', 'padding', 'gap', 'color'], prefix + '-context-row');
    await ref.locator('#ctx-bar').evaluate(n => [...n.children].forEach((child, i) => child.style.setProperty('--w', ['1%', '9%', '50%'][i])));
    await settle(ref.locator('#ctx-bar i').last());

    await expect(popup.locator('[data-ui-compact-context]')).toBeEnabled();
    await expect(popup.locator('button')).toHaveCount(1);
    await expect(popup.locator('[title], [data-hint]')).toHaveCount(0);
    if (!cfg.touch) await popup.locator('[data-ui-compact-context]').hover();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await photo(page, prefix + '-context-idle');
    const geometry = () => page.locator('[data-ui-composer]').evaluate(n => ({ y: n.getBoundingClientRect().y, height: n.getBoundingClientRect().height })), before = await geometry();
    const running = { ...idle, state: 'running', canCompact: false, operationId: 'job-one' };
    await respond(page, 'compact-context', running, 1, true, true); await respond(page, 'read-context-compaction', running, 100);
    await page.locator('[data-ui-compact-context]').evaluate(n => { n.click(); n.click(); });
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(a => a.type === 'compact-context').length), 1);
    await expect(page.locator('[data-ui-compact-context]')).toBeDisabled(); await page.evaluate(() => window.__lunarReleaseAction('compact-context'));
    await expect(popup.locator('[data-ui-stop-compaction]')).toBeVisible(); await expect(trigger.locator('[data-ui-moon="working"]')).toHaveCount(1);
    await ref.locator('#ctx-compact').evaluate(n => n.dataset.state = 'running'); await ref.locator('#ctx-compact-title').evaluate(n => n.className = 'shimmer');
    await compare(popup.locator('[class*="compactProgress"]').first(), ref.locator('.ctx-progress'), ['height', 'left', 'right', 'bottom', 'background-color', 'border-radius'], prefix + '-progress-track');
    await motion(popup.locator('[class*="compactProgress"] i'), ref.locator('.ctx-progress i'), ['translate', 'background-color', 'width'], prefix + '-progress');
    await motion(popup.locator('[class*="compactCopy"] b'), ref.locator('#ctx-compact-title'), ['background-position', 'color'], prefix + '-shimmer');
    await photo(page, prefix + '-context-running'); await page.keyboard.press('Escape'); await expect(popup).toHaveCount(0);
    await expect(trigger.locator('[data-ui-moon="working"]')).toHaveCount(1); await expect(trigger).toContainText(cfg.locale === 'en' ? 'Compressing' : '压缩中');
    await trigger.focus(); await page.keyboard.press('Enter'); await expect(popup).toBeVisible();
    const cancelled = { ...idle, state: 'cancelled', canCompact: true, operationId: 'job-one' };
    await respond(page, 'cancel-context-compaction', cancelled); await respond(page, 'read-context-compaction', cancelled, 100);
    await page.locator('[data-ui-stop-compaction]').evaluate(n => { n.click(); n.click(); });
    await expect(popup.locator('[data-ui-stop-compaction]')).toHaveCount(0); await expect(trigger.locator('[data-ui-moon="usage"]')).toHaveCount(1);
    assert.deepEqual(await page.evaluate(() => window.__lunarActions.filter(a => a.type === 'cancel-context-compaction').map(a => a.input)), [{ sessionId: 'session_react', operationId: 'job-one' }]);
    const failed = { ...idle, state: 'failed', operationId: 'job-one', failure: 'summary_interrupted' }; await read(page, failed); await expect(popup.getByRole('alert')).toBeVisible(); await photo(page, prefix + '-context-failed');
    const second = { ...running, operationId: 'job-two' }; await respond(page, 'compact-context', second); await respond(page, 'read-context-compaction', second, 100);
    await page.locator('[data-ui-compact-context]').click(); await expect(page.locator('[data-ui-stop-compaction]')).toBeVisible();
    const reduced = structuredClone(active); Object.assign(reduced.conversation.operation.statistics.contextUsage, { inputTokens: 20000, conversationTokens: 10000 });
    await respond(page, 'refresh-conversation', undefined, 1, true, false, reduced);
    await page.evaluate(() => {
      const bar = document.querySelector('[data-ui-context-composition]');
      window._widthTrace = []; window._traceWidths = true;
      function frame() { window._widthTrace.push([...bar.children].map(n => n.getBoundingClientRect().width)); if (window._traceWidths) requestAnimationFrame(frame); }
      requestAnimationFrame(frame);
    });

    const success = { ...idle, state: 'succeeded', operationId: 'job-two', canCompact: false }; await read(page, success);
    await expect(trigger).toContainText('20%'); await expect(popup.locator('[class*="compactCopy"] b')).toHaveText(cfg.locale === 'en' ? 'Compressed' : '已压缩');
    const bar = page.locator('[data-ui-context-composition]'); await expect.poll(() => bar.evaluate(n => n.getAnimations().some(a => a.effect.getKeyframes().some(f => f.scale)))).toBe(true);
    await ref.locator('#ctx-bar').evaluate(n => n.dataset.squeeze = 'true');
    await motion(bar, ref.locator('#ctx-bar'), ['scale'], prefix + '-squeeze');
    await page.waitForFunction(() => document.querySelector('[data-ui-context-segment="messages"]').getAnimations().every(a => a.playState === 'finished'));
    const trace = await page.evaluate(() => { window._traceWidths = false; return window._widthTrace; });
    assert(trace.length > 2 && trace[0][2] > trace.at(-1)[2] * 4, 'real message segment contracts');
    for (let i = 1; i < trace.length; i++) { assert(trace[i][2] <= trace[i-1][2] + .1, 'message contraction is monotonic'); for (const fixed of [0, 1]) assert(Math.abs(trace[i][fixed] - trace[0][fixed]) < .1, 'system/tool widths stay fixed'); }
    evidence.motion.push({ name: prefix + '-confirmed-widths', trace });
    await settle(bar); assert.deepEqual(await geometry(), before, 'compression preserves composer');
    await photo(page, prefix + '-context-success'); await page.keyboard.press('Escape'); await expect(popup).toHaveCount(0);
    await trigger.focus(); await page.keyboard.press('Enter'); await expect(popup).toBeVisible(); await settle(popup);
    assert.equal(await bar.evaluate(n => n.getAnimations().filter(a => a.effect.getKeyframes().some(f => f.scale)).length), 0, 'no historical squeeze on reopen');
    await expect(draft).toHaveValue('保持草稿');
    const mutationActions = await page.evaluate(() => window.__lunarActions.filter(a => ['compact-context', 'cancel-context-compaction'].includes(a.type)));
    assert.equal(mutationActions.length, 3); assert(mutationActions.filter(a => a.type === 'compact-context').every(a => a.input.sourceDigest === 'a'.repeat(64) && a.input.sessionId === 'session_react'));
    const requestIds = mutationActions.filter(a => a.type === 'compact-context').map(a => a.input.requestId); assert.equal(new Set(requestIds).size, 2);
    await page.emulateMedia({ reducedMotion: 'reduce' }); await ref.emulateMedia({ reducedMotion: 'reduce' }); await read(page, second); await expect(trigger.locator('[data-ui-moon="working"]')).toHaveCount(1);
    assert.equal(await trigger.locator('[data-ui-moon]').evaluate(n => getComputedStyle(n, '::before').animationName), 'none');
    assert.equal(await popup.locator('[class*="compactProgress"] i').evaluate(n => getComputedStyle(n).animationName), 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const appReduce = structuredClone(reduced); appReduce.view.motion = appReduce.status.value.state.preferences.motion = appReduce.settings.value.renderer.preferences.motion = 'reduce';
    await page.evaluate(x => window.__lunarPublishEvent({ kind: "snapshot-updated", snapshot: x }), appReduce); await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute('data-motion', 'reduce');
    assert.equal(await popup.locator('[class*="compactProgress"] i').evaluate(n => getComputedStyle(n).animationName), 'none');
    assert.equal(await trigger.locator('[data-ui-moon]').evaluate(n => getComputedStyle(n, '::before').animationName), 'none');
    await page.emulateMedia({ forcedColors: 'active' }); assert.notEqual(await popup.locator('[class*="compactCopy"] b').evaluate(n => getComputedStyle(n).color), 'rgba(0, 0, 0, 0)');
    evidence.csp.push(...await page.evaluate(() => window._csp)); evidence.configurations.push(cfg); await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.external, []); assert.deepEqual(evidence.csp, []);
  await writeFile(join(out, 'statistics-states.json'), JSON.stringify(evidence, null, 2)); console.log(JSON.stringify({ passed: true, out, configurations: evidence.configurations.length, comparisons: evidence.comparisons.length, motion: evidence.motion.length, screenshots: evidence.screenshots.length }));
} catch (error) {
  if (currentPage && !currentPage.isClosed()) { await currentPage.screenshot({ path: join(out, 'failure.png') }); await writeFile(join(out, 'failure.html'), await currentPage.content()); }
  throw error;
} finally { await browser.close(); await new Promise(done => server.close(done)); }
