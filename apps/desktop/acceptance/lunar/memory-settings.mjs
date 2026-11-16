import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

// Renderer-only controlled Client results; never a real connection or user store.
const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, "Usage: memory-settings.mjs <lunar-fixtures> <output>");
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
async function settled(page) { await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); }); }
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
const scope = { kind: "assistant", id: "asst_lunar_0" };
const record = { scope, id: "mem_fact", revision: 1, state: "saved", text: "请使用简体中文回答，代码注释保留英文。", updatedAt: 1,
  source: { messageId: "message_0", revision: 1, excerpt: "以后回答请使用简体中文，代码注释保留英文。", truncated: false } };
const second = { ...record, id: "mem_second", text: "我通常使用 macOS 和 TypeScript。", source: undefined };
const candidate = { ...record, id: "mem_suggestion", text: "项目文档同时保留中文和英文版本。", state: "candidate", replaces: { id: record.id, revision: 1 } };
const result = value => ({ ok: true, action: "read-memories", snapshot: active, output: { kind: "web.memory", result: value } });
const pageResult = (records, memoryScope = scope, extra = {}) => result({ kind: "assistant.memory-page", scope: memoryScope, records, history: [], settings: { revision: 1, recall: true, suggestions: false }, ...extra });
async function openMore(page, id, title) { await page.locator(`[data-ui-memory-more="${id}"]`).click(); await page.getByRole("menuitem", { name: title, exact: true }).click(); }
async function dialogGeometry(page, name) {
  const dialog = page.locator('[data-ui-editor-dialog]').last();
  const value = await dialog.evaluate(node => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, right: r.right, width: innerWidth, height: innerHeight }; });
  assert.ok(value.top >= 0 && value.bottom <= value.height && value.right <= value.width, `${name}: visible editor`);
}
try {
  for (const config of [{ width: 1440, mode: "light", locale: "zh-CN" }, ...[1181, 1180, 861, 860, 561, 560].map((width, index) => ({ width, mode: index % 2 ? "dark" : "light", locale: index % 2 ? "en" : "zh-CN" })), { width: 768, mode: "dark", locale: "en" }, { width: 390, mode: "light", locale: "zh-CN" }, { width: 390, height: 480, touch: true, mode: "dark", locale: "en" }]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: "reduce" };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode;
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: config.touch ?? false, reducedMotion: "reduce" });
    await context.route("**/*", route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage();
    page.on("pageerror", error => evidence.errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") evidence.errors.push(message.text()); });
    const prefix = `${config.width}${config.height ? `x${config.height}` : ""}-${config.mode}-${config.locale}`, zh = config.locale === "zh-CN";
    const text = { edit: zh ? "编辑" : "Edit", save: zh ? "保存" : "Save", cancel: zh ? "取消" : "Cancel", close: zh ? "关闭记忆" : "Close memory", history: zh ? "修改记录" : "Revision history", source: zh ? "来源" : "Source", review: zh ? "已核对当前内容" : "I have reviewed the current content", pending: zh ? "待确认" : "Pending", confirm: zh ? "确认保存" : "Confirm", replace: zh ? "替换并保存" : "Replace and save", keep: zh ? "继续编辑" : "Keep editing", discard: zh ? "放弃更改" : "Discard changes" };
    let rows = [record, second, candidate];
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill("主聊天草稿不要丢失");
    await respond(page, "read-memories", [pageResult(rows)]);
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, "memory");
    await page.locator(`[data-ui-memory-record="${record.id}"]`).waitFor();
    referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator(".app").getAttribute("data-sidebar") === "closed") await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="memory"]').click();
    await reference.locator('#memory-list').evaluate((node, values) => { [...node.children].forEach((row, index) => { if (index >= values.length) row.remove(); else row.querySelector('.grow').textContent = values[index]; }); }, [record.text, second.text]);
    const actualRow = page.locator('[data-ui-memory-record]').first(), refRow = reference.locator('#memory-list .set-row').first();
    for (const [name, actual, expected] of [
      ["tray", await page.locator('[data-ui-memory-records]').evaluate(inspect), await reference.locator('#memory-list').evaluate(inspect)],
      ["row", await actualRow.evaluate(inspect), await refRow.evaluate(inspect)],
      ["switch-row", await page.locator('[data-ui-memory-preferences] > label').first().evaluate(inspect), await reference.locator('#settings-page .set-row').first().evaluate(inspect)],
      ["forget-button", await page.locator('[data-ui-memory-forget]').first().evaluate(inspect), await refRow.locator('button').evaluate(inspect)],
    ]) {
      assert.deepEqual(actual, expected, `${prefix}: ${name}`); evidence.comparisons.push({ config, name, actual, expected });
    }
    const switchBox = await page.locator('[data-ui-memory-preferences] input[role="switch"]').first().boundingBox();
    assert.equal(switchBox.width, config.touch ? 44 : 38); assert.equal(switchBox.height, config.touch ? 44 : 22);
    evidence.comparisons.push({ config, name: "switch geometry", actual: switchBox.width, expected: config.touch ? 44 : 38 });
    await photo(page, `${prefix}-saved`); await photo(reference, `${prefix}-reference`);
    const recall = page.locator('[data-ui-memory-preferences] input[role="switch"]').first();
    await respond(page, "configure-memory", [result({ kind: "assistant.memory-settings.saved", settings: { revision: 2, recall: false, suggestions: false } })]);
    await recall.click(); await expect(recall).not.toBeChecked();
    const suggestions = page.locator('[data-ui-memory-preferences] input[role="switch"]').last();
    await respond(page, "configure-memory", [{ ...result(undefined), ok: false, output: undefined, message: "private-settings-error", hold: true }]);
    await suggestions.focus(); await suggestions.press("Space"); await page.evaluate(() => window.__lunarReleaseAction("configure-memory"));
    await page.locator('[data-ui-memory-error]').waitFor(); await expect(suggestions).not.toBeChecked(); await expect(suggestions).toBeFocused();
    await respond(page, "configure-memory", [result({ kind: "assistant.memory-settings.saved", settings: { revision: 3, recall: false, suggestions: true } })]);
    await suggestions.press("Space"); await expect(suggestions).toBeChecked();
    assert.deepEqual(await page.evaluate(() => window.__lunarActions.filter(action => action.type === "configure-memory").map(action => action.input)), [
      { assistantId: scope.id, expectedRevision: 1, recall: false, suggestions: false },
      { assistantId: scope.id, expectedRevision: 2, recall: false, suggestions: true },
      { assistantId: scope.id, expectedRevision: 2, recall: false, suggestions: true },
    ]);
    const add = page.locator('[data-ui-memory-add] textarea'), addButton = page.locator('[data-ui-memory-add] button');
    assert.equal(await addButton.isDisabled(), true); await add.fill("会议纪要包含结论与行动项。\n每项行动写明负责人。");
    await respond(page, "save-memory", [{ ...result(undefined), ok: false, output: undefined, message: "private-upstream-credential", hold: true }]);
    await addButton.click(); assert.equal(await addButton.isDisabled(), true);
    await page.evaluate(() => window.__lunarReleaseAction("save-memory")); await page.locator('[data-ui-memory-error]').waitFor();
    assert.ok(!(await page.locator('body').textContent()).includes("private-upstream-credential"));
    const addAction = await page.evaluate(() => window.__lunarActions.filter(action => action.type === "save-memory").at(-1));
    assert.equal(await add.inputValue(), addAction.input.text); await photo(page, `${prefix}-add-error`);
    const added = { ...record, id: addAction.input.id, text: addAction.input.text, source: undefined };
    await respond(page, "save-memory", [result({ kind: "assistant.memory.saved", record: added })]); await addButton.click(); await expect(add).toHaveValue("");
    const addedActions = await page.evaluate(() => window.__lunarActions.filter(action => action.type === "save-memory")); assert.deepEqual(addedActions, [addAction, addAction]);
    rows = [added, ...rows];
    await openMore(page, record.id, text.edit);
    let editor = page.locator('[data-ui-memory-editor]'), dialog = page.locator('[data-ui-editor-dialog]');
    await editor.locator('textarea').fill("我的编辑草稿保留到用户确认保存。");
    const sameTextarea = await editor.locator('textarea').evaluate(node => { node.dataset.identity = "same-textarea"; return node.dataset.identity; });
    await dialogGeometry(page, prefix); await photo(page, `${prefix}-editor`);
    await page.keyboard.press("Escape"); await page.locator('[role="alertdialog"]').waitFor();
    await photo(page, `${prefix}-discard`); await page.locator('[role="alertdialog"]').getByRole('button', { name: text.keep, exact: true }).click();
    await expect(editor.locator('textarea')).toBeFocused(); assert.equal(await editor.locator('textarea').getAttribute('data-identity'), sameTextarea);
    const current = { ...record, revision: 2, text: "另外一个位置保存的新内容。" };
    await respond(page, "save-memory", [result({ kind: "assistant.memory.conflict", current })]); await editor.getByRole('button', { name: text.save, exact: true }).click();
    await expect(editor.getByRole('button', { name: text.save, exact: true })).toBeDisabled(); await expect(editor.locator('textarea')).toHaveValue("我的编辑草稿保留到用户确认保存。");
    await photo(page, `${prefix}-edit-conflict`); await editor.getByRole('button', { name: text.review, exact: true }).click();
    const saved = { ...current, revision: 3, text: "我的编辑草稿保留到用户确认保存。" };
    await respond(page, "save-memory", [result({ kind: "assistant.memory.saved", record: saved })]); await editor.getByRole('button', { name: text.save, exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await expect(page.locator(`[data-ui-memory-more="${record.id}"]`)).toBeFocused();
    rows = rows.map(row => row.id === record.id ? saved : row);
    const forget = page.locator(`[data-ui-memory-forget="${second.id}"]`);
    await forget.click(); const confirmation = page.locator('[data-ui-settings-confirmation="memory-forget"]'), confirmForget = page.locator('[data-ui-settings-confirm-action="memory-forget"]');
    await expect(page.locator('[data-ui-settings-cancel-action="memory-forget"]')).toBeFocused();
    assert.ok((await confirmation.innerText()).includes(second.text)); await photo(page, `${prefix}-forget-confirm`);
    await page.keyboard.press("Escape"); await confirmation.waitFor({ state: "detached" }); await expect(forget).toBeFocused();
    await forget.click(); await respond(page, "save-memory", [{ ...result(undefined), ok: false, output: undefined, message: "private-forget-error", hold: true }]);
    await confirmForget.click(); await page.keyboard.press("Escape"); assert.equal(await confirmation.isVisible(), true);
    await page.evaluate(() => window.__lunarReleaseAction("save-memory")); await confirmation.locator('[role="alert"]').waitFor(); await expect(confirmForget).toBeFocused();
    await photo(page, `${prefix}-forget-error`);
    await respond(page, "save-memory", [result({ kind: "assistant.memory.saved", record: { ...second, revision: 2, state: "forgotten", text: "" } })]); await confirmForget.click();
    await confirmation.waitFor({ state: "detached" }); await page.locator(`[data-ui-memory-record="${second.id}"]`).waitFor({ state: "detached" });
    await expect(page.locator(`[data-ui-memory-forget="${added.id}"]`)).toBeFocused(); rows = rows.filter(row => row.id !== second.id);
    await respond(page, "read-memories", [{ ...pageResult(rows, scope, { history: [{ ...record, text: "Delayed result must stay hidden" }] }), hold: true }]);
    await openMore(page, record.id, text.history); await dialog.locator('[role="status"]').waitFor(); await photo(page, `${prefix}-history-loading`);
    await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" }); await page.evaluate(() => window.__lunarReleaseAction("read-memories")); await settled(page);
    assert.equal(await page.locator('[data-ui-settings-panel]').getAttribute('data-ui-settings-section'), 'memory');
        assert.ok(!(await page.locator('body').innerText()).includes("Delayed result must stay hidden"));
    await respond(page, "read-memories", [{ ...result(undefined), ok: false, output: undefined, message: "private-history-error" }]); await openMore(page, record.id, text.history);
    await dialog.locator('[role="alert"]').waitFor(); await photo(page, `${prefix}-history-error`);
    await respond(page, "read-memories", [pageResult(rows, scope, { history: [saved, current, record] })]); await dialog.getByRole('button', { name: zh ? "重试" : "Retry", exact: true }).click();
    await expect(dialog).toContainText(record.text); await photo(page, `${prefix}-history`); await dialog.getByRole('button', { name: text.close, exact: true }).click();
    await expect(page.locator(`[data-ui-memory-more="${record.id}"]`)).toBeFocused();
    await openMore(page, record.id, text.source); await expect(dialog.locator('blockquote')).toHaveText(record.source.excerpt); await photo(page, `${prefix}-source`); await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
    await page.getByRole('button', { name: text.pending, exact: true }).click(); await page.locator(`[data-ui-memory-review="${candidate.id}"]`).click();
    await expect(editor.getByRole('button', { name: text.replace, exact: true })).toBeDisabled();
    await editor.locator('textarea').fill("人工核对后的新记忆。");
    const footer = await editor.locator('footer').boundingBox(), popup = await dialog.boundingBox();
    assert.ok(footer.y >= popup.y && footer.y + footer.height <= popup.y + popup.height, `${prefix}: editor actions visible without scrolling`);
    await photo(page, `${prefix}-replacement`); await editor.getByRole('button', { name: text.review, exact: true }).click();
    const replacement = { ...saved, revision: 4, text: "人工核对后的新记忆。" }; rows = rows.filter(row => row.id !== candidate.id).map(row => row.id === record.id ? replacement : row);
    await respond(page, "decide-memory", [result({ kind: "assistant.memory.saved", record: replacement })]); await respond(page, "read-memories", [pageResult(rows)]);
    await editor.getByRole('button', { name: text.replace, exact: true }).click(); await dialog.waitFor({ state: "detached" }); await expect(page.getByRole('button', { name: text.pending, exact: true })).toBeFocused(); await photo(page, `${prefix}-pending-empty`);
    const decision = await page.evaluate(() => window.__lunarActions.filter(action => action.type === "decide-memory").at(-1));
    assert.deepEqual(decision.input, { scope, id: candidate.id, expectedRevision: 1, decision: "replace", text: replacement.text, replacement: { id: record.id, revision: 3 } });
    await page.getByRole('button', { name: zh ? "已保存" : "Saved", exact: true }).click();
    await add.fill("切换范围之前需要确认这份草稿。");
    const scopePicker = page.getByRole('combobox', { name: zh ? "记忆范围" : "Memory scope", exact: true });
    await scopePicker.click();
    const nextScope = { kind: "assistant", id: "asst_lunar_1" };
    await page.locator('[role="option"]').filter({ hasText: '写作助手' }).click();
    await page.locator('[data-ui-settings-confirmation="memory-discard"]').waitFor(); await photo(page, `${prefix}-scope-discard`);
    await page.locator('[role="alertdialog"]').getByRole('button', { name: text.keep, exact: true }).click();
    await expect(add).toHaveValue("切换范围之前需要确认这份草稿。");
    assert.ok((await scopePicker.innerText()).includes('通用助手'));
    await scopePicker.click(); await page.locator('[role="option"]').filter({ hasText: '写作助手' }).click();
    await respond(page, "read-memories", [pageResult([], nextScope)]);
    await page.locator('[role="alertdialog"]').getByRole('button', { name: text.discard, exact: true }).click();
    await expect(scopePicker).toContainText('写作助手'); await expect(add).toHaveValue("");
    await photo(page, `${prefix}-scope-empty`);
    const navToggle = page.locator('[data-ui-settings-navigation-open]'); if (await navToggle.isVisible()) await navToggle.click(); await page.locator('[data-ui-action="close-settings"]').click();
    await expect(page.locator('[data-ui-composer] textarea')).toHaveValue("主聊天草稿不要丢失");
    assert.ok(!(await page.locator('body').textContent()).includes('private-'), 'memory failures do not become conversation errors');
    evidence.paths.push({ config, path: "saved tray / multiline add failure and exact retry / dirty modal / edit conflict and explicit review / forget cancel pending failure retry and focus / delayed history cancellation and retry / source / replacement comparison / preserved main draft" });
    await context.close();
  }
  // Same-node insertion and confirmed removal: sample the actual animations
  // against WX.flip/collapseOut from the approved HTML, with matching row content.
  active = structuredClone(base);
  active.view.theme = "light"; active.view.motion = "full";
  active.status.value.state.preferences = { ...active.status.value.state.preferences, theme: "light", language: "zh-CN", motion: "full" };
  active.settings.value.renderer.preferences = active.status.value.state.preferences;
  const motionContext = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "no-preference" });
  await motionContext.route("**/*", route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
  const page = await motionContext.newPage(), reference = await motionContext.newPage();
  page.on("pageerror", error => evidence.errors.push(error.message));
  await page.goto(origin); await page.locator('[data-ui-composer] textarea').waitFor(); await respond(page, "read-memories", [pageResult([record, second])]);
  await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, "memory"); await page.locator('[data-ui-memory-record]').first().waitFor();
  referenceUrl.search = "quiet=1&motion=full&mode=light"; await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
  await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="memory"]').click();
  await reference.locator('#memory-list').evaluate((node, values) => { [...node.children].forEach((row, index) => { if (index >= values.length) row.remove(); else row.querySelector('.grow').textContent = values[index]; }); }, [record.text, second.text]);
  await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))));
  await reference.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))));
  const add = page.locator('[data-ui-memory-add] textarea'); await add.fill("每周五整理周报。");
  await respond(page, "save-memory", [{ ...result(undefined), ok: false, output: undefined }]); await page.locator('[data-ui-memory-add] button').click();
  const request = await page.evaluate(() => window.__lunarActions.filter(action => action.type === "save-memory").at(-1));
  const fresh = { ...record, id: request.input.id, text: request.input.text, source: undefined };
  await respond(page, "save-memory", [result({ kind: "assistant.memory.saved", record: fresh })]); await page.locator('[data-ui-memory-add] button').click();
  await page.locator(`[data-ui-memory-record="${fresh.id}"]`).evaluate(node => { window.__memoryMotion = node.getAnimations()[0]; window.__memoryMotion.pause(); });
  await reference.locator('#memory-list').evaluate((node, text) => { const row = node.firstElementChild.cloneNode(true); row.querySelector('.grow').textContent = text; window.WX.flip(node, () => node.prepend(row)); window.__memoryMotion = row.getAnimations()[0]; window.__memoryMotion.pause(); }, fresh.text);
  const sample = async (target, fraction) => target.evaluate(fraction => {
    const animation = window.__memoryMotion, timing = animation.effect.getTiming(); animation.currentTime = fraction * Number(timing.duration);
    const node = animation.effect.target, style = getComputedStyle(node);
    return { duration: timing.duration, easing: timing.easing === "linear" ? animation.effect.getKeyframes()[0].easing : timing.easing, height: Number.parseFloat(style.height), opacity: Number(style.opacity), transform: style.transform === "none" ? "matrix(1, 0, 0, 1, 0, 0)" : style.transform, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom };
  }, fraction);
  for (const fraction of [0, .25, .5, .75, 1]) {
    const actual = await sample(page, fraction), expected = await sample(reference, fraction);
    assert.deepEqual(actual, expected, `insert at ${fraction}`); evidence.comparisons.push({ name: "insert motion", fraction, actual, expected });
  }
  await page.evaluate(() => window.__memoryMotion.finish()); await reference.evaluate(() => window.__memoryMotion.finish());
  await page.locator(`[data-ui-memory-forget="${fresh.id}"]`).click();
  await respond(page, "save-memory", [result({ kind: "assistant.memory.saved", record: { ...fresh, revision: 2, state: "forgotten", text: "" } })]);
  await page.locator('[data-ui-settings-confirm-action="memory-forget"]').click();
  await page.locator(`[data-ui-memory-record="${fresh.id}"]`).evaluate(node => { window.__memoryMotion = node.getAnimations()[0]; window.__memoryMotion.pause(); });
  await reference.locator('#memory-list > .set-row').first().evaluate(node => { window.WX.collapseOut(node); window.__memoryMotion = node.getAnimations().find(animation => animation.effect.getTiming().duration === 260); window.__memoryMotion.pause(); });
  assert.equal(await page.locator('[data-ui-memory-exiting]').getAttribute('inert'), "");
  for (const fraction of [0, .25, .5, .75]) {
    const actual = await sample(page, fraction), expected = await sample(reference, fraction);
    assert.deepEqual(actual, expected, `remove at ${fraction}`); evidence.comparisons.push({ name: "remove motion", fraction, actual, expected });
  }
  await page.evaluate(() => window.__memoryMotion.finish()); await reference.evaluate(() => window.__memoryMotion.finish());
  await page.locator(`[data-ui-memory-record="${fresh.id}"]`).waitFor({ state: "detached" });
  assert.equal(await reference.locator('#memory-list > .set-row').count(), 2);
  assert.equal(await page.locator('[data-ui-memory-record]').count(), 2);
  evidence.comparisons.push({ name: "remove motion", fraction: 1, actual: { removed: true, remaining: 2 }, expected: { removed: true, remaining: 2 } });
  await page.locator(`[data-ui-memory-forget="${record.id}"]`).click();
  await respond(page, "save-memory", [result({ kind: "assistant.memory.saved", record: { ...record, revision: 2, state: "forgotten", text: "" } })]);
  await page.locator('[data-ui-settings-confirm-action="memory-forget"]').click();
  await page.locator('[data-ui-memory-exiting]').waitFor();
  active.view.motion = "reduce"; active.status.value.state.preferences.motion = "reduce"; active.settings.value.renderer.preferences.motion = "reduce";
  await page.evaluate(value => window.__lunarPublishSnapshot(value), active);
  await page.locator('[data-ui-assistant-shell][data-motion="reduce"]').waitFor();
  await page.locator('[data-ui-memory-exiting]').waitFor({ state: "detached" });
  assert.equal(await page.locator('[data-ui-memory-records]').evaluate(node => node.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length), 0);
  evidence.paths.push({ path: "same-state insertion/removal at 0/25/50/75/100%; outgoing presentation inert; actual WX animation comparison; switching app motion preference settles exits" });
  await motionContext.close();
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally {
  await writeFile(join(out, "memory-settings.json"), JSON.stringify(evidence, null, 2) + "\n"); await browser.close(); await new Promise(done => server.close(done));
}
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests.length }));
