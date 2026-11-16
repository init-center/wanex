import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { _electron as electron, expect } from "@playwright/test";
import { connectDesktopPage } from "../desktop/connection.mjs";
import { assertAcceptanceIsolation } from "../session.mjs";
import { acceptanceEnvironment } from "../../scripts/acceptance/plan.mjs";
import { assertDesktopAcceptanceShutdown } from "../../scripts/acceptance/evidence.mjs";
import { createDesktopStartPlan } from "../../scripts/start.mjs";
import { stageDesktopCredentialArtifact, workspaceRoot } from "../../scripts/build.mjs";
import { deliveryFixture, fileName, documentText, prompt, answer } from "./fixture.mjs";

// Uses the freshly built production renderer/main, without packaging or a dev server.
// No focus, OS clipboard, native picker, network model or existing profile is used.
await mkdir(join(workspaceRoot, "target/1906-desktop"), { recursive: true });
const output = await mkdtemp(join(workspaceRoot, "target/1906-desktop/run-"));
const userDataDir = join(output, "profile"), screenshots = join(output, "screenshots");
await mkdir(screenshots); await stageDesktopCredentialArtifact();
const credential = `delivery-proof-${randomUUID()}`, provider = await deliveryFixture(credential);
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("WANEX_DESKTOP_") && key !== "ELECTRON_RUN_AS_NODE"));
const plan = createDesktopStartPlan({ env: clean });
const evidence = [], errors = [];
let app, browser, page;
async function launch() {
  app = await electron.launch({ executablePath: plan.desktop.command, args: ["--remote-debugging-port=0", ...plan.desktop.args],
    chromiumSandbox: true, timeout: 10000, env: { ...acceptanceEnvironment(plan.desktop.env, { userDataPath: userDataDir }),
      WANEX_DESKTOP_PROOF_USER_DATA: userDataDir, WANEX_DESKTOP_PROFILE_ID: "file-delivery" } });
  ({ browser, page } = await connectDesktopPage(app, userDataDir)); page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  await expect(page.locator("[data-ui-assistant-shell]")).toBeVisible();
  assert.deepEqual(await app.evaluate(({ BrowserWindow }) => {
    const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return [p.sandbox, p.contextIsolation, p.nodeIntegration];
  }), [true, true, false]);
  const response = await page.request.get(page.url());
  assert.match(response.headers()["content-security-policy"], /style-src 'self'/);
}
async function close() {
  if (!app) return;
  await assertAcceptanceIsolation(app);
  const child = app.process();
  const rows = execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" }).trim().split("\n").map(row => row.trim().split(/\s+/).map(Number));
  const owned = new Set([child.pid]);
  for (let prior = -1; prior !== owned.size;) { prior = owned.size; for (const [pid, parent] of rows) if (owned.has(parent)) owned.add(pid); }
  await browser?.close(); browser = undefined; await app.close(); app = undefined;
  assert.equal(child.exitCode, 0);
  evidence.push(await assertDesktopAcceptanceShutdown(userDataDir, child.pid, { suite: "integration", interactive: false }));
  await expect.poll(() => [...owned].filter(pid => { try { process.kill(pid, 0); return true; } catch { return false; } })).toEqual([]);
}
async function settings(section) {
  await page.locator('[data-ui-action="open-settings"][aria-label]').click();
  await page.locator(`[data-ui-settings-nav="${section}"]`).click();
}
async function language(locale, theme) {
  await settings("general");
  await page.locator('[data-ui-select="language"]').click(); await page.locator(`[data-ui-select-option="${locale}"]`).click();
  await expect(page.locator("[data-ui-product-renderer]")).toHaveAttribute("lang", locale);
  await page.locator('[data-ui-settings-nav="appearance"]').click();
  const choice = page.locator(`[data-ui-preference="theme"][data-ui-preference-value="${theme}"]`);
  if (await choice.isEnabled()) await choice.click();
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute("data-theme", theme);
  await page.locator('[data-ui-action="close-settings"]').click();
}
async function send(text) {
  await page.locator('[data-ui-composer] textarea[name="text"]').fill(text);
  await page.locator('[data-ui-composer] button[type="submit"]').click();
}
async function removeProvider() {
  await settings("models");
  if (await page.locator('[data-ui-action="back-to-providers"]').isVisible()) await page.locator('[data-ui-action="back-to-providers"]').click();
  const card = page.locator('[data-ui-provider][data-ui-conversation-model-id="delivery-fixture-model"]');
  const id = await card.getAttribute("data-ui-provider"); assert.ok(id);
  await page.locator(`[data-ui-provider-select="${id}"]`).click();
  await page.locator(`[data-ui-provider-remove="${id}"]`).click();
  const removed = page.waitForResponse(response => response.request().method() === "DELETE");
  await page.locator(`[data-ui-provider-remove-confirm="${id}"]`).click();
  const response = await removed; assert.ok(response.ok()); assert.equal((await response.json()).result.credentialCleanupPending, false);
  await expect(page.locator("[data-ui-provider]")).toHaveCount(0);
}
try {
  console.log(`Artifacts: ${output}`);
  await launch(); await settings("models");
  const form = page.locator("[data-ui-provider-form]");
  if (!await form.isVisible()) await page.locator('[data-ui-action="add-provider"]').click();
  await form.locator('[data-ui-select="presetId"]').click(); await page.locator('[data-ui-select-option="openai-compatible"]').click();
  await form.locator('[name="baseUrl"]').fill(provider.url); await form.locator('[name="credential"]').fill(credential);
  await form.locator('[data-ui-action="discover-models"]').click(); await form.locator('[data-ui-select="conversationModelId"]').click();
  await page.locator('[data-ui-select-option="delivery-fixture-model"]').click();
  await form.locator("[data-ui-provider-advanced] [data-ui-disclosure-trigger]").click(); await form.locator('[name="conversationToolCalling"]').check();
  await form.locator('button[type="submit"]').click(); await expect(form).toHaveCount(0);
  await page.locator('[data-ui-settings-nav="general"]').click();
  await expect(page.locator('[name="composerPredictions"]')).not.toBeChecked();
  await page.locator('[data-ui-action="close-settings"]').click(); await language("en", "light");

  await send(prompt);
  const card = () => page.locator('[data-ui-delivered-file]');
  const reader = () => page.locator('[data-ui-results-reader]');
  await expect(page.locator('[data-ui-transient-assistant]')).toContainText(answer);
  await expect(card()).toHaveCount(1);
  assert.ok(await card().evaluate(element => {
    const text = element.closest('[data-ui-assistant-response]')?.querySelector('[data-ui-transient-assistant]');
    return !!text && !!(text.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);
  }));
  await page.screenshot({ path: join(screenshots, 'en-light-streaming.png') });
  provider.finishAnswer();
  await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute('data-ui-conversation-state', 'succeeded');
  await expect(card()).toHaveCount(1); await expect(card()).toContainText(fileName);
  assert.equal(provider.requests.length, 4);
  assert.deepEqual(provider.actions, ['workspace_apply_changeset', 'workspace_exec', 'workspace_present_files']);
  const response = page.locator('[data-ui-assistant-response]').filter({ hasText: answer });
  assert.ok(await response.locator('[data-ui-delivered-file]').count());
  assert.ok(await response.evaluate(element => {
    const card = element.querySelector('[data-ui-delivered-file]'), text = [...element.querySelectorAll('p')].find(p => p.textContent === '报告已生成。');
    return !!text && !!(text.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING);
  }));
  await expect(page.locator('[data-ui-workspace-change-group]')).toHaveCount(1);
  await expect(page.locator('[data-ui-workspace-change-group]')).toContainText("3 files");
  await page.screenshot({ path: join(screenshots, 'en-light-delivery.png') });
  await card().focus(); await page.keyboard.press('Enter');
  await expect(reader()).toContainText('这是交付时保存的版本');
  await expect(reader().locator('header')).toContainText(fileName);
  await page.screenshot({ path: join(screenshots, 'en-light-reader.png') });
  await page.keyboard.press('Escape'); await expect(reader()).toHaveCount(0); await expect(card()).toBeFocused();
  await page.locator('[data-ui-workspace-change-group] button').click();
  await expect(reader().locator('[data-ui-workspace-change="observed"]')).toBeVisible();
  await expect(reader().locator('[data-ui-workspace-review-state="ready"]')).toBeVisible();
  await expect(reader()).not.toContainText(".wanex/locks");
  for (const path of ['generate_report.py', 'raw.json', fileName]) await expect(reader()).toContainText(path);
  await expect(reader().locator('[data-ui-workspace-change="observed"]').getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  const history = reader().locator('[data-ui-disclosure]').filter({ has: page.locator('summary', { hasText: 'Edit history' }) });
  await expect(history).toHaveCount(1); assert.equal(await history.evaluate(element => element.open), false);
  await page.screenshot({ path: join(screenshots, 'en-light-changes.png') });
  await page.keyboard.press('Escape');
  const paths = (await readdir(userDataDir, { recursive: true })).filter(path => path.endsWith(fileName));
  assert.equal(paths.length, 1); assert.equal(await readFile(join(userDataDir, paths[0]), 'utf8'), documentText);
  await writeFile(join(userDataDir, paths[0]), '# Later disk version');
  await close(); await launch(); assert.equal(provider.requests.length, 4);
  await card().click(); await expect(reader()).toContainText('这是交付时保存的版本'); await expect(reader()).not.toContainText('Later disk version');
  await page.keyboard.press('Escape');
  await language('zh-CN', 'dark');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 800));
  await page.setViewportSize({ width: 480, height: 800 });
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(480);
  await expect(page.locator('[data-ui-session-drawer]')).toBeHidden();
  await card().scrollIntoViewIfNeeded();
  assert.ok(await card().evaluate(element => { const r = element.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 200; }));
  await page.screenshot({ path: join(screenshots, 'zh-dark-narrow-delivery.png') });
  await card().focus(); await page.keyboard.press('Enter');
  await expect(reader()).toHaveAttribute('role', 'dialog');
  await expect(reader()).toContainText('这是交付时保存的版本');
  assert.ok(await reader().evaluate(element => { const r = element.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
  await page.screenshot({ path: join(screenshots, 'zh-dark-narrow-reader.png') });
  await page.keyboard.press('Escape'); await expect(card()).toBeFocused();
  assert.equal(provider.requests.length, 4); assert.equal(provider.discoveries, 1); assert.deepEqual(provider.failures, []); assert.deepEqual(errors, []);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  await page.setViewportSize({ width: 1280, height: 800 });
  await removeProvider(); await close();
  const receipt = { ok: true, packaged: false, productionRenderer: true, controlledRequests: provider.requests.length, files: 3, launches: evidence.length, isolation: evidence, errors, failures: provider.failures, screenshots };
  await writeFile(join(output, 'receipt.json'), JSON.stringify(receipt, null, 2)); console.log(JSON.stringify(receipt, null, 2));
} catch (error) {
  await page?.screenshot({ path: join(screenshots, 'failure.png') }).catch(() => {});
  await writeFile(join(output, 'failure.json'), JSON.stringify({ error: error.stack, requests: provider.requests.length, failures: provider.failures, errors }, null, 2)); throw error;
} finally { await close(); await provider.close(); }
