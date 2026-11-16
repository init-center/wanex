import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory, mode] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: preference-settings.mjs <fixtures> <output> [inspect]');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], differences: [], errors: [], externalRequests: [], scope: 'production renderer under Host CSP, controlled preferences only; no model, notifications, user store or native effects' };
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
const configs = [{ width: 1440, mode: 'light', locale: 'zh-CN' }, { width: 1181, mode: 'dark', locale: 'en' }, { width: 1180, mode: 'light', locale: 'zh-CN' }, { width: 861, mode: 'dark', locale: 'en' }, { width: 860, mode: 'light', locale: 'zh-CN' }, { width: 561, mode: 'dark', locale: 'en' }, { width: 560, mode: 'light', locale: 'zh-CN' }, { width: 390, mode: 'dark', locale: 'en' }, { width: 390, height: 480, mode: 'light', locale: 'zh-CN', touch: true }];
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, padding: s.padding, color: s.color, background: s.backgroundColor, size: s.fontSize, weight: s.fontWeight, line: s.lineHeight, gap: s.gap, border: s.borderWidth, shadow: s.boxShadow }; };
async function photo(page, name) { await page.screenshot({ path: join(out, name + '.png') }); evidence.screenshots.push(name); }
async function compare(page, reference, config, stage, mappings) {
  await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
  for (const [name, a, e] of mappings) {
    const actual = await page.locator(a).first().evaluate(inspect), expected = await reference.locator(e).first().evaluate(inspect);
    evidence.comparisons.push({ config, stage, name, actual, expected });
    if (JSON.stringify(actual) !== JSON.stringify(expected)) { evidence.differences.push({ config, stage, name, actual, expected }); if (mode !== 'inspect') assert.deepEqual(actual, expected, `${config.width} ${stage} ${name}`); }
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no horizontal document overflow');
}
async function navigate(page, section) {
  const toggle = page.locator('[data-ui-settings-navigation-open]');
  if (await toggle.isVisible()) await toggle.click();
  await page.locator(`[data-ui-settings-nav="${section}"]`).click();
}
async function respond(page, snapshot, ok = true, hold = false) { await page.evaluate(({snapshot,ok,hold}) => window.__lunarRespondActions('update-preferences', [{ action: 'update-preferences', ok, snapshot, hold, ...(ok ? {} : { message: 'PRIVATE_PREFERENCE_FAILURE' }) }]), {snapshot,ok,hold}); }
function preferences(snapshot, change) {
  const next = structuredClone(snapshot);
  Object.assign(next.view, change);
  Object.assign(next.settings.value.renderer.preferences, change);
  Object.assign(next.status.value.state.preferences, change);
  return next;
}
try {
  for (const config of mode === 'motion-only' ? [] : configs) {
    active = preferences(base, { language: config.locale, theme: config.mode, palette: 'moon', density: 'comfortable', motion: 'reduce' });
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage(), prefix = `${config.width}${config.height ? 'x' + config.height : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin + '?preferences-flow');
    const draft = page.locator('[data-ui-composer] textarea'); await draft.fill('保留设置背后的草稿');
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, 'general');
    await reference.goto(pathToFileURL(referencePath).href + `?quiet=1&motion=reduce&mode=${config.mode}&view=settings&section=general`); await reference.waitForFunction(() => !!window.WX_APP);
    await compare(page, reference, config, 'general', [
      ['row', '[data-ui-general-settings] [class*="settings-row"]', '#settings-page .set-row'],
      ['title', '[data-ui-general-settings] strong', '#settings-page .t-medium'],
      ['description', '[data-ui-general-settings] small', '#settings-page .set-row p'],
      ['tray', '[data-ui-general-settings] [class*="settings-group"]', '#settings-page .tray'],
    ]);
    await expect(page.locator('input[name="backgroundNotifications"]')).toBeVisible(); await photo(page, prefix + '-general'); await photo(reference, prefix + '-general-reference');
    const language = page.locator('[data-ui-select="language"]');
    await language.focus(); await language.press('ArrowDown'); await expect(page.getByRole('listbox')).toBeVisible();
    await photo(page, prefix + '-language'); await page.keyboard.press('Escape'); await expect(language).toBeFocused();
    assert.equal((await page.evaluate(() => window.__lunarActions)).filter(a => a.type === 'update-preferences').length, 0, 'cancelled language menu never saves');
    const prediction = page.locator('input[name="composerPredictions"]');
    await respond(page, active, false, true); await prediction.evaluate(node => { node.click(); node.click(); }); await expect(prediction).toBeDisabled();
    assert.equal((await page.evaluate(() => window.__lunarActions)).filter(a => a.type === 'update-preferences').length, 1, 'one preference write per activation batch');
    await page.evaluate(() => window.__lunarReleaseAction('update-preferences')); await expect(page.locator('[data-ui-general-settings] [role="alert"]')).toBeVisible();
    await expect(prediction).not.toBeChecked(); assert.equal(await page.locator('[data-ui-error]').count(), 0, 'preference feedback stays in Settings'); await photo(page, prefix + '-general-failed');
    const accepted = preferences(active, { composerPredictions: true }); await respond(page, accepted); await prediction.check(); await expect(prediction).toBeChecked(); await expect(page.locator('[data-ui-general-settings] [role="alert"]')).toHaveCount(0);
    // Every remaining switch and send key uses one exact canonical preference.
    await page.locator('input[name="backgroundNotifications"]').check(); await page.locator('input[name="showReasoning"]').uncheck();
    await page.getByRole('button', { name: 'Ctrl / ⌘ Enter', exact: true }).click();
    await navigate(page, 'appearance');
    await reference.goto(pathToFileURL(referencePath).href + `?quiet=1&motion=reduce&mode=${config.mode}&view=settings&section=appearance`); await reference.waitForFunction(() => !!window.WX_APP);
    await compare(page, reference, config, 'appearance', [
      ['pick', '[data-ui-preference="theme"][data-ui-preference-value="system"]', '[data-pick="mode"][data-value="system"]'],
      ['selected pick', `[data-ui-preference="theme"][data-ui-preference-value="${config.mode}"]`, `[data-pick="mode"][data-value="${config.mode}"]`],
      ['preview', '[data-ui-preference="palette"] [data-palette]', '[data-pick="theme"] .thumb'],
      ['tray', '[data-ui-appearance-settings] [class*="settings-group"]', '#settings-page .tray'],
      ['row', '[data-ui-appearance-settings] [class*="settings-row"]', '#settings-page .set-row'],
    ]);
    await photo(page, prefix + '-appearance'); await photo(reference, prefix + '-appearance-reference');
    const choice = (name, value) => page.locator(`[data-ui-preference="${name}"][data-ui-preference-value="${value}"]`);
    const other = config.mode === 'light' ? 'dark' : 'light';
    await respond(page, preferences(accepted, { backgroundNotifications: true, showReasoning: false, sendKey: 'mod-enter' }), false, true);
    await choice('theme', other).evaluate(node => { node.click(); node.click(); }); await expect(choice('theme', other)).toBeDisabled();
    await page.evaluate(() => window.__lunarReleaseAction('update-preferences')); await expect(page.locator('[data-ui-appearance-settings] [role="alert"]')).toBeVisible(); await expect(choice('theme', config.mode)).toHaveAttribute('aria-pressed', 'true'); await photo(page, prefix + '-appearance-failed');
    await choice('theme', other).click(); await expect(choice('theme', other)).toHaveAttribute('aria-pressed', 'true');
    for (const value of ['system', 'light', 'dark']) { if (await choice('theme', value).getAttribute('aria-pressed') !== 'true') await choice('theme', value).click(); await expect(choice('theme', value)).toHaveAttribute('aria-pressed', 'true'); }
    for (const value of ['sand', 'jade', 'ink', 'moon']) { await choice('palette', value).click(); await expect(choice('palette', value)).toHaveAttribute('aria-pressed', 'true'); }
    await choice('density', 'compact').click(); await expect(choice('density', 'compact')).toHaveAttribute('aria-pressed', 'true');
    await choice('motion', 'full').click(); await expect(choice('motion', 'full')).toHaveAttribute('aria-pressed', 'true');
    await choice('motion', 'reduce').click();
    if (config.width <= 860) await page.locator('[data-ui-settings-navigation-open]').click();
    await page.locator('[data-ui-action="close-settings"]').click(); await expect(draft).toHaveValue('保留设置背后的草稿');
    const writes = (await page.evaluate(() => window.__lunarActions)).filter(a => a.type === 'update-preferences');
    for (const write of writes) { assert.deepEqual(Object.keys(write.input), ['preferences']); assert.equal(Object.keys(write.input.preferences).length, 1, 'save only explicitly changed preference'); }
    assert.equal(writes.filter(a => a.input.preferences.composerPredictions !== undefined).length, 2, 'failed preference needs an explicit retry');
    assert.equal(await page.locator('body').textContent().then(text => text.includes('PRIVATE_')), false);
    evidence.paths.push({ config, checks: ['prototype typography/trays/picks', 'language cancel/focus', 'canonical switch/send-key/palette/mode/density/motion', 'synchronous double lock', 'local safe failures/explicit retry', 'preserved main draft', 'no native notification request'] }); await context.close();
  }
  for (const width of [1440, 390]) {
    active = preferences(base, { language: 'zh-CN', theme: 'light', palette: 'moon', motion: 'full' });
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'no-preference' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage(); page.on('pageerror', error => evidence.errors.push(error.message));
    await page.goto(origin + '?preferences-flow');
    if (width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click();
    await reference.goto(pathToFileURL(referencePath).href + '?quiet=1&motion=full&mode=light&view=settings&section=general'); await reference.waitForFunction(() => !!window.WX_APP);
    const settle = target => target.evaluate(() => Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => {}))));
    await settle(page); await settle(reference);
    const freeze = async (target, selector, rowSelector) => target.evaluate(async ({selector,rowSelector}) => {
      const parent = document.querySelector(selector), rows = [...document.querySelectorAll(rowSelector)];
      const nodes = [parent, ...rows.slice(0, 2)];
      const all = nodes.flatMap(node => node.getAnimations());
      all.forEach(animation => animation.pause());
      await Promise.all(all.map(animation => animation.ready));
      window.__settingsMotion = nodes.map(node => {
        const animation = node.getAnimations().filter(a => a.effect.getKeyframes().some(k => k.transform)).at(-1);
        if (!animation) throw new Error('Missing settings entry motion');
        animation.pause(); return animation;
      });
      await Promise.all(window.__settingsMotion.map(animation => animation.ready));
    }, {selector,rowSelector});
    await navigate(page, 'appearance');
    await page.mouse.move(0, 0);
    await freeze(page, '[data-ui-settings-content]', '[data-ui-appearance-settings] [class*="theme-options"] > button');
    await reference.locator('#settings-nav [data-section="appearance"]').dispatchEvent('click');
    await reference.mouse.move(0, 0);
    await freeze(reference, '#settings-page', '#settings-page [data-pick="mode"]');
    const sample = (target, fraction) => target.evaluate(fraction => window.__settingsMotion.map(animation => {
      const timing = animation.effect.getTiming(); animation.currentTime = Number(timing.duration) * fraction + Number(timing.delay);
      const style = getComputedStyle(animation.effect.target);
      const matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
      return { duration: timing.duration, delay: timing.delay, easing: timing.easing === 'linear' ? animation.effect.getKeyframes()[0].easing : timing.easing, opacity: Number(style.opacity), transform: [matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f].map(value => Number(value.toFixed(6))) };
    }), fraction);
    for (const fraction of [0, .25, .5, .75, 1]) {
      const actual = await sample(page, fraction), expected = await sample(reference, fraction);
      assert.deepEqual(actual, expected, 'settings page and staggered rows'); evidence.comparisons.push({ width, motion: 'settings page and rows', fraction, actual, expected });
      await photo(page, `${width}-settings-motion-${fraction}`); await photo(reference, `${width}-settings-reference-${fraction}`);
    }
    await page.evaluate(() => window.__settingsMotion.forEach(a => a.finish())); await reference.evaluate(() => window.__settingsMotion.forEach(a => a.finish()));
    // The prototype's fill:both entry masks its own hover/press CSS forever.
    // Inspect those authored interaction rules independently after entry verification.
    await reference.locator('#settings-page .stagger').evaluateAll(nodes => nodes.forEach(node => node.classList.remove('stagger')));
    evidence.prototypeHoverIsolation = 'Completed prototype stagger removed only for authored pick hover/press; actual entry frames remain unmodified.';
    const pick = page.locator('[data-ui-preference="theme"][data-ui-preference-value="system"]'), refPick = reference.locator('[data-pick="mode"][data-value="system"]');
    const freezePick = async locator => locator.evaluate(async node => {
      window.__pickMotion = node.getAnimations().find(a => a.transitionProperty === 'transform');
      if (!window.__pickMotion) throw new Error('Missing appearance transform transition');
      window.__pickMotion.pause(); await window.__pickMotion.ready;
    });
    const samplePick = (target, fraction) => target.evaluate(fraction => {
      const animation = window.__pickMotion, timing = animation.effect.getTiming(); animation.currentTime = Number(timing.duration) * fraction;
      const style = getComputedStyle(animation.effect.target), matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
      return { duration: timing.duration, easing: timing.easing === 'linear' ? animation.effect.getKeyframes()[0].easing : timing.easing, transform: [matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f].map(value => Number(value.toFixed(6))) };
    }, fraction);
    for (const state of ['hover', 'press']) {
      if (state === 'hover') { await pick.hover(); await freezePick(pick); await refPick.hover(); await freezePick(refPick); }
      else { await page.mouse.down(); await freezePick(pick); await reference.mouse.down(); await freezePick(refPick); }
      for (const fraction of [0, .25, .5, .75, 1]) {
        const actual = await samplePick(page, fraction), expected = await samplePick(reference, fraction); assert.deepEqual(actual, expected, `appearance ${state}`);
        evidence.comparisons.push({ width, motion: `appearance ${state}`, fraction, actual, expected });
      }
      await page.evaluate(() => window.__pickMotion.finish()); await reference.evaluate(() => window.__pickMotion.finish());
      await photo(page, `${width}-appearance-${state}`); await photo(reference, `${width}-appearance-reference-${state}`);
    }
    await page.mouse.move(0,0); await page.mouse.up(); await reference.mouse.move(0,0); await reference.mouse.up();
    const stable = await page.locator('[data-ui-preference="theme"][data-ui-preference-value="system"]').elementHandle();
    await page.evaluate(next => window.__lunarPublishSnapshot(next), active);
    assert.equal(await stable.evaluate(node => node === document.querySelector('[data-ui-preference="theme"][data-ui-preference-value="system"]')), true, 'canonical snapshots keep the control');
    assert.equal(await page.locator('[data-ui-settings-content]').evaluate(node => node.getAnimations().filter(a => !window.__settingsMotion.includes(a)).length), 0, 'no section entry replay on snapshots');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => page.locator('[data-ui-settings-content]').evaluate(node => node.getAnimations().length)).toBe(0);
    await navigate(page, 'general');
    assert.ok(await page.locator('[data-ui-general-settings]').evaluate(node => node.getAnimations({subtree:true}).every(a => Number(a.effect.getTiming().duration) <= .01)), 'reduced section entry has no movement delay');
    await page.emulateMedia({ forcedColors: 'active' }); await photo(page, `${width}-settings-reduced-forced`);
    assert.equal((await page.evaluate(() => window.__lunarActions)).filter(a => a.type === 'update-preferences').length, 0, 'motion never changes preferences');
    evidence.paths.push({ width, checks: ['page/rows/hover/press 0/25/50/75/100% motion', 'actual stagger delays', 'stable canonical control identity', 'no snapshot entry replay', 'reduce cancels active motion', 'forced colors', 'zero preference writes'] });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
  console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, differences: evidence.differences.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests }));
} catch (error) { evidence.failure = String(error.stack ?? error); throw error; }
finally { await writeFile(join(out, 'preference-settings.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done)); }
