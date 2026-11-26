import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

// Production renderer with controlled results only; no models, native pickers or user store.
const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, "Usage: assistant-settings.mjs <lunar-fixtures> <output>");
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const base = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
const profiles = JSON.parse(await readFile(join(fixtures, "assistants.json"), "utf8"));
const evidence = { comparisons: [], paths: [], screenshots: [], downloads: [], errors: [], externalRequests: [], scope: "controlled renderer only; no user store or OS effects" };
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
async function respond(page, type, values) { await page.evaluate(({ type, values }) => window.__lunarRespondActions(type, values), { type, values }); }
const result = value => ({ ok: true, action: "save-assistant", snapshot: active, output: { kind: "web.assistant-library", result: value } });
const library = assistants => ({ ok: true, action: "list-assistants", snapshot: active, output: { kind: "web.assistant-library", result: { kind: "assistant.library", available: true, assistants } } });
async function settled(page) { await page.evaluate(async () => {
  await document.fonts.ready;
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  await Promise.all(document.getAnimations().filter(animation => Number.isFinite(animation.effect?.getTiming().iterations)).map(animation => animation.finished.catch(() => {})));
}); }
async function navigate(page, section) {
  const toggle = page.locator('[data-ui-settings-navigation-open]'); if (await toggle.isVisible()) await toggle.click();
  await page.locator(`[data-ui-settings-nav="${section}"]`).click();
}
async function photo(page, name) {
  await settled(page);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name}: page overflow`);
  assert.equal(await page.locator("body").innerText().then(text => text.includes("PRIVATE_ASSISTANT")), false, `${name}: safe error`);
  for (const modal of await page.locator('[data-ui-editor-dialog], [role="alertdialog"], [data-ui-avatar-picker]').all()) {
    if (!await modal.isVisible()) continue;
    const b = await modal.boundingBox(); const v = page.viewportSize();
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width + .5 && b.y + b.height <= v.height + .5, `${name}: layer bounds`);
  }
  const restoreAction = page.locator('[data-ui-assistant-restore-review]');
  if (await restoreAction.isVisible()) {
    const rect = await restoreAction.boundingBox();
    assert.ok(rect.y >= 0 && rect.y + rect.height <= page.viewportSize().height, `${name}: restore feedback action visible`);
  }
  await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" }); evidence.screenshots.push(name);
}
const inspect = node => { const s = getComputedStyle(node); return { border: s.borderWidth, radius: s.borderRadius, padding: s.padding, background: s.backgroundColor, color: s.color, gap: s.gap === "normal" ? "0px" : s.gap, font: s.fontSize, weight: s.fontWeight, lineHeight: s.lineHeight, tracking: s.letterSpacing }; };
async function compare(page, reference, config, name, selector, target) {
  const actual = await page.locator(selector).first().evaluate(inspect), expected = await reference.locator(target).first().evaluate(inspect);
  assert.deepEqual(actual, expected, `${config.width}: ${name}`); evidence.comparisons.push({ config, name, actual, expected });
}
async function choose(page, editor, label, value) {
  await editor.getByRole('combobox', { name: label, exact: true }).click();
  await page.locator(`[data-ui-select-option="${value}"]`).click();
}
try {
  for (const config of [{ width: 1440, mode: "light", locale: "zh-CN" }, { width: 1181, mode: "dark", locale: "en" }, { width: 1180, mode: "light", locale: "zh-CN" }, { width: 861, mode: "dark", locale: "en" }, { width: 860, mode: "light", locale: "zh-CN" }, { width: 561, mode: "dark", locale: "en" }, { width: 560, mode: "light", locale: "zh-CN" }, { width: 390, mode: "dark", locale: "en" }, { width: 390, height: 480, mode: "light", locale: "zh-CN", touch: true }]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: "reduce" };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode; active.view.motion = "reduce";
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: config.touch ?? false, reducedMotion: "reduce", acceptDownloads: true });
    await context.route("**/*", route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage(), zh = config.locale === "zh-CN";
    page.on("pageerror", error => evidence.errors.push(error.message)); page.on("console", message => { if (message.type() === "error") evidence.errors.push(message.text()); });
    const prefix = `${config.width}${config.height ? `x${config.height}` : ""}-${config.mode}-${config.locale}`;
    const text = { cancel: zh ? "取消" : "Cancel", retry: zh ? "重试" : "Retry", model: zh ? "模型" : "Model", access: zh ? "工具偏好" : "Tool preference", selected: zh ? "指定" : "Selected", all: zh ? "允许所有已启用的服务器" : "Allow all enabled servers", loadSaved: zh ? "载入已保存版本" : "Load saved version", duplicate: zh ? "创建副本" : "Create a copy", keep: zh ? "继续编辑" : "Keep editing", discard: zh ? "放弃更改" : "Discard changes" };
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill("主对话草稿不要丢失");
    await respond(page, "list-assistants", [{ ok: false, action: "list-assistants", snapshot: active, message: "PRIVATE_ASSISTANT_READ" }, library(profiles)]);
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, "assistants");
    const section = page.locator('[data-ui-assistant-settings]'); await section.locator('[role="alert"]').waitFor(); await photo(page, prefix + "-read-error");
    await section.getByRole('button', { name: text.retry, exact: true }).click(); await page.locator('[data-ui-assistant-open]').first().waitFor();
    referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator('.app').getAttribute('data-sidebar') === "closed") await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="assistants"]').click();
    await settled(page); await settled(reference);
    for (const [name, actual, expected] of [
      ["heading", '[data-ui-settings-heading]', '#settings-page .page-head'], ["title", '[data-ui-settings-heading] h2', '#settings-page h1'],
      ["tray", '[data-ui-assistant-list]', '#assistant-list'], ["row", '[data-ui-assistant-list] > li', '#assistant-list .set-row'],
      ["name", '[data-ui-assistant-open] strong', '#assistant-list .t-medium'], ["description", '[data-ui-assistant-open] small', '#assistant-list p'],
      ["model tag", '[data-ui-assistant-list] > li > span', '#assistant-list .tag'],
    ]) await compare(page, reference, config, name, actual, expected);
    const gap = await section.evaluate(node => node.querySelector('[data-ui-assistant-list]').getBoundingClientRect().top - node.querySelector('header').getBoundingClientRect().bottom);
    assert.equal(gap, 20, `${prefix}: heading gap`); await photo(page, prefix + "-list");
    await page.locator('[data-ui-action="new-assistant"]').click();
    const editor = page.locator('[data-ui-editor-dialog]'), name = editor.locator('input[name="assistantName"]');
    await expect(name).toBeFocused(); await editor.locator('header button').focus();
    await reference.locator('#settings-page [data-dialog="d-assistant"]').click(); await reference.locator('#d-assistant .dialog-head [data-close]').focus();
    await page.mouse.move(0, 0); await reference.mouse.move(0, 0); await settled(page); await settled(reference);
    for (const [label, actual, expected] of [
      ["editor header", '[data-ui-editor-dialog] > header', '#d-assistant .dialog-head'],
      ["profile", '[data-ui-editor-dialog] [data-ui-avatar-edit]', '#d-assistant .avatar-edit'],
      ["tabs", '[data-ui-editor-dialog] [role="tablist"]', '#assistant-tabs'],
      ["tab", '[data-ui-editor-dialog] #assistant-tab-config', '#assistant-tabs button'],
      ["field label", '[data-ui-editor-dialog] label > span', '#d-assistant .field > label'],
      ["name field", 'input[name="assistantName"]', '#a-name'],
      ["identity", '[data-ui-editor-dialog] textarea[data-ui-field]', '#a-prompt'],
    ]) await compare(page, reference, config, label, actual, expected);
    await photo(page, prefix + "-create"); await photo(reference, prefix + "-reference-create");
    await name.fill("每日设计助手"); await editor.locator('[data-ui-avatar-edit]').click();
    await reference.locator('#d-assistant [data-menu="m-avatars"]').click();
    const picker = page.locator('[data-ui-avatar-picker]'); await picker.waitFor();
    await page.mouse.move(0, 0); await reference.mouse.move(0, 0); await settled(page); await settled(reference);
    await compare(page, reference, config, "avatar grid", '[data-ui-avatar-picker] [role="group"]', '#avatar-grid');
    await compare(page, reference, config, "avatar popup", '[data-ui-avatar-picker]', '#m-avatars');
    await compare(page, reference, config, "avatar choice", '[data-ui-avatar-choice="leonardo"]', '#avatar-grid [data-avatar="leonardo"]');
    await photo(page, prefix + "-avatars");
    await picker.locator('[data-ui-avatar-choice="pearl"]').focus(); await page.keyboard.press('ArrowRight');
    await expect(picker.locator('[data-ui-avatar-choice="mona"]')).toBeFocused(); await page.keyboard.press('Escape');
    await picker.waitFor({ state: "detached" }); await expect(editor.locator('[data-ui-avatar-edit]')).toBeFocused();
    await editor.locator('[data-ui-avatar-edit]').click(); await page.locator('[data-ui-avatar-choice="leonardo"]').click();
    await picker.waitFor({ state: "detached" }); await expect(editor.locator('[data-ui-avatar-edit] [data-ui-avatar]')).toHaveAttribute('data-ui-avatar', 'leonardo');
    await expect(editor.locator('[data-ui-avatar-edit]')).toBeFocused(); assert.equal(await page.evaluate(() => window.__lunarActions.filter(x => x.type === "save-assistant").length), 0);
    await reference.keyboard.press('Escape'); await reference.locator('#assistant-tabs [data-value="ability"]').click();
    await editor.locator('#assistant-tab-capabilities').click(); await page.locator('[data-ui-assistant-library-capabilities]').waitFor();
    await compare(page, reference, config, "tool tray", '[data-ui-editor-dialog] fieldset:has([data-ui-assistant-tool])', '#d-assistant [data-tab="ability"] .tray');
    await compare(page, reference, config, "tool row", '[data-ui-editor-dialog] label:has([data-ui-assistant-tool="workspaceRead"])', '#d-assistant [data-tab="ability"] .set-row');
    await choose(page, editor, text.access, 'read_only');
    await expect(editor.locator('[data-ui-assistant-tool="workspaceWrite"]')).toBeDisabled(); await expect(editor.locator('[data-ui-assistant-tool="workspaceExecute"]')).toBeDisabled();
    await choose(page, editor, text.access, 'workspace'); await expect(editor.locator('[data-ui-assistant-tool="workspaceWrite"]')).toBeEnabled();
    const capabilities = page.locator('[data-ui-assistant-library-capabilities]');
    await capabilities.locator('[role="group"] button').nth(1).click();
    await capabilities.locator('label').filter({ hasText: "PDF 处理" }).locator('input').check();
    const serverAll = capabilities.locator('fieldset').nth(1).locator('label').first().locator('input'); await serverAll.uncheck();
    await capabilities.locator('label').filter({ hasText: "网页搜索" }).locator('input').check();
    await compare(page, reference, config, "selected skill row", '[data-ui-assistant-skill-source] label', '#d-assistant [data-tab="ability"] .set-row');
    await photo(page, prefix + "-capabilities");
    await editor.locator('#assistant-tab-config').click(); await choose(page, editor, text.model, 'endpoint_react');
    const rulesTrigger = editor.getByRole('button', { name: 'AGENTS.md', exact: true }); await rulesTrigger.click();
    const file = editor.locator('input[type="file"]'), rules = editor.locator('#assistant-rules');
    await file.setInputFiles({ name: 'AGENTS.md', mimeType: 'text/markdown', buffer: Buffer.from([0xff, 0xff]) });
    await editor.locator('[data-ui-form-actions] [role="alert"]').waitFor(); await photo(page, prefix + "-import-error");
    const imported = '# Working rules\n\n保留准确证据，不重复执行。\n';
    await file.setInputFiles({ name: 'AGENTS.md', mimeType: 'text/markdown', buffer: Buffer.from(imported) }); await expect(rules).toHaveValue(imported);
    await editor.getByRole('button', { name: zh ? '撤销' : 'Undo', exact: true }).click(); await expect(rules).toHaveValue('');
    await file.setInputFiles({ name: 'AGENTS.md', mimeType: 'text/markdown', buffer: Buffer.from(imported) }); await expect(rules).toHaveValue(imported);
    const downloadWait = page.waitForEvent('download'); await editor.getByRole('button', { name: zh ? '导出 AGENTS.md' : 'Export AGENTS.md', exact: true }).click();
    const download = await downloadWait; assert.equal(download.suggestedFilename(), 'AGENTS.md');
    const path = join(out, prefix + '-AGENTS.md'); await download.saveAs(path); assert.equal(await readFile(path, 'utf8'), imported); evidence.downloads.push(prefix);
    await respond(page, 'save-assistant', [{ ok: false, action: 'save-assistant', snapshot: active, message: 'PRIVATE_ASSISTANT_SAVE', hold: true }]);
    await editor.locator('[data-ui-action="save-assistant"]').click();
    await expect(editor.locator('[data-ui-action="save-assistant"]')).toBeDisabled();
    // Disabled controls may relinquish focus to body. The editor must remain the
    // Escape owner rather than letting the outer Settings page close.
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await expect(page.locator('body')).toBeFocused();
    await page.keyboard.press('Escape'); await expect(editor).toBeVisible();
    await expect(editor.locator('[data-ui-action="save-assistant"]')).toBeDisabled();
    await page.evaluate(() => window.__lunarReleaseAction('save-assistant')); await editor.locator('[data-ui-form-actions] [role="alert"]').waitFor();
    await expect(name).toHaveValue('每日设计助手'); await expect(rules).toHaveValue(imported); await photo(page, prefix + '-save-error');
    const request = await page.evaluate(() => window.__lunarActions.find(x => x.type === 'save-assistant').input);
    assert.equal(request.expectedRevision, null); assert.equal(request.definition.avatarId, 'leonardo'); assert.deepEqual(request.definition.skills, { mode: 'selected', ids: ['skill-0'] }); assert.deepEqual(request.definition.mcpServerIds, ['search']);
    assert.equal(request.definition.modelEndpointId, 'endpoint_react'); assert.equal(request.definition.workingRules, imported);
    const saved = { id: request.id, ...request.definition, revision: 1, archived: false, updatedAt: 2 };
    await respond(page, 'save-assistant', [result({ kind: 'assistant.saved', assistant: saved })]);
    await editor.locator('[data-ui-action="save-assistant"]').click(); await editor.waitFor({ state: 'detached' });
    await expect(page.locator('[data-ui-action="new-assistant"]')).toBeFocused();
    await page.locator(`[data-ui-assistant-open="${saved.id}"]`).click(); await name.fill('本地草稿');
    const current = { ...saved, name: '已存版本', revision: 7 };
    await respond(page, 'save-assistant', [result({ kind: 'assistant.conflict', current })]); await editor.locator('[data-ui-action="save-assistant"]').click();
    const review = editor.getByRole('button', { name: text.loadSaved, exact: true }); await review.waitFor(); await expect(editor.locator('[data-ui-action="save-assistant"]')).toBeDisabled();
    const before = await page.evaluate(() => window.__lunarActions.filter(x => x.type === 'save-assistant').length);
    await name.press('Enter'); assert.equal(await page.evaluate(() => window.__lunarActions.filter(x => x.type === 'save-assistant').length), before);
    await review.click(); const discard = page.locator('[data-ui-settings-confirmation="assistant-discard"]'); await discard.waitFor();
    await discard.getByRole('button', { name: text.keep, exact: true }).click(); await expect(name).toHaveValue('本地草稿');
    await review.click(); await discard.getByRole('button', { name: text.discard, exact: true }).click(); await expect(name).toHaveValue(current.name);
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(x => x.type === 'save-assistant').length), before);
    await photo(page, prefix + '-loaded-conflict'); await editor.locator('header button').click(); await editor.waitFor({ state: 'detached' });
    const row = page.locator(`[data-ui-assistant-open="${saved.id}"]`).locator('..'); await row.locator('[aria-haspopup="menu"]').click();
    await page.getByRole('menuitem', { name: text.duplicate, exact: true }).click(); await expect(name).not.toHaveValue(current.name);
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(x => x.type === 'save-assistant').length), before);
    await editor.locator('header button').click(); await editor.waitFor({ state: 'detached' });
    await navigate(page, 'general'); await respond(page, 'list-assistants', [library([])]); await navigate(page, 'assistants');
    await page.locator('[data-ui-assistant-list]').waitFor({ state: 'detached' }); await photo(page, prefix + '-empty');
    const archived = { ...profiles[0], id: 'asst_restore_fixture', name: 'Archived reviewer', revision: 2, archived: true };
    const many = [...Array.from({ length: 9 }, (_, index) => ({ ...profiles[0], id: `asst_search_${index}`, name: `Design ${index}` })), archived];
    await navigate(page, 'general'); await respond(page, 'list-assistants', [library(many)]); await navigate(page, 'assistants');
    const search = section.getByRole('textbox', { name: zh ? '搜索助手' : 'Search assistants', exact: true });
    await search.fill('no matching name'); await page.locator('[data-ui-assistant-list]').waitFor({ state: 'detached' }); await photo(page, prefix + '-search-empty');
    await search.fill('Archived'); await section.getByRole('button', { name: zh ? '已归档' : 'Archived', exact: true }).click();
    const restoreRow = page.locator('[data-ui-assistant-open="asst_restore_fixture"]').locator('..');
    const restore = async () => { await restoreRow.locator('[aria-haspopup="menu"]').click(); await page.getByRole('menuitem', { name: zh ? '恢复助手' : 'Restore assistant', exact: true }).click(); };
    const currentRestore = { ...archived, name: 'Archived current reviewer', revision: 6 };
    await respond(page, 'save-assistant', [result({ kind: 'assistant.conflict', current: currentRestore })]); await restore();
    const feedback = page.locator('[data-ui-assistant-restore-feedback]'), reviewRestore = page.locator('[data-ui-assistant-restore-review]');
    await feedback.waitFor(); await expect(reviewRestore).toBeFocused(); await photo(page, prefix + '-restore-conflict');
    const restoreWrites = await page.evaluate(() => window.__lunarActions.filter(x => x.type === 'save-assistant').length);
    await reviewRestore.click(); await feedback.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(x => x.type === 'save-assistant').length), restoreWrites);
    await expect(restoreRow.locator('[aria-haspopup="menu"]')).toBeFocused();
    await respond(page, 'save-assistant', [{ ok: false, action: 'save-assistant', snapshot: active, message: 'PRIVATE_ASSISTANT_RESTORE', hold: true }]); await restore();
    await expect(restoreRow.locator('[aria-haspopup="menu"]')).toBeDisabled();
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }); await page.keyboard.press('Escape');
    await expect(section).toBeVisible();
    await page.evaluate(() => window.__lunarReleaseAction('save-assistant')); await feedback.waitFor(); await expect(reviewRestore).toBeFocused(); await photo(page, prefix + '-restore-error');
    await respond(page, 'save-assistant', [result({ kind: 'assistant.saved', assistant: { ...currentRestore, revision: 7, archived: false } })]); await reviewRestore.click();
    await feedback.waitFor({ state: 'detached' }); await expect(restoreRow.locator('[aria-haspopup="menu"]')).toBeFocused();
    const restoreRequests = await page.evaluate(() => window.__lunarActions.filter(x => x.type === 'save-assistant').slice(-3).map(x => x.input));
    assert.deepEqual(restoreRequests.map(x => ({ revision: x.expectedRevision, archived: x.archived })), [{ revision: 2, archived: false }, { revision: 6, archived: false }, { revision: 6, archived: false }]);
    await search.fill(''); await photo(page, prefix + '-restored');
    if (await page.locator('[data-ui-settings-navigation-open]').isVisible()) await page.locator('[data-ui-settings-navigation-open]').click();
    await page.locator('[data-ui-action="close-settings"]').click(); await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('主对话草稿不要丢失');
    evidence.paths.push({ config, readRetry: true, create: true, avatarDraft: true, capabilityPreference: true, importErrorUndoExport: true, pendingAndFailure: true, explicitSave: true, conflictBlocked: true, duplicate: true, empty: true, search: true, restoreConflictFailureRetryFocus: true, mainDraft: true });
    await context.close();
  }
  // Sample the actual production CSS animation and the prototype's WAAPI
  // animation at equal progress, including both directions and narrow layout.
  for (const width of [1440, 390]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: "zh-CN", theme: "light", motion: "full" };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences;
    active.view.theme = "light"; active.view.motion = "full";
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: "no-preference" });
    await context.route("**/*", route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage();
    page.on("pageerror", error => evidence.errors.push(error.message)); page.on("console", message => { if (message.type() === "error") evidence.errors.push(message.text()); });
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').waitFor();
    if (width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, 'assistants');
    await page.locator('[data-ui-action="new-assistant"]').click();
    referenceUrl.search = "quiet=1&motion=full&mode=light"; await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator('.app').getAttribute('data-sidebar') === "closed") await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="assistants"]').click();
    await reference.locator('#settings-page [data-dialog="d-assistant"]').click(); await settled(page); await settled(reference);
    for (const [actualTab, expectedTab] of [['capabilities', 'ability'], ['config', 'identity']]) {
      await page.locator(`#assistant-tab-${actualTab}`).click();
      await page.locator(`#assistant-panel-${actualTab}`).evaluate(node => { window.__assistantMotion = node.getAnimations()[0]; assertAnimation(window.__assistantMotion); function assertAnimation(animation) { if (!animation) throw new Error('Missing production tab animation'); animation.pause(); } });
      await reference.locator(`#assistant-tabs [data-value="${expectedTab}"]`).click();
      await reference.locator(`#d-assistant [data-tab="${expectedTab}"]`).evaluate(node => { window.__assistantMotion = node.getAnimations()[0]; if (!window.__assistantMotion) throw new Error('Missing prototype tab animation'); window.__assistantMotion.pause(); });
      for (const fraction of [0, .25, .5, .75, 1]) {
        const sample = target => target.evaluate(fraction => {
          const animation = window.__assistantMotion, timing = animation.effect.getTiming(); animation.currentTime = fraction * Number(timing.duration);
          const style = getComputedStyle(animation.effect.target);
          return { duration: timing.duration, easing: timing.easing === 'linear' ? animation.effect.getKeyframes()[0].easing : timing.easing, opacity: style.opacity, transform: style.transform === 'none' ? 'matrix(1, 0, 0, 1, 0, 0)' : style.transform };
        }, fraction);
        const actual = await sample(page), expected = await sample(reference);
        assert.deepEqual(actual, expected, `${width}: ${actualTab} at ${fraction}`); evidence.comparisons.push({ width, name: 'tab motion', tab: actualTab, fraction, actual, expected });
      }
      await page.evaluate(() => window.__assistantMotion.finish()); await reference.evaluate(() => window.__assistantMotion.finish());
    }
    active.view.motion = 'reduce'; preferences.motion = 'reduce';
    await page.evaluate(value => window.__lunarPublishSnapshot(value), active);
    await page.locator('[data-ui-assistant-shell][data-motion="reduce"]').waitFor();
    await page.locator('#assistant-tab-capabilities').click();
    assert.equal(await page.locator('#assistant-panel-capabilities').evaluate(node => node.getAnimations().length), 0);
    preferences.motion = 'full'; active.view.motion = 'full'; await page.evaluate(value => window.__lunarPublishSnapshot(value), active);
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
    await page.locator('#assistant-tab-config').click();
    assert.equal(await page.locator('#assistant-panel-config').evaluate(node => node.getAnimations().length), 0);
    await expect(page.locator('input[name="assistantName"]')).toBeVisible(); await photo(page, `${width}-reduced-forced-colors`);
    evidence.paths.push({ width, path: 'both tab directions at 0/25/50/75/100%; app and system reduced motion; forced colors' });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
  await writeFile(join(out, 'assistant-settings.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, downloads: evidence.downloads.length, errors: evidence.errors, externalRequests: evidence.externalRequests.length }));
} finally { await browser.close(); await new Promise(done => server.close(done)); }
