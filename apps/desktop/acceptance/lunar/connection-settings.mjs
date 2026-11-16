import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: connection-settings.mjs <fixtures> <output>');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], errors: [], externalRequests: [], scope: 'production renderer, actual CSP, controlled ServerProfileClient; no user store or OS effects' };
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
const profile = { profileId: 'workstation', name: '工作站', serverUrl: 'https://workstation.invalid', credentialConfigured: true, createdAt: 1, updatedAt: 1 };
const added = { ...profile, profileId: 'lunar-new', name: 'New workstation', serverUrl: 'https://new.invalid' };
async function respond(page, method, responses) { await page.evaluate(({ method, responses }) => window.__lunarRespondConnections(method, responses), { method, responses }); }
async function calls(page, method) { return page.evaluate(method => window.__lunarConnectionCalls.filter(call => call.method === method), method); }
async function navigate(page, section) {
  const toggle = page.locator('[data-ui-settings-navigation-open]'); if (await toggle.isVisible()) await toggle.click();
  await page.locator(`[data-ui-settings-nav="${section}"]`).click();
}
async function photo(page, name) {
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
  for (const bounds of await page.locator('[data-ui-server-profile-form], [data-ui-settings-confirmation]').evaluateAll(nodes => nodes.filter(n => n.getClientRects().length && !n.closest('[inert]')).map(n => { const rect = n.getBoundingClientRect(), footer = n.querySelector('footer').getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, footerTop: footer.top, footerBottom: footer.bottom, height: innerHeight }; }))) {
    assert.ok(bounds.top >= 0 && bounds.bottom <= bounds.height && bounds.footerBottom <= bounds.height && bounds.footerTop >= bounds.top, name + ': all actions visible ' + JSON.stringify(bounds));
  }
  await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' }); evidence.screenshots.push(name);
}
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, padding: s.padding, color: s.color, background: s.backgroundColor, size: s.fontSize, family: s.fontFamily, weight: s.fontWeight, line: s.lineHeight, gap: s.gap === 'normal' ? '0px' : s.gap }; };
const geometry = page => page.locator('.connections-list').evaluate(node => { const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height }; });
try {
  for (const config of [{ width: 1440, mode: 'light', locale: 'zh-CN' }, { width: 1181, mode: 'dark', locale: 'en' }, { width: 1180, mode: 'light', locale: 'zh-CN' }, { width: 861, mode: 'dark', locale: 'en' }, { width: 860, mode: 'light', locale: 'zh-CN' }, { width: 561, mode: 'dark', locale: 'en' }, { width: 560, mode: 'light', locale: 'zh-CN' }, { width: 390, mode: 'dark', locale: 'en' }, { width: 390, height: 480, mode: 'light', locale: 'zh-CN', touch: true }]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'reduce' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode; active.view.motion = 'reduce';
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage(), prefix = `${config.width}${config.height ? 'x' + config.height : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', msg => { if (msg.type() === 'error') evidence.errors.push(msg.text()); });
    await page.addInitScript(() => { window.__connectionTrace = []; for (const name of ['keydown', 'focusin']) document.addEventListener(name, event => window.__connectionTrace.push({ type: event.type, key: event.key, target: event.target.outerHTML?.slice(0, 180), active: document.activeElement?.outerHTML?.slice(0, 180) }), true); });
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill('保留主对话草稿');
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, 'connections');
    const referenceUrl = pathToFileURL(referencePath); referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator('.app').getAttribute('data-sidebar') === 'closed') await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="connections"]').click();
    await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
    for (const [name, actual, expected] of [['title', '[data-ui-connections-section] h2', '#settings-page h1'], ['add', '[data-ui-server-profile-action="add"]', '#settings-page .page-head .btn-primary'], ['tray', '.connections-list', '#settings-page .tray'], ['row', '.server-profile-item', '#settings-page .set-row'], ['mark', '.connection-mark', '#settings-page .mark'], ['name', '.server-profile-copy > span', '#settings-page .t-medium'], ['description', '.server-profile-copy > small', '#settings-page .set-row p'], ['more', '.connection-more', '#settings-page .icon-btn']]) {
      const a = await page.locator(actual).first().evaluate(inspect), e = await reference.locator(expected).first().evaluate(inspect);
      assert.deepEqual(a, e, `${prefix}: ${name}`); evidence.comparisons.push({ config, name, actual: a, expected: e });
    }
    await photo(page, prefix + '-list'); await photo(reference, prefix + '-list-reference');
    const list = await page.locator('.connections-list').elementHandle(), before = await geometry(page);
    const add = page.locator('[data-ui-server-profile-action="add"]'), more = page.locator('[data-ui-server-profile-action="more"]').first();
    await add.click();
    const dialog = page.locator('[data-ui-editor-dialog]'), form = page.locator('[data-ui-server-profile-form]');
    await expect(form.locator('[data-ui-server-profile-field="name"]')).toBeFocused();
    assert.equal(await list.evaluate(node => node.isConnected && node === document.querySelector('.connections-list')), true);
    assert.deepEqual(await geometry(page), before, 'opening editor does not move its original list');
    // Compare actual form with the same canonical editor frame and fields in the prototype.
    await reference.evaluate(() => document.querySelector('#d-provider').showModal());
    await reference.locator('#pv-key').blur(); await form.locator('[data-ui-server-profile-field="name"]').blur();
    for (const [name, actual, expected] of [['dialog', '[data-ui-editor-dialog]', '#d-provider'], ['label', '.server-profile-fields label > span', '#d-provider .field label'], ['input', '[data-ui-server-profile-field="credential"]', '#pv-key'], ['save', '.server-profile-actions [type="submit"]', '#pv-save'], ['cancel', '.server-profile-actions [data-quiet]', '#d-provider .dialog-foot .btn-ghost']]) {
      const a = await page.locator(actual).first().evaluate(inspect), e = await reference.locator(expected).first().evaluate(inspect);
      assert.deepEqual(a, e, `${prefix}: ${name}`); evidence.comparisons.push({ config, name, actual: a, expected: e });
    }
    await expect(form.locator('[type="submit"]')).toBeDisabled();
    await photo(page, prefix + '-create'); await reference.evaluate(() => document.querySelector('#d-provider').close());
    await form.locator('.server-profile-advanced [data-ui-disclosure-trigger]').click();
    await form.locator('[data-ui-server-profile-field="profile-id"]').fill(added.profileId);
    await form.locator('[data-ui-server-profile-field="name"]').fill(added.name);
    await form.locator('[data-ui-server-profile-field="server-url"]').fill(added.serverUrl);
    await form.locator('[data-ui-server-profile-field="credential"]').fill('controlled-secret');
    await photo(page, prefix + '-advanced');
    await page.keyboard.press('Escape');
    const discard = page.locator('[data-ui-settings-confirmation="connection-discard"]'); await discard.waitFor();
    await photo(page, prefix + '-discard'); await page.keyboard.press('Escape'); await discard.waitFor({ state: 'hidden' });
    await expect(form.locator('[data-ui-server-profile-field="credential"]')).toHaveValue('controlled-secret');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    try { await expect(discard).toBeHidden(); } catch (error) { await photo(page, prefix + '-rapid-escape-failure'); console.log(prefix, JSON.stringify(await page.evaluate(() => window.__connectionTrace.slice(-35)))); throw error; } await expect(form).toBeVisible();
    await respond(page, 'save', [{ ok: false, hold: true, message: 'Controlled write failed' }]);
    await form.locator('[type="submit"]').click(); await expect(form.locator('[type="submit"]')).toBeDisabled();
    await page.keyboard.press('Escape'); await expect(form).toBeVisible();
    assert.equal((await calls(page, 'save')).length, 1);
    await photo(page, prefix + '-saving');
    await page.evaluate(() => window.__lunarReleaseConnection('save'));
    await form.locator('[role="alert"]').waitFor(); await expect(form.locator('[type="submit"]')).toBeFocused();
    await expect(form.locator('[data-ui-server-profile-field="credential"]')).toHaveValue('controlled-secret');
    assert.ok(!(await form.innerText()).includes('controlled-secret')); await photo(page, prefix + '-save-error');
    await respond(page, 'save', [{ ok: true, profile: added }]); await respond(page, 'list', [{ ok: false, hold: true, message: 'Controlled readback failed' }]);
    await form.locator('[type="submit"]').click();
    await expect(form.locator('[data-ui-server-profile-field="credential"]')).toHaveValue('');
    await page.evaluate(() => window.__lunarReleaseConnection('list'));
    await form.locator('[role="alert"]').waitFor(); const retry = form.locator('[role="alert"] button'); await expect(retry).toBeFocused();
    await expect(form.locator('[type="submit"]')).toBeDisabled(); await photo(page, prefix + '-readback-error');
    assert.deepEqual((await calls(page, 'save')).map(call => call.input), [0, 1].map(() => ({ profileId: added.profileId, name: added.name, serverUrl: added.serverUrl, credential: 'controlled-secret' })));
    await respond(page, 'list', [{ ok: true, profiles: [profile, added] }]); await retry.click(); await dialog.waitFor({ state: 'hidden' });
    const addedTrigger = page.locator('[data-ui-server-profile="lunar-new"] [data-ui-server-profile-action="more"]'); await expect(addedTrigger).toBeFocused();
    assert.equal((await calls(page, 'save')).length, 2, 'acknowledged writes never replay from read retry');
    assert.equal((await calls(page, 'list')).length, 2); await photo(page, prefix + '-created');
    await more.click(); await page.locator('[data-ui-server-profile-action="edit"]').click();
    await expect(form.locator('[data-ui-server-profile-field="name"]')).toHaveValue(profile.name);
    await expect(form.locator('[data-ui-server-profile-field="profile-id"]')).toBeDisabled();
    await form.locator('[data-ui-server-profile-field="name"]').fill('Renamed');
    await respond(page, 'save', [{ ok: true, profile: { ...profile, name: 'Renamed' } }]); await respond(page, 'list', [{ ok: true, profiles: [{ ...profile, name: 'Renamed' }, added] }]);
    await form.locator('[type="submit"]').click(); await dialog.waitFor({ state: 'hidden' }); await expect(more).toBeFocused();
    assert.deepEqual((await calls(page, 'save')).at(-1).input, { profileId: profile.profileId, name: 'Renamed', serverUrl: profile.serverUrl }, 'blank credential retains existing secret');
    const editedBefore = await geometry(page);
    await more.click(); await page.locator('[data-ui-server-profile-action="edit"]').click(); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
    await expect(more).toBeFocused(); assert.deepEqual(await geometry(page), editedBefore);
    await add.click(); await form.locator('[data-ui-server-profile-field="name"]').fill('Discard this draft'); await page.keyboard.press('Escape'); await discard.waitFor();
    await page.locator('[data-ui-settings-confirm-action="connection-discard"]').click(); await dialog.waitFor({ state: 'hidden' }); await expect(add).toBeFocused();
    assert.deepEqual(await geometry(page), editedBefore, 'discard preserves list geometry');
    await more.click(); await page.locator('[data-ui-server-profile-action="edit"]').click();
    await form.locator('[data-ui-server-profile-field="name"]').fill('Saved before refresh');
    await respond(page, 'save', [{ ok: true, profile: { ...profile, name: 'Saved before refresh' } }]); await respond(page, 'list', [{ ok: false, message: 'Controlled readback failed' }]);
    await form.locator('[type="submit"]').click(); await form.locator('[role="alert"]').waitFor();
    await form.locator('.server-profile-actions > [data-quiet]').click(); await dialog.waitFor({ state: 'hidden' });
    await expect(discard).toBeHidden(); const listRetry = page.locator('[data-ui-connections-section] > .review-error button'); await expect(listRetry).toBeFocused();
    await expect(add).toBeDisabled(); await photo(page, prefix + '-saved-readback-list');
    await respond(page, 'list', [{ ok: true, profiles: [{ ...profile, name: 'Saved before refresh' }, added] }]); await listRetry.click();
    await expect(add).toBeFocused(); assert.equal((await calls(page, 'save')).length, 4); assert.equal((await calls(page, 'list')).length, 5);
    await page.keyboard.press('Escape'); await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('保留主对话草稿');
    evidence.paths.push({ config, checks: 'exact list/form styles, stable DOM/geometry, advanced, dirty close, nested Escape, pending Escape, credential-safe explicit retry, acknowledgement clears secret before readback, readback-only retry, save focus, edit preserves credential, unedited close, discard, main draft' });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally {
  await writeFile(join(out, 'connection-settings.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done));
}
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors.length, externalRequests: evidence.externalRequests.length }));
