import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

// Controlled schedules UI only; never registers a timer, invokes a model or writes user data.
const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, "Usage: schedule-settings.mjs <lunar-fixtures> <output>");
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const base = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
const evidence = { comparisons: [], paths: [], screenshots: [], errors: [], externalRequests: [], scope: "controlled renderer only; no user store or OS effects" };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split("?")[0];
    if (name === "fixture.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(active)); }
    if (["assistants.json", "resources.json"].includes(name)) { res.setHeader("Content-Type", "application/json"); return res.end(await readFile(join(fixtures, name))); }
    if (["app.js", "app.css"].includes(name)) { res.setHeader("Content-Type", name.endsWith("css") ? "text/css" : "application/javascript"); return res.end(await readFile(join(out, name))); }
    res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const referenceUrl = pathToFileURL(resolve("/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html"));
async function settled(page) { await page.evaluate(async () => {
  await document.fonts.ready;
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  await Promise.all(document.getAnimations().filter(animation => animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation => animation.finished.catch(() => {})));
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
}); }
async function photo(page, name) {
  await settled(page);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
  for (const dialog of await page.locator('[role="alertdialog"]').all()) {
    if (!await dialog.isVisible()) continue;
    const bounds = await dialog.evaluate(node => { const r = node.getBoundingClientRect(), footer = node.querySelector('footer').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, footerBottom: footer.bottom, height: innerHeight }; });
    assert.ok(bounds.top >= 0 && bounds.bottom <= bounds.height && bounds.footerBottom <= bounds.bottom, `${name}: visible modal actions`);
  }
  await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" }); evidence.screenshots.push(name);
}
async function navigate(page, section) {
  const toggle = page.locator("[data-ui-settings-navigation-open]"); if (await toggle.isVisible()) await toggle.click();
  await page.locator(`[data-ui-settings-nav="${section}"]`).click();
}
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, background: s.backgroundColor, padding: s.padding, gap: s.gap, font: s.fontSize }; };
const inspectDialog = node => { const s = getComputedStyle(node), r = node.getBoundingClientRect(); return { width: r.width, border: s.borderWidth, radius: s.borderRadius, background: s.backgroundColor }; };
async function respond(page, type, results) {
  await page.evaluate(({ type, results }) => window.__lunarRespondActions(type, results), { type, results });
}
const definition = { kind: "assistant.schedule-definition", scheduleId: "schedule_morning", title: "每日邮件摘要", prompt: "整理昨天的邮件。", trigger: { kind: "cron", expression: "0 9 * * *", timeZone: "Asia/Shanghai" }, enabled: true, revision: 3, createdAt: 1, updatedAt: 2, sessionPolicy: { kind: "isolated" }, modelPolicy: { kind: "active" }, overlapPolicy: "skip_if_running", misfirePolicy: "skip" };
const status = { kind: "assistant.schedule-status", scheduleId: definition.scheduleId, definitionRevision: 3, state: "scheduled", nextAt: Date.UTC(2026, 10, 16, 1) };
function scheduleSnapshot(empty = false, override = {}) {
  const next = structuredClone(active), summary = { ...definition, ...override, kind: "assistant.schedule-summary", status: { ...status, ...override.status } };
  const schedules = empty ? [] : [summary];
  for (const settings of [next.view.settings, next.settings.value]) settings.schedules = { ...next.view.settings.schedules, schedules };
  next.scheduleList.value.schedules = schedules;
  return next;
}
const inspectFull = node => { const s = getComputedStyle(node); return { border: s.borderWidth, radius: s.borderRadius, padding: s.padding, background: s.backgroundColor, color: s.color, gap: s.gap, font: s.fontSize, weight: s.fontWeight, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing, boxShadow: s.boxShadow }; };
async function publish(page, next) { active = next; await page.evaluate(next => window.__lunarPublishSnapshot(next), next); await settled(page); }
async function respondAction(page, type, responses) { await respond(page, type, responses); }
function actionResult(action, options = {}) { return { ok: true, action, snapshot: active, ...options }; }
function found(def = definition) { return actionResult("read-schedule", { output: { kind: "web.schedule-action", action: "read-schedule", result: { kind: "assistant.schedule.found", definition: def, status: { ...status, definitionRevision: def.revision } } } }); }
async function choose(page, name, value) { await page.locator(`[data-ui-select="${name}"]`).click(); await page.locator(`[role="option"][data-ui-select-option="${value}"]`).click(); }
async function menu(page, action) { await page.locator('[data-ui-schedule-menu]').click(); await page.locator(`[data-ui-schedule-${action}]`).click(); }
try {
  const configs = [
    { width: 1440, mode: "light", locale: "zh-CN" }, { width: 1181, mode: "dark", locale: "en" }, { width: 1180, mode: "light", locale: "zh-CN" },
    { width: 861, mode: "dark", locale: "en" }, { width: 860, mode: "light", locale: "zh-CN" }, { width: 561, mode: "dark", locale: "en" },
    { width: 560, mode: "light", locale: "zh-CN" }, { width: 390, mode: "dark", locale: "en" }, { width: 390, height: 480, mode: "light", locale: "zh-CN", touch: true },
  ];
  for (const config of configs) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, theme: config.mode, language: config.locale, motion: "reduce" };
    active.status.value.state.preferences = active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode;
    active = scheduleSnapshot(true);
    const prefix = `${config.width}${config.height ? "x" + config.height : ""}-${config.mode}-${config.locale}`;
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: config.touch ?? false, reducedMotion: "reduce", timezoneId: "Asia/Shanghai" });
    await context.route("**/*", route => { const u = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(u) || u.startsWith(origin)) return route.continue(); evidence.externalRequests.push(u); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage();
    page.on('pageerror', error => evidence.errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') evidence.errors.push(msg.text()); });
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill("保留主对话草稿");
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, 'schedules');
    referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`; await reference.goto(referenceUrl.href);
    await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator('.app').getAttribute('data-sidebar') === 'closed') await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="schedules"]').click();
    for (const [name, actual, expected] of [
      ['heading', page.locator('[data-ui-schedule-settings] > header'), reference.locator('#settings-page .page-head')],
      ['title', page.locator('[data-ui-schedule-settings] h2'), reference.locator('#settings-page .page-head h1')],
      ['empty', page.locator('[data-ui-schedule-empty]'), reference.locator('#settings-page .empty')],
      ['empty mark', page.locator('[data-ui-schedule-empty] > span'), reference.locator('#settings-page .empty-mark')],
      ['empty action', page.locator('[data-ui-schedule-create]'), reference.locator('#settings-page .empty button')],
    ]) { const a = await actual.evaluate(inspectFull), b = await expected.evaluate(inspectFull); assert.deepEqual(a, b, prefix + ': ' + name); evidence.comparisons.push({ config, name, actual: a, expected: b }); }
    await photo(page, prefix + '-empty');
    const actualHeading = await page.locator('[data-ui-schedule-settings] > header').boundingBox(), actualEmpty = await page.locator('[data-ui-schedule-empty]').boundingBox();
    const referenceHeading = await reference.locator('#settings-page .page-head').boundingBox(), referenceEmpty = await reference.locator('#settings-page .empty').boundingBox();
    assert.ok(Math.abs(actualEmpty.y - actualHeading.y - actualHeading.height - (referenceEmpty.y - referenceHeading.y - referenceHeading.height)) < .5, prefix + ': section spacing');
    const add = page.locator('[data-ui-schedule-create]'); await add.click();
    const editor = page.locator('[data-ui-editor-dialog]'), form = editor.locator('form'), input = editor.locator('input[name="title"]');
    await expect(input).toBeFocused();
    await reference.locator('#settings-page [data-dialog="d-schedule"]').click();
    await editor.locator('header button').focus(); await reference.locator('#d-schedule .dialog-head button').focus();
    await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
    await settled(page); await settled(reference);
    for (const [name, actual, expected] of [
      ['editor header', editor.locator('header'), reference.locator('#d-schedule .dialog-head')],
      ['editor title', editor.locator('header h2'), reference.locator('#d-schedule h2')],
      ['field label', editor.locator('label > span').first(), reference.locator('label[for="sc-name"]')],
      ['name input', input, reference.locator('#sc-name')],
      ['prompt textarea', editor.locator('textarea'), reference.locator('#sc-prompt')],
    ]) { const a = await actual.evaluate(inspectFull), b = await expected.evaluate(inspectFull); assert.deepEqual(a, b, prefix + ': ' + name); evidence.comparisons.push({ config, name, actual: a, expected: b }); }
    assert.equal(await form.locator('button[type="submit"]').isEnabled(), false);
    await photo(page, prefix + '-create'); await photo(reference, prefix + '-reference-create');
    const background = await page.locator('[data-ui-schedule-empty]').boundingBox();
    await input.fill('晨间检查'); await editor.locator('textarea').fill('检查昨天的工作并整理摘要。');
    await expect(editor.locator('[name="cronExpression"],input[type="time"],input[type="datetime-local"]')).toHaveCount(0);
    await choose(page, 'frequency', 'weekly');
    const weekday = editor.getByRole('button', { name: config.locale === 'en' ? 'Fri' : '周五', exact: true });
    await weekday.click(); await expect(weekday).toHaveAttribute('aria-pressed', 'true');
    await choose(page, 'frequency', 'monthly'); await choose(page, 'monthDay', '31');
    await choose(page, 'frequency', 'weekdays');
    await editor.getByRole("button", { name: config.locale === "en" ? "Choose time" : "选择时间" }).click();
    await choose(page, 'scheduleHour', '07'); await choose(page, 'scheduleMinute', '30');
    await expect(editor.locator('[data-ui-schedule-preview]')).toContainText('07:30');
    await editor.locator('[data-ui-disclosure-trigger]').click();
    await choose(page, 'timeZone', 'Pacific/Auckland');
    await choose(page, 'sessionMode', 'reuse'); await choose(page, 'modelMode', 'pinned:endpoint_react'); await choose(page, 'misfirePolicy', 'fire_once');
    await expect(editor.locator('input[role="switch"]')).toHaveCount(0);
    await respondAction(page, 'create-schedule', [actionResult('create-schedule', { ok: false, hold: true, message: '受控保存失败' })]);
    await form.locator('button[type="submit"]').click();
    await form.evaluate(node => node.requestSubmit()); await page.keyboard.press('Escape');
    const creates = () => page.evaluate(() => window.__lunarActions.filter(a => a.type === 'create-schedule'));
    assert.equal((await creates()).length, 1); await expect(editor).toBeVisible();
    await expect(input).toBeDisabled(); await page.evaluate(() => window.__lunarReleaseAction('create-schedule'));
    await expect(editor.locator('[role="alert"]')).toHaveText('受控保存失败');
    const created = (await creates())[0]; assert.deepEqual(created.input.definition, { title: '晨间检查', prompt: '检查昨天的工作并整理摘要。', enabled: true, trigger: { kind: 'cron', expression: '30 7 * * 1-5', timeZone: 'Pacific/Auckland' }, sessionPolicy: { kind: 'reuse', sessionId: active.conversation.sessionId }, modelPolicy: { kind: 'pinned', endpointId: 'endpoint_react' }, misfirePolicy: 'fire_once' });
    const footer = await editor.locator('footer').boundingBox(), box = await editor.boundingBox(); assert.ok(footer.y >= box.y && footer.y + footer.height <= box.y + box.height, prefix + ': sticky footer');
    assert.deepEqual(await page.locator('[data-ui-schedule-empty]').boundingBox(), background);
    await photo(page, prefix + '-save-error');
    const cancelName = config.locale === 'en' ? 'Cancel' : '取消';
    await editor.getByRole('button', { name: cancelName, exact: true }).click();
    const discard = page.locator('[data-ui-settings-confirmation="schedule-draft"]'); await discard.waitFor(); await photo(page, prefix + '-discard');
    await discard.getByRole('button', { name: config.locale === 'en' ? 'Keep editing' : '继续编辑', exact: true }).click();
    await expect(input).toHaveValue('晨间检查'); await editor.getByRole('button', { name: cancelName, exact: true }).click();
    await discard.getByRole('button', { name: config.locale === 'en' ? 'Discard changes' : '放弃修改', exact: true }).click();
    await editor.waitFor({ state: 'detached' }); await expect(add).toBeFocused();
    await reference.locator('#d-schedule [data-close]').last().click();
    await reference.locator('#settings-page [data-dialog="d-schedule"]').click();
    await reference.locator('#sc-name').fill(definition.title); await reference.locator('#sc-prompt').fill(definition.prompt); await reference.locator('#sc-save').click();
    await publish(page, scheduleSnapshot());
    const row = page.locator('[data-ui-schedule]'); await row.waitFor();
    for (const [name, actual, expected] of [
      ['tray', page.locator('[data-ui-schedule-list]'), reference.locator('#settings-page .tray')],
      ['row', row, reference.locator('#settings-page .set-row')],
      ['mark', row.locator('span').first(), reference.locator('#settings-page .mark')],
      ['row title', row.locator('strong'), reference.locator('#settings-page .t-medium')],
    ]) { const a = await actual.evaluate(inspectFull), b = await expected.evaluate(inspectFull); assert.deepEqual(a, b, prefix + ': ' + name); evidence.comparisons.push({ config, name, actual: a, expected: b }); }
    await photo(page, prefix + '-list');
    await respondAction(page, 'read-schedule', [found()]); await menu(page, 'edit');
    await editor.locator('textarea').fill('保留我的本地修订。');
    await respondAction(page, 'replace-schedule', [actionResult('replace-schedule', { ok: false, message: '版本已变化', output: { kind: 'web.schedule-action', action: 'replace-schedule', result: { kind: 'assistant.schedule.conflict', operation: 'replace', reason: 'revision_conflict', scheduleId: definition.scheduleId, expectedRevision: 3, message: '版本已变化' } } })]);
    await form.locator('button[type="submit"]').click(); await editor.locator('[data-ui-schedule-resolve]').waitFor();
    const savesBefore = await page.evaluate(() => window.__lunarActions.filter(a => a.type === 'replace-schedule').length);
    await form.evaluate(node => node.requestSubmit()); assert.equal(await page.evaluate(() => window.__lunarActions.filter(a => a.type === 'replace-schedule').length), savesBefore);
    await respondAction(page, 'read-schedule', [actionResult('read-schedule', { ok: false, message: '受控读取失败' }), found({ ...definition, revision: 7, prompt: '另处保存的提示词' })]);
    await editor.locator('[data-ui-schedule-resolve]').click(); await expect(editor.locator('[role="alert"]')).toHaveText('受控读取失败');
    await editor.locator('[data-ui-schedule-resolve]').click(); await editor.locator('[data-ui-schedule-review]').waitFor();
    await expect(editor.locator('textarea')).toHaveValue('保留我的本地修订。'); await photo(page, prefix + '-conflict-review');
    await editor.locator('[data-ui-schedule-resolve]').click();
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(a => a.type === 'replace-schedule').length), savesBefore, prefix + ': review acceptance never submits');
    await respondAction(page, 'replace-schedule', [actionResult('replace-schedule')]); await form.locator('button[type="submit"]').click();
    await editor.waitFor({ state: 'detached' }); await expect(row.locator('[data-ui-schedule-menu]')).toBeFocused();
    const replacement = await page.evaluate(() => window.__lunarActions.filter(a => a.type === 'replace-schedule').at(-1)); assert.equal(replacement.input.expectedRevision, 7); assert.equal(replacement.input.definition.prompt, '保留我的本地修订。');
    await respondAction(page, 'read-schedule', [found({ ...definition, trigger: { kind: 'interval', intervalMs: 7200000, anchorAt: 1794690000000 } })]); await menu(page, 'edit');
    await expect(editor.locator('[data-ui-select="frequency"]')).toHaveText(config.locale === 'en' ? 'Interval' : '间隔');
    await editor.locator('input[name="intervalValue"]').fill('3'); await choose(page, 'intervalUnit', 'days');
    await choose(page, 'frequency', 'once'); await editor.locator('input[name="onceAt"]').fill('2000-01-01');
    await editor.getByRole('button', { name: config.locale === 'en' ? 'Move to tomorrow' : '改为明天' }).click();
    await expect(editor.locator('[data-ui-schedule-preview]')).toContainText(config.locale === 'en' ? 'Next run' : '下次执行');
    await choose(page, 'frequency', 'interval'); await expect(editor.locator('input[name="intervalValue"]')).toHaveValue('3');
    await choose(page, 'frequency', 'calendarWeek'); await expect(editor.locator('[data-ui-schedule-preview] li')).toHaveCount(3); await editor.locator('[data-ui-rule-mode]').click(); await editor.locator('input[name="cronExpression"]').fill('5 12 * * 2'); await choose(page, 'timeZone', 'Europe/Paris'); await expect(editor.locator('[data-ui-schedule-preview] li')).toHaveCount(3);
    await photo(page, prefix + '-custom');
    await editor.getByRole('button', { name: cancelName, exact: true }).click(); await discard.getByRole('button', { name: config.locale === 'en' ? 'Discard changes' : '放弃修改', exact: true }).click(); await editor.waitFor({ state: 'detached' });
    await respondAction(page, 'set-schedule-enabled', [actionResult('set-schedule-enabled', { ok: false, hold: true, message: '停用失败' })]);
    await row.locator('input[role="switch"]').click(); await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(a => a.type === 'set-schedule-enabled').length), 1);
    await page.evaluate(() => window.__lunarReleaseAction('set-schedule-enabled')); await expect(page.locator('[data-ui-schedule-feedback]')).toHaveText('停用失败'); await expect(row.locator('input[role="switch"]')).toBeChecked();
    await menu(page, 'remove');
    const removal = page.locator('[data-ui-schedule-remove-dialog]');
    await respondAction(page, 'remove-schedule', [actionResult('remove-schedule', { ok: false, hold: true, message: '移除失败' })]);
    await removal.locator('[data-ui-schedule-remove-confirm]').click(); await page.keyboard.press('Escape'); await expect(removal).toBeVisible();
    await page.evaluate(() => window.__lunarReleaseAction('remove-schedule')); await expect(removal.locator('[role="alert"]')).toHaveText('移除失败'); await photo(page, prefix + '-remove-error');
    await respondAction(page, 'remove-schedule', [actionResult('remove-schedule', { snapshot: scheduleSnapshot(true) })]); await removal.locator('[data-ui-schedule-remove-confirm]').click(); await removal.waitFor({ state: 'detached' }); await expect(page.locator('[data-ui-schedule-create]')).toBeFocused();
    await page.keyboard.press('Escape'); await page.locator('[data-ui-settings-panel]').waitFor({ state: 'detached' }); await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('保留主对话草稿');
    evidence.paths.push({ config, empty: true, presets: true, exactAdvancedRequest: true, pendingJoin: true, stickyErrorActions: true, dirtyCancel: true, explicitConflict: true, customDrafts: true, removeRetry: true, returnFocus: true, mainDraft: true });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
  await writeFile(join(out, 'schedule-settings.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ cases: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests }));
} finally { await browser.close(); await new Promise(done => server.close(done)); }
