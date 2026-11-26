import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: command-palette.mjs <fixtures> <output>');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], errors: [], externalRequests: [], scope: 'production renderer, actual CSP, controlled command dispatch; no runtime/tool execution; no user store or OS effects' };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split('?')[0];
    if (name === 'fixture.json') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(active)); }
    if (['assistants.json', 'resources.json'].includes(name)) { res.setHeader('Content-Type', 'application/json'); return res.end(await readFile(join(fixtures, name))); }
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
const command = (id, title, input = { mode: 'none' }) => ({ id, name: id, title, handlerRef: id, sourceKind: 'plugin', sourceId: 'controlled-plugin', trust: 'trusted', input });
const generated = { mode: 'generated', root: { kind: 'object', path: '/', label: 'Input', required: true, minProperties: 1, maxProperties: 13, properties: [
  { kind: 'string', path: '/query', label: 'Query', required: true, minLength: 1 },
  { kind: 'boolean', path: '/enabled', label: 'Enabled', required: true, defaultHint: 'true' },
  ...Array.from({ length: 11 }, (_, i) => ({ kind: 'string', path: `/field${i}`, label: `Field ${i + 1}`, required: false })),
] } };
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, padding: s.padding, color: s.color, background: s.backgroundColor, size: s.fontSize, family: s.fontFamily, weight: s.fontWeight, line: s.lineHeight }; };
const actions = (page, type) => page.evaluate(type => window.__lunarActions.filter(action => action.type === type), type);
const respond = (page, type, responses) => page.evaluate(({ type, responses }) => window.__lunarRespondActions(type, responses), { type, responses });
async function photo(page, name) {
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
  for (const box of await page.locator('[data-ui-command-palette]').evaluateAll(nodes => nodes.filter(n => n.getClientRects().length).map(n => { const r = n.getBoundingClientRect(), f = n.querySelector('footer')?.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, fy: f?.y, fb: f?.bottom, w: innerWidth, h: innerHeight }; }))) {
    assert.ok(box.x >= 0 && box.y >= 0 && box.right <= box.w && box.bottom <= box.h, name + ': palette bounds ' + JSON.stringify(box));
    if (box.fb !== undefined) assert.ok(box.fy >= box.y && box.fb <= box.h, name + ': footer remains visible');
  }
  await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' }); evidence.screenshots.push(name);
}
async function open(page) {
  await page.locator('[data-ui-action="open-add-menu"]').click();
  await page.locator('[data-ui-action="open-commands"]').click();
  try { await expect(page.locator('[data-ui-command-search]')).toBeFocused(); } catch (error) { await writeFile(join(out, 'focus-failure.json'), JSON.stringify(await page.evaluate(() => ({ active: document.activeElement?.outerHTML, trace: window.__commandFocusTrace })), null, 2)); throw error; }
}
const configs = [{ width: 1440, mode: 'light', locale: 'zh-CN' }, { width: 1181, mode: 'dark', locale: 'en' }, { width: 1180, mode: 'light', locale: 'zh-CN' }, { width: 861, mode: 'dark', locale: 'en' }, { width: 860, mode: 'light', locale: 'zh-CN' }, { width: 561, mode: 'dark', locale: 'en' }, { width: 560, mode: 'light', locale: 'zh-CN' }, { width: 390, mode: 'dark', locale: 'en' }, { width: 390, height: 480, mode: 'light', locale: 'zh-CN', touch: true }];
try {
  for (const config of configs) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'reduce' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode; active.view.motion = 'reduce';
    active.view.commandPalette.rows = [command('inspect', 'Inspect workspace', generated), command('status', 'Status'), command('duplicate', 'Status'), ...Array.from({ length: 14 }, (_, i) => command(`extra-${i}`, `Inspect record ${i + 1}`)), command('unsupported', 'Unsupported', { mode: 'unsupported', reason: 'open_object', message: 'Unsafe schema' })];
    active.view.commandCount = active.view.commandPaletteCount = active.view.commandPalette.rows.length;
    active.view.sideQueryCanStart = true;
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage(), prefix = `${config.width}${config.height ? 'x' + config.height : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    const search = page.locator('[data-ui-command-search]'), palette = page.locator('[data-ui-command-palette]');
    await page.addInitScript(() => { window.__commandFocusTrace = []; document.addEventListener('focusin', event => window.__commandFocusTrace.push(event.target.outerHTML.slice(0, 220)), true); });
    await page.goto(origin);
    const composer = page.locator('[data-ui-composer] textarea');
    if ([1440, 390].includes(config.width)) {
      const list = page.locator('[data-ui-composer-commands]');
      await composer.press('/');
      for (const slug of ['/plan', '/goal', '/aside', '/new']) await expect(list.getByRole('option').filter({ hasText: slug })).toBeVisible();
      await expect(composer).toBeFocused();
      await expect(palette).toHaveCount(0);
      await expect(page.locator('[data-ui-composer] button[type="submit"]')).toBeDisabled();
      const bounds = await list.boundingBox(), anchor = await composer.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= config.width, 'inline list fits viewport');
      assert.ok(bounds.y + bounds.height <= anchor.y || bounds.y >= anchor.y + anchor.height, 'inline list keeps the text area visible');
      if (config.touch) assert.ok((await list.getByRole('option').first().boundingBox()).height >= 44, 'touch target');
      await photo(page, prefix + '-composer-commands');
      await composer.press('g'); await composer.press('o');
      await expect(list.getByRole('option')).toHaveCount(1);
      await composer.press('Escape'); await expect(list).toHaveCount(0);
      await expect(composer).toHaveValue('/go');
      await composer.press('a');
      if (config.touch) await list.getByRole('option').tap();
      else await composer.press('Enter');
      await expect(composer).toHaveValue('');
      await expect(composer).toBeFocused();
      await expect(page.locator('[data-ui-composer]')).toHaveAttribute('data-ui-composer-mode', 'goal');
      await composer.fill('Keep the goal as a draft');
      assert.equal((await actions(page, 'start-goal')).length, 0);
      assert.equal((await actions(page, 'submit-conversation')).length, 0);
      await page.reload();

      await composer.fill('/usr/local/bin');
      await expect(list).toHaveCount(0);
      await page.locator('[data-ui-session-search]').evaluate(node => node.click());
      await expect(search).toBeFocused();
      await expect(palette.locator('[aria-selected="true"]')).toHaveAttribute('data-ui-search-result', /^(session|group):/);
      if (config.width === 1440) {
        const settings = await palette.locator('[data-ui-search-result="shortcut:settings"]').boundingBox();
        const results = await palette.getByRole('listbox').boundingBox();
        assert.ok(settings.y + settings.height <= results.y + results.height, 'default results show the settings shortcut');
      }
      await photo(page, prefix + '-navigation-search');
      await search.fill(config.locale === 'en' ? 'Settings' : '设置');
      await search.press('Enter');
      await expect(palette).toHaveCount(0);
      await expect(page.locator('[data-ui-settings-panel]')).toBeVisible();
      await expect(composer).toHaveValue('/usr/local/bin');
      assert.equal((await actions(page, 'preview-command')).length, 0);
      await page.reload();

      if (config.width === 1440) {
        await composer.fill('/aside');
        await composer.press('Enter');
        const aside = page.locator('[data-ui-side-query-form] textarea');
        await expect(aside).toBeFocused();
        await aside.press('Escape');
        await expect(composer).toBeFocused();
        assert.equal((await actions(page, 'start-side-query')).length, 0);

        await page.locator('[data-ui-session-search]').click();
        await search.fill('添加文件夹');
        await search.press('Enter');
        await expect(palette).toHaveCount(0);
        const grants = await actions(page, 'grant-workspace-folder');
        assert.equal(grants.length, 1);
        assert.equal(grants[0].input.sessionId, active.conversation.sessionId);
        assert.equal(grants[0].input.access, 'read_write');
        await page.reload();
      }
    }
    await composer.fill('保留主对话草稿');
    await open(page);
    const referenceUrl = pathToFileURL(referencePath); referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    await reference.evaluate(() => { document.querySelector('[data-action="palette"]').click(); });
    await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
    for (const [name, actual, expected] of [['frame', '[data-ui-command-palette]', '#d-palette'], ['search', '[data-ui-command-search]', '#palette-input'], ['list', '[data-ui-command-palette] [role="listbox"]', '#palette-list'], ['group', '[data-ui-command-palette] li > div', '#palette-list .menu-label'], ['row', '[data-ui-command-palette] [role="option"]', '#palette-list .item']]) {
      const a = await page.locator(actual).first().evaluate(inspect), e = await reference.locator(expected).first().evaluate(inspect);
      assert.deepEqual(a, e, prefix + ': ' + name); evidence.comparisons.push({ config, name, actual: a, expected: e });
    }
    const rect = await palette.boundingBox(); assert.ok(Math.abs(rect.y - (config.height ?? 960) * .14) < 1, 'prototype 14vh position'); assert.ok(Math.abs(rect.width - Math.min(580, config.width - 32)) < 1, 'prototype width');
    await photo(page, prefix + '-catalog'); await photo(reference, prefix + '-catalog-reference');
    assert.equal(await palette.locator('[data-ui-command="status"] small').textContent(), '/status');
    assert.equal(await palette.locator('[data-ui-command="duplicate"] small').textContent(), '/duplicate');
    await search.press('ArrowUp'); await expect(palette.locator('[aria-selected="true"]')).toHaveAttribute('data-ui-search-result', 'group:team-5');
    assert.ok(await palette.locator('[role="listbox"]').evaluate(node => node.scrollTop > 0), 'keyboard selection scrolls into view');
    await search.press('ArrowDown'); await expect(palette.locator('[aria-selected="true"]')).toHaveAttribute('data-ui-command', 'inspect');
    await search.fill('no matching fixture'); await expect(palette.locator('[role="status"]')).toBeVisible();
    await photo(page, prefix + '-empty');
    await search.fill('/status'); await expect(palette.locator('[role="option"]')).toHaveCount(1);
    await search.evaluate(node => { for (const key of ['Enter', 'Escape', 'ArrowDown']) node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, isComposing: true })); });
    await expect(search).toBeFocused(); assert.equal((await actions(page, 'preview-command')).length, 0);
    await search.fill('Inspect workspace'); await search.press('Enter');
    const form = palette.locator('[data-ui-command-input]'), query = form.locator('[data-ui-command-field="/query"] input');
    await expect(query).toBeFocused(); await expect(form.locator('input[type="checkbox"]').first()).toBeChecked();
    await photo(page, prefix + '-input');
    await query.fill('Exact query');
    // Long forms keep actions visible while their fields scroll.
    for (let i = 0; i < 11; i++) await form.locator(`[data-ui-command-field="/field${i}"] input[type="checkbox"]`).check();
    await photo(page, prefix + '-long-input');
    const failure = { ok: false, action: 'preview-command', message: 'Controlled review failure', snapshot: active, hold: true };
    await respond(page, 'preview-command', [failure]); await form.locator('[type="submit"]').click();
    await expect(palette.locator('[data-ui-command-pending]')).toBeFocused();
    assert.equal((await actions(page, 'preview-command')).length, 1);
    await photo(page, prefix + '-pending'); await page.evaluate(() => window.__lunarReleaseAction('preview-command'));
    await expect(palette.locator('[data-ui-command-error]')).toBeVisible(); await expect(query).toHaveValue('Exact query');
    await photo(page, prefix + '-preview-error'); assert.equal((await actions(page, 'preview-command')).length, 1);
    let reviewed = structuredClone(active); reviewed.view.commandPreview = { kind: 'web.command-preview', state: 'runnable', commandId: 'inspect', message: 'Command is runnable', inputAccepted: true, updatedAt: 1 };
    await respond(page, 'preview-command', [{ ok: true, action: 'preview-command', snapshot: reviewed }]);
    await form.locator('[type="submit"]').click();
    const execute = palette.locator('[data-ui-command-preview] button'); await expect(execute).toBeFocused();
    assert.equal((await actions(page, 'preview-command')).length, 2); const input = (await actions(page, 'preview-command'))[1].input; assert.equal(input.input.query, 'Exact query');
    await photo(page, prefix + '-review');
    await respond(page, 'execute-command', [{ ok: false, action: 'execute-command', message: 'Controlled execution failure', snapshot: reviewed, hold: true }]);
    await execute.click(); await expect(palette.locator('[data-ui-command-pending]')).toBeFocused();
    await page.evaluate(() => window.__lunarReleaseAction('execute-command')); await expect(palette.locator('[data-ui-command-error]')).toBeVisible();
    await expect(page.locator('[data-ui-error]')).toHaveCount(0);
    await photo(page, prefix + '-execute-error'); assert.equal((await actions(page, 'execute-command')).length, 1);
    const completed = structuredClone(reviewed); completed.view.commandExecution = { kind: 'web.command-execution', state: 'completed', commandId: 'inspect', message: 'Completed fixture command', references: [], updatedAt: 2 };
    await respond(page, 'execute-command', [{ ok: true, action: 'execute-command', snapshot: completed }]);
    await execute.click(); await expect(palette.locator('[data-ui-command-execution="completed"] button')).toBeFocused();
    assert.deepEqual((await actions(page, 'execute-command')).map(row => row.input), [input, input]);
    await photo(page, prefix + '-completed'); await palette.locator('[data-ui-command-execution] button').click();
    await expect(palette).toHaveCount(0); await expect(page.locator('[data-ui-action="open-add-menu"]')).toBeFocused();
    await open(page); await search.fill('Unsupported'); await search.press('Enter'); await expect(palette.locator('[role="status"]')).toContainText(config.locale === 'en' ? 'cannot be represented safely' : '开放');
    await search.count(); await page.keyboard.press('Escape'); await expect(palette).toHaveCount(0);
    await open(page); await search.fill('/status');
    const late = structuredClone(active); late.view.commandPreview = { kind: 'web.command-preview', state: 'runnable', commandId: 'status', message: 'Command is runnable', inputAccepted: true, updatedAt: 3 };
    await respond(page, 'preview-command', [{ ok: true, action: 'preview-command', snapshot: late, hold: true }]);
    await search.press('Enter'); await expect(palette.locator('[data-ui-command-pending]')).toBeVisible();
    await page.keyboard.press('Escape'); await expect(palette).toHaveCount(0);
    await page.evaluate(() => window.__lunarReleaseAction('preview-command'));
    await expect(page.locator('[data-ui-action=\"open-add-menu\"]')).toBeEnabled();
    await open(page); await expect(search).toBeFocused(); await expect(palette.locator('[data-ui-command-preview]')).toHaveCount(0);
    await page.keyboard.press('Escape'); await expect(palette).toHaveCount(0);
    const rejected = structuredClone(active); rejected.view.commandPreview = { kind: 'web.command-preview', state: 'rejected', commandId: 'status', message: 'Controlled input rejection', inputAccepted: false, updatedAt: 4 };
    await respond(page, 'preview-command', [{ ok: true, action: 'preview-command', snapshot: rejected }]);
    await open(page); await search.fill('/status'); await search.press('Enter');
    await expect(palette.locator('[data-ui-command-preview="rejected"] button')).toBeFocused();
    await photo(page, prefix + '-rejected');
    const ready = structuredClone(rejected); ready.view.commandPreview = { ...ready.view.commandPreview, state: 'runnable', message: 'Command is runnable', inputAccepted: true, updatedAt: 5 };
    await respond(page, 'preview-command', [{ ok: true, action: 'preview-command', snapshot: ready }]);
    await palette.locator('[data-ui-command-preview] button').click();
    const submitted = structuredClone(ready); submitted.view.commandExecution = { kind: 'web.command-execution', state: 'submitted', commandId: 'status', message: 'Submitted fixture command', references: [{ kind: 'job', id: 'exact-job' }], updatedAt: 6 };
    submitted.view.executionActivity = { kind: 'web.execution-activity', state: 'running', message: 'Execution running', messageCode: 'running', reference: { kind: 'job', id: 'unrelated-job' } };
    await respond(page, 'execute-command', [{ ok: true, action: 'execute-command', snapshot: submitted }]);
    await palette.locator('[data-ui-command-preview] button').click();
    await expect(palette.locator('[data-ui-command-execution="submitted"]')).toBeVisible();
    submitted.view.executionActivity.reference.id = 'exact-job'; await page.evaluate(value => window.__lunarPublishSnapshot(value), submitted);
    await expect(palette.locator('[data-ui-command-execution="running"]')).toBeVisible();
    await photo(page, prefix + '-tracked-running');
    submitted.view.executionActivity.state = 'failed'; submitted.view.executionActivity.messageCode = 'failed'; await page.evaluate(value => window.__lunarPublishSnapshot(value), submitted);
    await expect(palette.locator('[data-ui-command-execution="failed"]')).toBeVisible();
    await photo(page, prefix + '-tracked-failed');
    const retryCount = (await actions(page, 'execute-command')).length;
    const succeeded = structuredClone(submitted); succeeded.view.commandExecution = { ...succeeded.view.commandExecution, state: 'completed', references: [], message: 'Completed once', updatedAt: 7 };
    await respond(page, 'execute-command', [{ ok: true, action: 'execute-command', snapshot: succeeded }]);
    await palette.locator('[data-ui-command-execution] button').click(); await expect(palette.locator('[data-ui-command-execution="completed"]')).toBeVisible();
    assert.equal((await actions(page, 'execute-command')).length, retryCount + 1);
    await palette.locator('[data-ui-command-execution] button').click(); await expect(palette).toHaveCount(0);
    await open(page); await search.fill('每周设计评审'); await search.press('Enter'); await expect(palette).toHaveCount(0);
    assert.deepEqual((await actions(page, 'select-team-conversation')).at(-1), { type: 'select-team-conversation', conversationId: 'team-0' });
    await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('保留主对话草稿');
    evidence.paths.push({ config, checks: ['prototype properties', 'search/empty/slash', 'group labels', 'keyboard wrap/scroll/IME', 'generated/long form', 'pending focus', 'safe failure and explicit exact retry', 'review/execution/completion', 'return focus/draft',
      ...([1440, 390].includes(config.width) ? ['inline command placement and focus', 'Escape and literal text', 'goal without dispatch', 'recent conversations and direct Settings'] : []),
      ...(config.width === 1440 ? ['temporary question focus and dismissal', 'folder picker uses existing authorized action'] : [])] });
    await context.close();
  }
  for (const width of [1440, 390]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: 'zh-CN', theme: 'light', motion: 'full' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = 'light'; active.view.motion = 'full';
    active.view.commandPalette.rows = [command('status', 'Status')]; active.view.commandCount = active.view.commandPaletteCount = 1;
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'no-preference' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage();
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').waitFor();
    const referenceUrl = pathToFileURL(referencePath); referenceUrl.search = 'quiet=1&motion=full&mode=light';
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    const freeze = async (target, selector) => {
      await target.waitForFunction(selector => document.querySelector(selector)?.getAnimations().filter(a => ['opacity', 'transform'].includes(a.transitionProperty) && !a.effect.pseudoElement).length === 2, selector);
      await target.locator(selector).evaluate(node => { window.__commandAllMotion = node.getAnimations(); window.__commandMotion = window.__commandAllMotion.filter(a => ['opacity', 'transform'].includes(a.transitionProperty) && !a.effect.pseudoElement); window.__commandAllMotion.forEach(a => a.pause()); });
    };
    const sample = (target, time) => target.evaluate(time => { window.__commandAllMotion.forEach(a => { a.currentTime = time; }); return window.__commandMotion.map(animation => {
      animation.currentTime = time;
      const timing = animation.effect.getTiming(), property = animation.transitionProperty;
      const style = getComputedStyle(animation.effect.target);
      // The native dialog leaves the rendering tree at the exact last frame.
      // Compare its invisible terminal transform through the transition target;
      // every visible frame still uses actual computed pixels.
      const value = property === 'transform' && style.display === 'none' ? animation.effect.getKeyframes().at(-1)[property] : style.getPropertyValue(property);
      return { property, duration: timing.duration, delay: timing.delay, easing: timing.easing, progress: animation.effect.getComputedTiming().progress, value: property === 'transform' ? Array.from(new DOMMatrix(value === 'none' ? undefined : value).toFloat64Array(), value => Number(value.toFixed(6))) : value };
    }).sort((a, b) => a.property.localeCompare(b.property)); }, time);
    for (const direction of ['open', 'close']) {
      if (direction === 'open') { await open(page); await freeze(page, '[data-ui-command-palette]'); await reference.evaluate(() => document.querySelector('[data-action="palette"]').click()); }
      else { await page.keyboard.press('Escape'); await freeze(page, '[data-ui-command-palette]'); await reference.evaluate(() => document.querySelector('#d-palette').close()); }
      if (direction === 'open') await freeze(page, '[data-ui-command-palette]');
      await freeze(reference, '#d-palette');
      for (const fraction of [0, .25, .5, .75, 1]) {
        const time = fraction * (direction === 'open' ? 380 : 140), actual = await sample(page, time), expected = await sample(reference, time);
        assert.deepEqual(actual, expected, `${width}: palette ${direction} at ${fraction}`);
        evidence.comparisons.push({ width, name: 'palette motion', direction, fraction, actual, expected });
        for (const [target, label] of [[page, 'production'], [reference, 'reference']]) { const name = `${width}-${direction}-${fraction}-${label}`; await target.screenshot({ path: join(out, name + '.png') }); evidence.screenshots.push(name); }
      }
      await page.evaluate(() => window.__commandAllMotion.forEach(a => a.finish())); await reference.evaluate(() => window.__commandAllMotion.forEach(a => a.finish()));
    }
    await expect(page.locator('[data-ui-command-palette]')).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' }); await open(page);
    assert.equal(await page.locator('[data-ui-command-palette]').evaluate(node => node.getAnimations().length), 0);
    await photo(page, `${width}-reduced-forced-colors`);
    await page.keyboard.press('Escape'); await expect(page.locator('[data-ui-command-palette]')).toHaveCount(0);
    evidence.paths.push({ width, checks: ['open/close motion at 0/25/50/75/100%', 'system reduced motion', 'forced colors'] }); await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally {
  await writeFile(join(out, 'command-palette.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done));
}
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests }));
