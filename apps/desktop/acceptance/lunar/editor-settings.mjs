import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

// Renderer-only controlled Client results; never a real connection or user store.
const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, "Usage: editor-settings.mjs <lunar-fixtures> <output>");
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
async function providerResponse(page, method, responses) { await page.evaluate(({ method, responses }) => window.__lunarRespondProviders(method, responses), { method, responses }); }
async function actionResponse(page, responses) { await page.evaluate(responses => window.__lunarRespondActions("save-assistant", responses), responses); }
const styles = (node, keys) => Object.fromEntries(keys.map(key => [key, getComputedStyle(node).getPropertyValue(key)]));
async function compareConfirmation(page, reference, qa, config) {
  const actual = page.locator(`[data-ui-settings-confirmation="${qa}"]`), expected = reference.locator('#d-delete');
  await reference.evaluate(({ title, description, cancel, confirm, touch }) => {
    const dialog = document.querySelector('#d-delete');
    dialog.querySelector('h2').textContent = title; dialog.querySelector('p').textContent = description;
    const buttons = dialog.querySelectorAll('button'); buttons[0].textContent = cancel; buttons[1].textContent = confirm;
    if (touch) for (const button of buttons) button.style.height = "44px";
    if (!dialog.open) dialog.showModal();
  }, { title: await actual.locator('h2').innerText(), description: await actual.locator('p').first().innerText(),
    cancel: await actual.locator('footer button').first().innerText(), confirm: await actual.locator('footer button').last().innerText(), touch: !!config.touch });
  const checks = [[actual, expected, ["width", "border-radius", "background-color", "border-width"], "frame"],
    [actual.locator('header'), expected.locator('.dialog-head'), ["padding"], "heading"],
    [actual.locator('h2'), expected.locator('h2'), ["font-size", "line-height", "font-weight"], "title"],
    [actual.locator('footer'), expected.locator('.dialog-foot'), ["padding", "gap", "align-items"], "actions"]];
  for (const [value, target, keys, name] of checks) {
    const a = await value.evaluate(styles, keys), e = await target.evaluate(styles, keys);
    assert.deepEqual(a, e, `${qa} ${name}`); evidence.comparisons.push({ config, qa, name, actual: a, expected: e });
  }
}
try {
  for (const config of [{ width: 1440, mode: "light", locale: "zh-CN" }, { width: 768, mode: "dark", locale: "en" }, { width: 390, mode: "light", locale: "zh-CN" }, { width: 390, height: 480, touch: true, mode: "dark", locale: "en" }]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: "reduce" };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode;
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: "reduce" });
    const page = await context.newPage(), reference = await context.newPage();
    page.on("pageerror", error => evidence.errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") evidence.errors.push(message.text()); });
    await page.route("**/*", route => { if (route.request().url().startsWith(origin + "/")) return route.continue(); evidence.externalRequests.push(route.request().url()); return route.abort(); });
    const prefix = `${config.width}x${config.height ?? 960}-${config.mode}-${config.locale}`, zh = config.locale === "zh-CN";
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill("保留主对话草稿");
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click();
    referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    await navigate(page, "models");
    await page.locator('[data-ui-provider-select="fixture-provider"]').click();
    const remove = page.locator('[data-ui-provider-remove="fixture-provider"]');
    await remove.click();
    const removal = page.locator('[data-ui-settings-confirmation="provider-remove"]'), confirm = removal.locator('[data-ui-settings-confirm-action]');
    await expect(removal.locator('[data-ui-settings-cancel-action]')).toBeFocused();
    await compareConfirmation(page, reference, "provider-remove", config); await photo(page, prefix + "-provider-remove");
    await photo(reference, prefix + "-confirmation-reference");
    await page.keyboard.press("Escape"); await removal.waitFor({ state: "detached" }); await expect(remove).toBeFocused();
    assert.deepEqual(await page.evaluate(() => window.__lunarProviderCalls), []);
    await page.locator('[data-ui-provider-edit="fixture-provider"]').click();
    await page.evaluate(() => { window.__editorFocus = []; document.addEventListener('focusin', event => window.__editorFocus.push(event.target.outerHTML.slice(0, 400))); });
    const credential = page.locator('[data-ui-provider-form] input[name="credential"]'); await credential.fill("fixture-preserved-secret");
    const cancelEdit = page.locator('[data-ui-action="cancel-provider-edit"]');
    await cancelEdit.click();
    const discard = page.locator('[data-ui-settings-confirmation="provider-discard"]');
    await expect(discard.locator('[data-ui-settings-cancel-action]')).toBeFocused();
    assert.equal(await discard.evaluate(node => !!node.closest('[data-ui-editor-dialog]')), true);
    await compareConfirmation(page, reference, "provider-discard", config); await photo(page, prefix + "-provider-discard");
    await page.keyboard.press("Shift+Tab"); await expect(discard.locator('[data-ui-settings-confirm-action]')).toBeFocused();
    await page.keyboard.press("Tab"); await expect(discard.locator('[data-ui-settings-cancel-action]')).toBeFocused();
    await page.keyboard.press("Enter"); await discard.waitFor({ state: "detached" }); await expect(cancelEdit).toBeFocused();
    await cancelEdit.click(); await discard.waitFor();
    await page.keyboard.press("Escape"); await discard.waitFor({ state: "detached" });
    try { await expect(cancelEdit).toBeFocused(); } catch (error) {
      await photo(page, prefix + "-focus-failure");
      console.log(prefix, await page.evaluate(() => ({ active: document.activeElement.outerHTML.slice(0, 400), trace: window.__editorFocus })));
      throw error;
    }
    await expect(credential).toHaveValue("fixture-preserved-secret");
    // A real browser submit, not a scripted form event.
    await providerResponse(page, "save", [{ ok: false, message: "PRIVATE_PROVIDER_FAILURE" }]);
    await page.locator('[data-ui-provider-form] button[type="submit"]').click();
    const saveError = page.locator('[data-ui-provider-form] [data-ui-form-actions] [role="alert"]'); await saveError.waitFor();
    const errorBounds = await saveError.boundingBox(); assert.ok(errorBounds.y >= 0 && errorBounds.y + errorBounds.height <= (config.height ?? 960), "provider save error remains visible");
    await expect(credential).toHaveValue("fixture-preserved-secret"); await photo(page, prefix + "-provider-save-error");
    await cancelEdit.click(); await discard.locator('[data-ui-settings-confirm-action]').click();
    await page.locator('[data-ui-editor-dialog]').waitFor({ state: "detached" });
    await expect(page.locator('[data-ui-provider-select="fixture-provider"]')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('[data-ui-provider-edit="fixture-provider"]')).toBeFocused();
    await remove.click();
    await providerResponse(page, "remove", [{ ok: false, message: "PRIVATE_REMOVE_FAILURE", hold: true }]);
    await confirm.click(); await page.keyboard.press("Escape"); await expect(removal).toBeFocused(); await expect(confirm).toBeDisabled();
    await photo(page, prefix + "-provider-pending");
    await page.evaluate(() => window.__lunarReleaseProvider("remove")); await removal.locator('[role="alert"]').waitFor(); await expect(confirm).toBeFocused();
    await photo(page, prefix + "-provider-remove-error");
    await providerResponse(page, "remove", [{ ok: true, result: { kind: "web.provider-mutated", providers: { kind: "assistant-host.configured-provider-list", providers: [] }, snapshot: active } }]);
    await confirm.click(); await removal.waitFor({ state: "detached" });
    await expect(page.locator('[data-ui-action="add-provider"]')).toBeFocused();
    const providerCalls = await page.evaluate(() => window.__lunarProviderCalls);
    assert.equal(providerCalls.length, 3); assert.equal(providerCalls[0].method, "save");
    assert.deepEqual(providerCalls.slice(1), [0, 1].map(() => ({ method: "remove", request: { connectionId: "fixture-provider" } })));
    evidence.paths.push({ config, path: "provider: modal cancel/return; nested draft Escape; retained secret; safe visible save failure; pending lock; explicit exact-connection retry; removal focus" });
    await navigate(page, "assistants");
    const profile = JSON.parse(await readFile(join(fixtures, "assistants.json"), "utf8"))[0];
    const row = page.locator(`[data-ui-assistant-open="${profile.id}"]`), menu = row.locator('..').locator('[aria-haspopup="menu"]');
    const archiveLabel = zh ? "归档助手" : "Archive assistant";
    const openArchive = async () => { await menu.click(); await page.getByRole("menuitem", { name: archiveLabel, exact: true }).click(); };
    await openArchive();
    const archive = page.locator('[data-ui-settings-confirmation="assistant-archive"]'), archiveConfirm = archive.locator('[data-ui-settings-confirm-action]');
    await compareConfirmation(page, reference, "assistant-archive", config); await photo(page, prefix + "-assistant-archive");
    await page.keyboard.press("Escape"); await archive.waitFor({ state: "detached" }); await expect(menu).toBeFocused();
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(action => action.type === "save-assistant").length), 0);
    await openArchive();
    await actionResponse(page, [{ ok: false, action: "save-assistant", snapshot: active, message: "PRIVATE_ARCHIVE_FAILURE", hold: true }]);
    await archiveConfirm.click(); await page.keyboard.press("Escape"); await expect(archive).toBeFocused(); await expect(archiveConfirm).toBeDisabled();
    await page.evaluate(() => window.__lunarReleaseAction("save-assistant")); await archive.locator('[role="alert"]').waitFor(); await expect(archiveConfirm).toBeFocused();
    await photo(page, prefix + "-assistant-archive-error");
    const current = { ...profile, name: "最新助手", revision: 4 };
    await actionResponse(page, [{ ok: true, action: "save-assistant", snapshot: active, output: { kind: "web.assistant-library", result: { kind: "assistant.conflict", current } } }]);
    await archiveConfirm.click(); await archive.locator('[data-ui-assistant-archive-reload]').waitFor(); await expect(archiveConfirm).toBeDisabled();
    await photo(page, prefix + "-assistant-archive-conflict");
    await archive.locator('[data-ui-assistant-archive-reload]').click(); await archive.waitFor({ state: "detached" });
    const name = page.locator('input[name="assistantName"]'); await expect(name).toHaveValue(current.name);
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(action => action.type === "save-assistant").length), 2);
    // Loading the saved revision is read-only; a fresh confirmation owns the next write.
    await page.locator(`[data-ui-editor-dialog] button[aria-label="${archiveLabel}"]`).click();
    await actionResponse(page, [{ ok: true, action: "save-assistant", snapshot: active, output: { kind: "web.assistant-library", result: { kind: "assistant.saved", assistant: { ...current, archived: true, revision: 5 } } } }]);
    await archiveConfirm.click(); await archive.waitFor({ state: "detached" }); await page.locator('[data-ui-editor-dialog]').waitFor({ state: "detached" });
    await expect(page.locator('[data-ui-action="new-assistant"]')).toBeFocused();
    const writes = await page.evaluate(() => window.__lunarActions.filter(action => action.type === "save-assistant"));
    assert.deepEqual(writes.map(write => [write.input.id, write.input.expectedRevision, write.input.archived]), [[profile.id, 1, true], [profile.id, 1, true], [profile.id, 4, true]]);
    // Draft confirmation remains inside the editor's actual portal/focus owner.
    await page.locator('[data-ui-assistant-open]').first().click(); await name.fill("保留助手草稿");
    const editorClose = page.locator('[data-ui-editor-dialog] > header button'); await editorClose.click();
    const assistantDiscard = page.locator('[data-ui-settings-confirmation="assistant-discard"]');
    await compareConfirmation(page, reference, "assistant-discard", config); await photo(page, prefix + "-assistant-discard");
    await page.keyboard.press("Escape"); await assistantDiscard.waitFor({ state: "detached" });
    await expect(editorClose).toBeFocused(); await expect(name).toHaveValue("保留助手草稿");
    await actionResponse(page, [{ ok: false, action: "save-assistant", snapshot: active, message: "PRIVATE_SAVE_FAILURE" }]);
    await page.locator('[data-ui-action="save-assistant"]').click();
    const assistantError = page.locator('[data-ui-editor-dialog] [data-ui-form-actions] [role="alert"]'); await assistantError.waitFor();
    const aBounds = await assistantError.boundingBox(); assert.ok(aBounds.y >= 0 && aBounds.y + aBounds.height <= (config.height ?? 960), "assistant save error remains visible");
    await photo(page, prefix + "-assistant-save-error");
    await editorClose.click(); await assistantDiscard.locator('[data-ui-settings-confirm-action]').click();
    await page.locator('[data-ui-editor-dialog]').waitFor({ state: "detached" });
    const navToggle = page.locator('[data-ui-settings-navigation-open]'); if (await navToggle.isVisible()) await navToggle.click();
    await page.locator('[data-ui-action="close-settings"]').click();
    await expect(page.locator('[data-ui-composer] textarea')).toHaveValue("保留主对话草稿");
    assert.ok(!(await page.locator('body').innerText()).includes("PRIVATE_"));
    evidence.paths.push({ config, path: "assistant: list archive; modal cancel/return; busy lock; safe error; conflict retained; load without mutation; fresh revision confirmation; nested discard; visible save error; main draft retained" });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally {
  await writeFile(join(out, "editor-settings.json"), JSON.stringify(evidence, null, 2) + "\n");
  await browser.close(); await new Promise(done => server.close(done));
}
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests.length }));
