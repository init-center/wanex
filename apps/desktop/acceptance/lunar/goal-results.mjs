import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: goal-results.mjs <fixtures> <output>');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], errors: [], externalRequests: [], scope: 'production renderer, actual CSP, controlled Goal actions and immutable file bytes; no model, shell, user store or OS effects' };
let active;
base.goal.state = 'succeeded'; base.goal.goal.state = 'succeeded'; base.goal.goal.reason = { code: 'verification_succeeded' };
base.goal.goal.attempts[1].review.disposition = 'succeeded'; base.goal.goal.attempts[1].trigger = 'automatic_continuation';
const mutations = calls => calls.filter(call => !['read-group-folders', 'list-assistants', 'read-context-compaction', 'read-workspace-change'].includes(call.type));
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
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, padding: s.padding, color: s.color, background: s.backgroundColor, size: s.fontSize, weight: s.fontWeight, line: s.lineHeight, gap: s.gap, display: s.display }; };
const label = (config, zh, en) => config.locale === 'zh-CN' ? zh : en;
const goalPane = page => page.locator('[data-ui-conversation-action-panel="goal"]');
async function photo(page, name) { await page.screenshot({ path: join(out, name + '.png') }); evidence.screenshots.push(name); }
async function compare(page, reference, config, stage, mappings) {
  await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
  for (const [name, a, e] of mappings) {
    const actual = await page.locator(a).first().evaluate(inspect), expected = await reference.locator(e).first().evaluate(inspect);
    assert.deepEqual(actual, expected, `${config.width} ${stage} ${name}`); evidence.comparisons.push({ config, stage, name, actual, expected });
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no horizontal document overflow');
}
async function publish(page, snapshot) { await page.evaluate(snapshot => window.__lunarPublishSnapshot(snapshot), snapshot); }
async function referencePage(context, config, pane, empty = false) {
  const reference = await context.newPage();
  const url = pathToFileURL(referencePath); url.search = `quiet=1&motion=reduce&mode=${config.mode}&panel=${pane}`;
  await reference.goto(url.href); await reference.waitForFunction(() => !!window.WX_APP);
  if (empty) await reference.evaluate(() => { const c = window.WX_APP.current; c.results = null; c.goal = null; window.WX_APP.openConv(c.id); });
  return reference;
}
try {
  for (const config of configs) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'reduce' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode; active.view.motion = 'reduce';
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), prefix = `${config.width}${config.height ? 'x' + config.height : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin); const draft = page.locator('[data-ui-composer] textarea'); await draft.fill('保留目标与成果草稿');
    await page.locator('[data-ui-action="open-results"]').click();
    const reference = await referencePage(context, config, 'results');
    await compare(page, reference, config, 'results list', [
      ['heading', '[data-ui-result-section="deliveries"] h3', '[data-pane="results"] h3'],
      ['tray', '[data-ui-result-section="deliveries"] ul', '[data-pane="results"] .tray'],
      ['delivery', '[data-ui-result-section="deliveries"] li > button', '[data-pane="results"] .card-row'],
      ['paper', '[data-ui-result-section="deliveries"] [data-kind]', '[data-pane="results"] .paper'],
      ['paper mark', '[data-ui-result-section="deliveries"] [data-kind] b', '[data-pane="results"] .paper[data-kind="web"] b'],
      ['changed file', '[data-ui-result-section="changes"] li > button', '[data-pane="results"] .tray:nth-of-type(2) .card-row'],
    ]);
    await photo(page, prefix + '-results'); await photo(reference, prefix + '-results-reference');
    const firstFile = page.locator('[data-ui-result-section="deliveries"] li > button').filter({ hasText: '设计规范.md' });
    const firstKey = await firstFile.getAttribute('data-ui-result-entry');
    await firstFile.click();
    const back = page.locator('[data-ui-action="all-results"]');
    await expect(back).toBeFocused(); await expect(page.locator('[data-ui-results-reader] h1')).toBeVisible();
    await photo(page, prefix + '-file');
    await back.click(); await expect(firstFile).toBeFocused();
    await page.locator('[data-ui-result-section="changes"] li > button').first().click();
    await expect(page.locator('[data-ui-workspace-review-state="ready"]')).toBeVisible();
    await photo(page, prefix + '-diff'); await back.click();
    assert.deepEqual(mutations(await page.evaluate(() => window.__lunarActions)), [], 'listing/preview never mutates');
    await page.getByRole('tab', { name: label(config, '目标', 'Goal'), exact: true }).click();
    await reference.close();
    const goalReference = await referencePage(context, config, 'goal');
    const card = goalPane(page).locator('[data-ui-goal-card]');
    await compare(page, goalReference, config, 'goal succeeded', [
      ['card', '[data-ui-goal-card]', '[data-pane="goal"] .goal-card'],
      ['statement', '[data-ui-goal-card] > p', '[data-pane="goal"] .statement'],
      ['status tag', '[data-ui-goal-card] > div:first-child > span:first-child', '[data-pane="goal"] .goal-card .tag'],
      ['verdict', '[data-ui-goal-verdict]', '[data-pane="goal"] .verdict'],
      ['history heading', '[data-ui-goal-history] > h3', '[data-pane="goal"] > h3'],
      ['attempt', '[data-ui-goal-attempt]', '[data-pane="goal"] .tl-item'],
      ['attempt node', '[data-ui-goal-attempt] > span', '[data-pane="goal"] .tl-node'],
    ]);
    const cardBox = await card.boundingBox(), expectedBox = await goalReference.locator('[data-pane="goal"] .goal-card').boundingBox();
    assert.ok(Math.abs(cardBox.x - expectedBox.x) < 1 && Math.abs(cardBox.width - expectedBox.width) < 1, 'goal card edges');
    assert.equal(await card.locator('[data-ui-goal-facts]').count(), 0, 'no fabricated time/steps/tokens');
    await photo(page, prefix + '-goal'); await photo(goalReference, prefix + '-goal-reference');
    const paused = structuredClone(active);
    paused.goal.state = 'paused'; Object.assign(paused.goal.goal, { state: 'paused', revision: 9, reason: { code: 'verification_inconclusive', detail: 'PRIVATE_REASON' }, canPause: false, canResume: true, canCancel: true });
    paused.goal.goal.activeAttemptId = 'second'; delete paused.goal.goal.attempts[1].review;
    await publish(page, paused);
    await expect(goalPane(page).locator('[data-ui-goal-revision="9"]')).toBeVisible();
    const retry = goalPane(page).locator('[data-ui-goal-action="resume-goal"]');
    await expect(retry).toContainText(label(config, '重试核验', 'Retry verification'));
    assert.equal((await goalPane(page).textContent()).includes('PRIVATE_REASON'), false, 'raw reason stays hidden');
    await page.evaluate(snapshot => window.__lunarRespondActions('resume-goal', [{ ok: false, action: 'resume-goal', snapshot, message: 'PRIVATE_UPSTREAM', hold: true }]), paused);
    await retry.evaluate(node => { node.click(); node.click(); });
    await expect(retry).toBeDisabled();
    await page.evaluate(() => window.__lunarReleaseAction('resume-goal'));
    await expect(goalPane(page).getByRole('alert')).toContainText(label(config, '未能确认此次操作', 'Could not confirm this action'));
    assert.equal((await page.locator('body').textContent()).includes('PRIVATE_UPSTREAM'), false);
    await photo(page, prefix + '-goal-failed-action');
    const running = structuredClone(paused); running.goal.state = 'active'; Object.assign(running.goal.goal, { state: 'active', revision: 10, reason: { code: 'user_resumed' }, activeAttemptId: 'second', canPause: true, canResume: false }); delete running.goal.goal.attempts[1].review;
    await page.evaluate(snapshot => window.__lunarRespondActions('resume-goal', [{ ok: true, action: 'resume-goal', snapshot }]), running);
    await retry.click(); await expect(goalPane(page).locator('[data-ui-goal-state="active"]')).toBeVisible();
    await expect(goalPane(page).getByRole('alert')).toHaveCount(0);
    await expect(goalPane(page).locator('[data-ui-goal-attempt="2"] [data-ui-status-glyph="working"]')).toBeVisible();
    await photo(page, prefix + '-goal-active');
    const cancelled = structuredClone(running); cancelled.goal.state = 'cancelled'; Object.assign(cancelled.goal.goal, { state: 'cancelled', revision: 11, reason: { code: 'cancelled' }, canPause: false, canResume: false, canCancel: false });
    await page.evaluate(snapshot => window.__lunarRespondActions('cancel-goal', [{ ok: true, action: 'cancel-goal', snapshot }]), cancelled);
    await goalPane(page).locator('[data-ui-goal-action="cancel-goal"]').click(); await expect(goalPane(page).locator('[data-ui-goal-state="cancelled"]')).toBeVisible();
    const calls = mutations(await page.evaluate(() => window.__lunarActions));
    assert.deepEqual(calls, [
      { type: 'resume-goal', input: { goalId: 'goal-design', expectedRevision: 9 } },
      { type: 'resume-goal', input: { goalId: 'goal-design', expectedRevision: 9 } },
      { type: 'cancel-goal', input: { goalId: 'goal-design', expectedRevision: 10, reason: 'cancelled by user' } },
    ], 'one request per explicit press, exact revision, no execution replay');
    const empty = structuredClone(cancelled); empty.goal = { kind: 'web.goal', state: 'missing', sessionId: 'session_react' }; empty.conversation.historyRows = []; empty.conversation.resourceRows = []; empty.conversation.resources = []; empty.conversation.workspaceChanges = [];
    await publish(page, empty);
    const emptyReference = await referencePage(context, config, 'goal', true);
    await expect(goalPane(page).locator('[data-ui-workbench-empty]')).toBeVisible();
    await compare(page, emptyReference, config, 'goal empty', [
      ['empty tray', '[data-ui-conversation-action-panel="goal"] [data-ui-workbench-empty]', '[data-pane="goal"] .empty'],
      ['empty mark', '[data-ui-conversation-action-panel="goal"] [data-ui-workbench-empty] > span', '[data-pane="goal"] .empty-mark'],
      ['empty description', '[data-ui-conversation-action-panel="goal"] [data-ui-workbench-empty] p', '[data-pane="goal"] .empty p'],
    ]);
    await photo(page, prefix + '-goal-empty'); await photo(emptyReference, prefix + '-goal-empty-reference');
    await goalPane(page).getByRole('button', { name: label(config, '设置目标', 'Set goal'), exact: true }).click();
    await expect(page.locator('[data-ui-workbench]')).toBeHidden(); await expect(draft).toBeFocused(); await expect(draft).toHaveValue('保留目标与成果草稿'); await expect(page.locator('[data-ui-goal-mode]')).toBeVisible();
    assert.deepEqual(mutations(await page.evaluate(() => window.__lunarActions)), calls, 'empty CTA sets mode only');
    await page.locator('[data-ui-goal-mode]').click(); await page.locator('[data-ui-action="open-results"]').click(); await page.getByRole('tab', { name: label(config, '成果', 'Results'), exact: true }).click();
    await expect(page.locator('[data-ui-results-reader] [data-ui-workbench-empty]')).toBeVisible();
    await emptyReference.getByRole('tab', { name: '成果', exact: true }).click();
    await compare(page, emptyReference, config, 'results empty', [['empty tray', '[data-ui-results-reader] [data-ui-workbench-empty]', '[data-pane="results"] .empty']]);
    await photo(page, prefix + '-results-empty');
    assert.equal(firstKey !== null, true);
    if (config.touch) for (const button of await page.locator('[data-ui-workbench] button:visible').all()) { const box = await button.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44, 'coarse workbench action'); }
    if (config.width === 1440) {
      const many = structuredClone(active), row = many.conversation.historyRows.find(row => row.parts.some(part => part.type === 'resource'));
      const md = row.parts.find(part => part.type === 'resource' && part.resourceId === 'md');
      row.parts = [md, ...Array.from({ length: 60 }, (_, index) => ({ ...md, key: `file-${index}`, resourceId: `file-${index}`, label: `delivery-${index}.md` }))];
      await publish(page, many);
      const longListFile = page.locator('[data-ui-result-section="deliveries"] li > button').filter({ hasText: '设计规范.md' });
      await expect(page.locator('[data-ui-result-section="deliveries"] li')).toHaveCount(61);
      await longListFile.scrollIntoViewIfNeeded();
      const position = await longListFile.evaluate(node => node.closest('[data-ui-result-section]').parentElement.scrollTop);
      assert.ok(position > 100, 'long list actually scrolls');
      await longListFile.click(); await expect(page.locator('[data-ui-results-reader] h1')).toBeVisible();
      await page.locator('[data-ui-action="all-results"]').click(); await expect(longListFile).toBeFocused();
      assert.ok(Math.abs(await longListFile.evaluate(node => node.closest('[data-ui-result-section]').parentElement.scrollTop) - position) < 1, 'return preserves exact list position');
      assert.deepEqual(mutations(await page.evaluate(() => window.__lunarActions)), calls);
      await photo(page, prefix + '-long-list-return');
    }
    evidence.paths.push({ config, checks: ['prototype card/list/empty geometry and typography', 'immutable file and change preview', 'single-file back/focus', 'exact revision and duplicate lock', 'safe local failure and explicit retry', 'active/cancelled states', 'empty CTA mode-only/draft/focus', 'no speculative mutations'] });
    await context.close();
  }
  for (const width of [1440, 390]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: 'zh-CN', theme: 'light', motion: 'full' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = 'light'; active.view.motion = 'full';
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'no-preference' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await referencePage(context, { mode: 'light' }, 'results');
    // This pair needs the actual motion, rather than the static reference helper's reduction.
    await reference.goto(pathToFileURL(referencePath).href + '?quiet=1&motion=full&mode=light&panel=results'); await reference.waitForFunction(() => !!window.WX_APP);
    page.on('pageerror', error => evidence.errors.push(error.message));
    await page.goto(origin); const draft = page.locator('[data-ui-composer] textarea'); await draft.fill('保留动效中的草稿'); await expect(draft).toHaveValue('保留动效中的草稿'); await page.locator('[data-ui-action="open-results"]').click();
    const settle = target => target.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => {}))); });
    await settle(page); await settle(reference);
    const actualFile = page.locator('[data-ui-result-section="deliveries"] li > button').filter({ hasText: '设计规范.md' });
    const expectedFile = reference.locator('[data-pane="results"] [data-action="preview"]').first();
    await actualFile.hover(); await expectedFile.hover();
    const freezePaper = async (target, selector) => {
      await target.waitForFunction(selector => document.querySelector(selector)?.getAnimations().filter(a => ['rotate', 'translate'].includes(a.transitionProperty)).length === 2, selector);
      await target.locator(selector).first().evaluate(node => { window.__paperMotion = node.getAnimations().filter(a => ['rotate', 'translate'].includes(a.transitionProperty)); window.__paperMotion.forEach(a => a.pause()); });
    };
    await freezePaper(page, '[data-ui-result-section="deliveries"] li:nth-child(2) [data-kind]'); await freezePaper(reference, '[data-pane="results"] .paper');
    const paperSample = (target, time) => target.evaluate(time => { window.__paperMotion.forEach(a => { a.currentTime = time; }); const style = getComputedStyle(window.__paperMotion[0].effect.target); return { timing: window.__paperMotion.map(a => ({ property: a.transitionProperty, ...a.effect.getTiming() })).sort((a, b) => a.property.localeCompare(b.property)), rotate: style.rotate, translate: style.translate }; }, time);
    for (const fraction of [0, .25, .5, .75, 1]) {
      const actual = await paperSample(page, fraction * 380), expected = await paperSample(reference, fraction * 380);
      assert.deepEqual(actual, expected, `${width} paper hover ${fraction}`); evidence.comparisons.push({ width, name: 'paper hover motion', fraction, actual, expected });
      await photo(page, `${width}-paper-${fraction}-production`); await photo(reference, `${width}-paper-${fraction}-reference`);
    }
    await page.evaluate(() => window.__paperMotion.forEach(a => a.finish())); await reference.evaluate(() => window.__paperMotion.forEach(a => a.finish()));
    await page.mouse.move(0, 0); await reference.mouse.move(0, 0); await settle(page); await settle(reference);
    const freezePane = async (target, selector) => { await target.locator(selector).evaluate(node => { window.__paneMotion = node.getAnimations().find(a => a.effect?.getKeyframes().some(k => k.transform)); if (!window.__paneMotion) throw new Error('Missing pane motion'); window.__paneMotion.pause(); }); };
    const sample = (target, time) => target.evaluate(time => { const a = window.__paneMotion; a.currentTime = time; const timing = a.effect.getTiming(), s = getComputedStyle(a.effect.target); return { duration: timing.duration, easing: timing.easing === 'linear' ? a.effect.getKeyframes()[0].easing : timing.easing, opacity: Number(s.opacity), matrix: Array.from(new DOMMatrix(s.transform === 'none' ? undefined : s.transform).toFloat64Array(), n => Number(n.toFixed(6))) }; }, time);
    await actualFile.click(); await expectedFile.click();
    await freezePane(page, '[data-ui-results-reader]'); await freezePane(reference, '[data-pane="detail"]');
    for (const fraction of [0, .25, .5, .75, 1]) {
      const actual = await sample(page, fraction * 380), expected = await sample(reference, fraction * 380);
      assert.deepEqual(actual, expected, `${width} file detail ${fraction}`); evidence.comparisons.push({ width, name: 'file detail motion', fraction, actual, expected });
      await photo(page, `${width}-detail-${fraction}-production`); await photo(reference, `${width}-detail-${fraction}-reference`);
    }
    await page.evaluate(() => window.__paneMotion.finish()); await reference.evaluate(() => window.__paneMotion.finish());
    await page.locator('[data-ui-action="all-results"]').click(); await reference.locator('[data-pane="detail"] [data-action="pane-back"]').click();
    await freezePane(page, '[data-ui-results-reader]'); await freezePane(reference, '.pane[data-pane="results"]');
    for (const fraction of [0, .25, .5, .75, 1]) {
      const actual = await sample(page, fraction * 380), expected = await sample(reference, fraction * 380);
      assert.deepEqual(actual, expected, `${width} return list ${fraction}`); evidence.comparisons.push({ width, name: 'file return motion', fraction, actual, expected });
      await photo(page, `${width}-return-${fraction}-production`); await photo(reference, `${width}-return-${fraction}-reference`);
    }
    await page.evaluate(() => window.__paneMotion.finish()); await reference.evaluate(() => window.__paneMotion.finish());
    await expect(actualFile).toBeFocused(); await expect(draft).toHaveValue('保留动效中的草稿');
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' }); await actualFile.click(); await expect(page.locator('[data-ui-action="all-results"]')).toBeFocused();
    await settle(page);
    assert.equal(await page.locator('[data-ui-results-reader]').evaluate(node => node.getAnimations().length), 0, 'reduce cancels file motion');
    await photo(page, `${width}-detail-reduced-forced`);
    assert.deepEqual(mutations(await page.evaluate(() => window.__lunarActions)), [], 'motion makes no execution request');
    evidence.paths.push({ width, checks: ['paper hover', 'file detail 28px', 'return list -28px', '0/25/50/75/100% same-progress motion', 'draft/focus', 'reduced motion and forced colors'] });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
  console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests }));
} catch (error) { evidence.failure = String(error.stack ?? error); throw error; }
finally { await writeFile(join(out, 'goal-results.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done)); }
