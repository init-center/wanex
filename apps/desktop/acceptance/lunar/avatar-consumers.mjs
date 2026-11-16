import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDir, outputDir] = process.argv.slice(2);
assert(fixtureDir && outputDir, 'Usage: avatar-consumers.mjs <fixtures> <output>');
const fixtures = resolve(fixtureDir), out = resolve(outputDir);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const assistants = JSON.parse(await readFile(join(fixtures, 'assistants.json'), 'utf8'));
let active;
const evidence = { cases: [], comparisons: [], screenshots: [], errors: [], externalRequests: [] };
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split('?')[0];
    if (name === 'fixture.json') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(active)); }
    if (['assistants.json', 'resources.json'].includes(name)) { res.setHeader('Content-Type', 'application/json'); return res.end(await readFile(join(fixtures, name))); }
    if (['app.js', 'app.css'].includes(name)) { res.setHeader('Content-Type', name.endsWith('css') ? 'text/css' : 'application/javascript'); return res.end(await readFile(join(out, name))); }
    res.setHeader('Content-Security-Policy', "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve('apps/desktop/package.json'))('@playwright/test');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const prototype = pathToFileURL('/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html').href;
const parts = ['[data-ui-avatar] > svg > g', '[data-ui-avatar-part="look"]:has([data-part="eye-near"])', '[data-part="eye-near"] [data-ui-avatar-part="eye"]'];
const referenceParts = ['.av-body', '.av-look:has([data-part="eye-near"])', '[data-part="eye-near"] .av-eye'];
async function sample(node, selectors, time) {
  return node.evaluate((host, { selectors, time }) => {
    const nodes = selectors.map(selector => host.querySelector(selector));
    const animations = nodes.map(node => node.getAnimations()[0]);
    for (const animation of animations) { if (animation) { animation.pause(); animation.currentTime = time; } }
    return nodes.map((node, index) => {
      const animation = animations[index]; if (!animation) return null;
      const style = getComputedStyle(node), timing = animation.effect.getTiming();
      return { duration: timing.duration, easing: timing.easing, delay: timing.delay, iterations: timing.iterations, transform: style.transform, origin: style.transformOrigin, box: style.transformBox };
    });
  }, { selectors, time });
}
async function finish(page) {
  await page.evaluate(() => { for (const animation of document.getAnimations()) if (animation.effect?.target.closest?.('[data-ui-avatar],.avatar') && animation.effect.getTiming().iterations !== Infinity) animation.finish(); });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}
async function photo(page, name) {
  await page.screenshot({ path: join(out, `${name}.png`) }); evidence.screenshots.push(name);
}
async function geometry(page) {
  return page.evaluate(() => {
    const timeline = document.querySelector('[data-ui-conversation-timeline]');
    return { composer: document.querySelector('[data-ui-composer]').getBoundingClientRect().y, timeline: timeline.getBoundingClientRect().y, scroll: timeline.scrollTop, last: [...document.querySelectorAll('[data-ui-conversation-row]')].at(-1)?.getBoundingClientRect().y };
  });
}
try {
  for (const cfg of [
    { width: 1440, height: 960, theme: 'light', language: 'zh-CN' },
    { width: 861, height: 960, theme: 'dark', language: 'en' },
    { width: 390, height: 800, theme: 'light', language: 'zh-CN' },
    { width: 390, height: 480, theme: 'dark', language: 'en', touch: true },
  ]) {
    active = structuredClone(base);
    const prefs = { ...active.status.value.state.preferences, theme: cfg.theme, language: cfg.language, motion: 'system' };
    active.status.value.state.preferences = prefs; active.settings.value.renderer.preferences = prefs; active.view.theme = cfg.theme;
    active.team.conversations.forEach(group => { group.memberPreviews = [{ assistantId: 'first', avatarId: 'pearl' }, { assistantId: 'second', avatarId: 'mona' }]; });
    active.home.value.conversationAssistant = { assistant: assistants[0] };
    const context = await browser.newContext({ viewport: { width: cfg.width, height: cfg.height }, hasTouch: !!cfg.touch, reducedMotion: 'no-preference' });
    await context.route('**/*', route => {
      const url = route.request().url();
      if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin + '/')) return route.continue();
      evidence.externalRequests.push(url); return route.abort();
    });
    const page = await context.newPage(), reference = await context.newPage();
    page.on('pageerror', error => evidence.errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin); await reference.goto(prototype + `?quiet=1&mode=${cfg.theme}`);
    await reference.waitForFunction(() => !!window.WX_APP);
    // Compare to the actual sidebar and menu entries, without replacing artwork or choreography.
    await reference.locator('.app').evaluate(node => node.dataset.sidebar = 'open');
    const refRow = reference.locator('.conv[data-conv="g-review"]');
    const row = page.locator('[data-ui-team-row]').first();
    const trigger = page.locator('[data-ui-assistant-selector]');
    const composer = page.locator('[data-ui-composer] textarea');
    await composer.fill('保留草稿 / keep draft');
    const before = await geometry(page), beforeActions = await page.evaluate(() => window.__lunarActions);
    const plus = await page.locator('[data-ui-action="new-conversation"] svg').first().evaluate(node => node.outerHTML);
    if (cfg.width < 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await expect(row).toBeVisible();
    const portraits = row.locator('[data-ui-avatar]');
    await expect(portraits).toHaveCount(2);
    assert.equal(await row.locator('[data-ui-avatar][tabindex]').count(), 0);
    await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
    // Use exposed portions of the overlapping stack; hover must not greet siblings.
    await portraits.nth(0).hover({ position: { x: 3, y: 10 } });
    await expect(portraits.nth(0)).toHaveAttribute('data-ui-avatar-greeting', '');
    assert.equal(await portraits.nth(1).getAttribute('data-ui-avatar-greeting'), null);
    await portraits.nth(1).hover({ position: { x: 16, y: 10 } });
    await expect(portraits.nth(1)).toHaveAttribute('data-ui-avatar-greeting', '');
    await refRow.locator('.avatar').nth(1).hover();
    for (const fraction of [0, .08, .215, .25, .36, .48, .6, .7, .81, 1]) {
      // Each sample owns one portrait, including its body/look/blink tracks.
      const actual = await sample(portraits.nth(1), parts.map(s => s.replace('[data-ui-avatar] > ', ':scope > ')), fraction * 2400);
      const expected = await sample(refRow.locator('.avatar').nth(1), referenceParts, fraction * 2400);
      assert.deepEqual(actual, expected, 'actual stacked avatar matches approved gesture');
      assert(actual.every(Boolean), 'all three tracks are present');
      evidence.comparisons.push({ cfg, source: 'sidebar', fraction, actual, expected });
      if (fraction === .48) await photo(page, `${cfg.width}-${cfg.height}-group-jump`);
    }
    await photo(page, `${cfg.width}-${cfg.height}-group`);
    await finish(page); await finish(reference);
    await page.keyboard.press('Tab'); await row.focus();
    await expect(portraits.nth(0)).toHaveAttribute('data-ui-avatar-greeting', '');
    assert.equal(await portraits.nth(1).getAttribute('data-ui-avatar-greeting'), null);
    await finish(page);
    if (cfg.width < 860) await page.keyboard.press('Escape');
    if (cfg.width < 860) await reference.locator('.app').evaluate(node => node.dataset.sidebar = 'closed');
    await composer.focus(); await trigger.hover();
    await expect(trigger.locator('[data-ui-avatar]')).toHaveAttribute('data-ui-avatar-greeting', '');
    const refTrigger = reference.locator('[data-menu="m-assistant"]').first();
    await refTrigger.hover();
    for (const fraction of [0, .215, .36, .48, .6, .81, 1]) {
      const actual = await sample(trigger, parts, fraction * 2400), expected = await sample(refTrigger, referenceParts, fraction * 2400);
      assert.deepEqual(actual, expected, 'actual current assistant matches approved gesture');
      evidence.comparisons.push({ cfg, source: 'current-assistant', fraction, actual, expected });
    }
    const plate = node => { const style = getComputedStyle(node), box = node.getBoundingClientRect(); return { width: box.width, height: box.height, radius: style.borderRadius, background: style.backgroundColor }; };
    const actualPlate = await trigger.locator('[data-ui-avatar]').evaluate(plate), expectedPlate = await reference.locator('[data-menu="m-assistant"] .avatar').evaluate(plate);
    assert.deepEqual(actualPlate, expectedPlate, 'selected assistant plate matches approved chip');
    evidence.comparisons.push({ cfg, source: 'current-assistant-plate', actual: actualPlate, expected: expectedPlate });
    assert.deepEqual(await geometry(page), before, 'hover preserves transcript and composer geometry');
    assert.deepEqual(await page.evaluate(() => window.__lunarActions), beforeActions, 'hover has no Client actions');
    await expect(composer).toBeFocused();
    await trigger.click();
    const option = page.locator('[data-ui-assistant-option="asst_lunar_1"]');
    await expect(option).toBeVisible(); await option.hover();
    await expect(option.locator('[data-ui-avatar]')).toHaveAttribute('data-ui-avatar-greeting', '');
    // Open the actual prototype menu through its ordinary trigger.
    await reference.locator('[data-menu="m-assistant"]').first().click();
    const refOption = reference.locator('#m-assistant [data-avatar="ada"]');
    await refOption.hover();
    for (const fraction of [0, .215, .36, .48, .6, .81, 1]) {
      const actual = await sample(option, parts, fraction * 2400), expected = await sample(refOption, referenceParts, fraction * 2400);
      assert.deepEqual(actual, expected, 'actual assistant option matches approved gesture');
      evidence.comparisons.push({ cfg, source: 'assistant-option', fraction, actual, expected });
      if (fraction === .48) await photo(page, `${cfg.width}-${cfg.height}-assistant-jump`);
    }
    await photo(page, `${cfg.width}-${cfg.height}-assistant`);
    await finish(page);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused(); await expect(trigger).toContainText(assistants[0].name);
    await expect(composer).toHaveValue('保留草稿 / keep draft');
    assert.deepEqual(await geometry(page), before);
    assert.equal(await page.locator('[data-ui-action="new-conversation"] svg').first().evaluate(node => node.outerHTML), plus, 'approved plus is preserved');
    const calls = await page.evaluate(() => window.__lunarActions);
    assert.deepEqual(calls.slice(beforeActions.length).map(action => action.type), ['list-assistants']);
    // Application and system preferences both suppress gestures at the actual entry.
    await trigger.evaluate(node => { node.closest('[data-motion]').dataset.motion = 'reduce'; });
    await trigger.hover(); assert.equal(await trigger.locator('[data-ui-avatar]').getAttribute('data-ui-avatar-greeting'), null);
    await trigger.evaluate(node => { node.closest('[data-motion]').dataset.motion = 'full'; });
    await page.emulateMedia({ reducedMotion: 'reduce' }); await trigger.hover();
    assert.equal(await trigger.locator('[data-ui-avatar]').getAttribute('data-ui-avatar-greeting'), null);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.equal(await trigger.locator('[data-ui-avatar]').getAttribute('data-ui-avatar-greeting'), null, 'preference change does not replay');
    if (cfg.touch) {
      await trigger.tap(); await expect(option).toBeVisible();
      assert.equal(await trigger.locator('[data-ui-avatar]').getAttribute('data-ui-avatar-greeting'), null, 'touch opens immediately without hover');
      await page.keyboard.press('Escape'); await finish(page);
      await expect(composer).toHaveValue('保留草稿 / keep draft');
    }
    // The same controller also serves the actual Settings list, without opening an editor.
    if (cfg.width < 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click();
    const nav = page.locator('[data-ui-settings-navigation-open]');
    if (await nav.isVisible()) await nav.click();
    await page.locator('[data-ui-settings-nav="assistants"]').click();
    const settingsRow = page.locator('[data-ui-assistant-open]').first();
    await expect(settingsRow).toBeVisible();
    const beforeSettingsHover = await page.evaluate(() => window.__lunarActions);
    await settingsRow.hover();
    await expect(settingsRow.locator('[data-ui-avatar]')).toHaveAttribute('data-ui-avatar-greeting', '');
    assert.deepEqual(await page.evaluate(() => window.__lunarActions), beforeSettingsHover);
    assert.equal(await page.locator('[data-ui-editor-dialog]').count(), 0, 'hover does not open the assistant editor');
    // Fresh canonical group: member identities are supplied by the existing page contract.
    active = structuredClone(active);
    const group = { ...active.team.conversations[0], coordinatorParticipantId: 'member-0' };
    active.team.state = 'ready'; active.team.conversationId = group.conversationId;
    active.team.page = { kind: 'assistant.team-conversation-page', conversation: group, assistants, observedAt: 1, work: [], messages: [], rounds: [], deliveries: [],
      participants: assistants.slice(0, 2).map((assistant, index) => ({ participantId: `member-${index}`, kind: 'agent', state: 'active', displayName: assistant.name, role: assistant.description, assistant: { id: assistant.id, revision: assistant.revision }, avatarId: assistant.avatarId, createdAt: 1, updatedAt: 1 })) };
    active.status.value.state.selection = { kind: 'team', conversationId: group.conversationId };
    Object.assign(active.view, { selection: active.status.value.state.selection, title: group.title, teamState: 'ready', team: active.team });
    const memberPage = await context.newPage();
    memberPage.on('pageerror', error => evidence.errors.push(error.message));
    memberPage.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await memberPage.goto(origin);
    const titleStack = memberPage.locator('[data-ui-title-avatars]');
    await expect(titleStack.locator('[data-ui-avatar]')).toHaveCount(2);
    await reference.goto(prototype + `?quiet=1&mode=${cfg.theme}&conv=g-review`);
    await reference.waitForFunction(() => !!window.WX_APP);
    const stackShape = node => {
      const avatars = [...node.querySelectorAll('[data-ui-avatar],.avatar')], bounds = node.getBoundingClientRect();
      return { width: bounds.width, height: bounds.height, avatars: avatars.map(avatar => {
        const box = avatar.getBoundingClientRect(), style = getComputedStyle(avatar);
        return { x: box.x - bounds.x, y: box.y - bounds.y, width: box.width, height: box.height, radius: style.borderRadius, ring: style.boxShadow };
      }) };
    };
    const actualStack = await titleStack.evaluate(stackShape), expectedStack = await reference.locator('#title-avatars').evaluate(stackShape);
    assert.deepEqual(actualStack, expectedStack, 'canonical title stack matches approved24px rings and overlap');
    evidence.comparisons.push({ cfg, source: 'group-title-stack', actual: actualStack, expected: expectedStack });
    await titleStack.locator('[data-ui-avatar]').nth(1).hover({ position: { x: 18, y: 12 } });
    await expect(titleStack.locator('[data-ui-avatar]').nth(1)).toHaveAttribute('data-ui-avatar-greeting', '');
    assert.equal(await titleStack.locator('[data-ui-avatar]').nth(0).getAttribute('data-ui-avatar-greeting'), null);
    await photo(memberPage, `${cfg.width}-${cfg.height}-group-title`);
    assert.equal(await memberPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await memberPage.locator('[data-ui-action="toggle-group-details"]').click();
    const member = memberPage.locator('[data-ui-team-participant="member-1"]');
    await expect(member).toBeVisible();
    const beforeMemberHover = await memberPage.evaluate(() => window.__lunarActions);
    await member.locator('strong').hover();
    await expect(member.locator('[data-ui-avatar]')).toHaveAttribute('data-ui-avatar-greeting', '');
    assert.deepEqual(await memberPage.evaluate(() => window.__lunarActions), beforeMemberHover);
    await photo(memberPage, `${cfg.width}-${cfg.height}-members`);
    const mismatched = structuredClone(active); mismatched.view.selection = { kind: 'team', conversationId: 'other-group' };
    await memberPage.evaluate(snapshot => window.__lunarPublishSnapshot(snapshot), mismatched);
    await expect(titleStack).toHaveCount(0);
    await memberPage.evaluate(snapshot => window.__lunarPublishSnapshot(snapshot), base);
    await expect(titleStack).toHaveCount(0);
    evidence.cases.push({ cfg, paths: ['stack-pointer-siblings', 'keyboard-host', 'current-assistant', 'menu-option', 'settings-list', 'canonical-group-title', 'member-identity-row', 'draft-focus-layout', 'no-extra-actions', 'reduced-motion', 'preserved-plus', ...(cfg.touch ? ['touch-open-without-hover'] : [])] });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
  console.log(JSON.stringify({ cases: evidence.cases.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: 0, externalRequests: 0 }));
} finally {
  await writeFile(join(out, 'avatar-consumers.json'), JSON.stringify(evidence, null, 2) + '\n');
  await browser.close(); await new Promise(done => server.close(done));
}
