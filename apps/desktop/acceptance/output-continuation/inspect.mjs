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
import { outputFixture, planPrompt, autoPrompt, answer, partialAnswer, autoAnswer, malformedPrompt, recoveredAnswer,
  networkPrompt, networkAnswer, exhaustionPrompt, exhaustionAnswer, cancelPrompt } from "./fixture.mjs";

// Uses the freshly built production renderer/main, without packaging or a dev server.
// No focus, OS clipboard, native picker, network model or existing profile is used.
await mkdir(join(workspaceRoot, "target/1904-desktop"), { recursive: true });
const output = await mkdtemp(join(workspaceRoot, "target/1904-desktop/run-"));
const userDataDir = join(output, "profile"), screenshots = join(output, "screenshots");
await mkdir(screenshots); await stageDesktopCredentialArtifact();
const credential = `output-proof-${randomUUID()}`, provider = await outputFixture(credential);
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("WANEX_DESKTOP_") && key !== "ELECTRON_RUN_AS_NODE"));
const plan = createDesktopStartPlan({ env: clean });
const evidence = [], errors = [];
let app, browser, page;
async function launch() {
  app = await electron.launch({ executablePath: plan.desktop.command, args: ["--remote-debugging-port=0", ...plan.desktop.args],
    chromiumSandbox: true, timeout: 10000, env: { ...acceptanceEnvironment(plan.desktop.env, { userDataPath: userDataDir }),
      WANEX_DESKTOP_PROOF_USER_DATA: userDataDir, WANEX_DESKTOP_PROFILE_ID: "output-continuation" } });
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
async function files() {
  const names = await readdir(userDataDir, { recursive: true });
  return names.filter(name => name.endsWith("continuation-note.md"));
}
async function checkFile() {
  const matches = await files(); assert.equal(matches.length, 1);
  assert.equal(await readFile(join(userDataDir, matches[0]), "utf8"), "original\n");
}
async function removeProvider() {
  await settings("models");
  if (await page.locator('[data-ui-action="back-to-providers"]').isVisible()) await page.locator('[data-ui-action="back-to-providers"]').click();
  const card = page.locator('[data-ui-provider][data-ui-conversation-model-id="output-fixture-model"]');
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
  await page.locator('[data-ui-select-option="output-fixture-model"]').click();
  await form.locator("[data-ui-provider-advanced] [data-ui-disclosure-trigger]").click(); await form.locator('[name="conversationToolCalling"]').check();
  await form.locator('button[type="submit"]').click(); await expect(form).toHaveCount(0);
  await page.locator('[data-ui-settings-nav="general"]').click();
  await expect(page.locator('[name="composerPredictions"]')).not.toBeChecked();
  await page.locator('[data-ui-action="close-settings"]').click(); await language("en", "light");
  await page.locator('[data-ui-action="open-add-menu"]').click(); await page.locator('[data-ui-action="toggle-plan-mode"]').click();
  await send(planPrompt);
  await page.locator('[data-ui-action="implement-conversation-plan"]').click();
  const continuation = () => page.locator('[data-ui-action="continue-conversation"]');
  await expect(continuation()).toBeVisible(); await expect(continuation()).toBeEnabled();
  await expect(page.locator("[data-ui-process-summary]").last()).toContainText("Unfinished · Output limit reached");
  assert.equal(provider.requests.length, 6); await checkFile();
  await expect(continuation().locator("..")).toHaveCSS("opacity", "1");
  await page.mouse.move(0, 0);
  await expect(continuation()).toHaveCSS("pointer-events", "auto");
  await expect(continuation().locator("..").locator('[data-ui-copy-message]')).toHaveCount(0);
  for (const stage of [1, 2, 3]) await expect(page.locator("[data-ui-conversation-timeline]")).toContainText(`核对阶段 ${stage}`);
  assert.equal((await page.locator("[data-ui-conversation-timeline]").textContent()).match(/核对阶段 1/g)?.length, 1, "published reasoning must replace its transient copy");
  await page.screenshot({ path: join(screenshots, "en-light-unfinished.png") });
  await language("zh-CN", "dark");
  // BrowserWindow has a 760px native minimum; explicitly size the renderer for
  // responsive acceptance instead of relying on a hidden macOS window resize.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 800));
  await page.setViewportSize({ width: 480, height: 800 });
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(480);
  await expect(continuation()).toHaveText("继续");
  await expect(page.locator("[data-ui-process-summary]").last()).toContainText("未完成 · 达到输出上限");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await continuation().scrollIntoViewIfNeeded(); await page.mouse.move(0, 0);
  await expect(continuation()).toBeInViewport({ ratio: 1 });
  await expect.poll(() => continuation().evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
  })).toBe(true);
  await page.screenshot({ path: join(screenshots, "zh-dark-narrow-unfinished.png") });
  await close(); await launch();
  await expect(continuation()).toBeVisible(); assert.equal(provider.requests.length, 6); await checkFile();
  await continuation().focus(); await page.keyboard.press("Enter");
  await expect(page.locator("[data-ui-assistant-response]").filter({ hasText: answer })).toHaveCount(1);
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute("data-ui-conversation-state", "succeeded");
  await expect(continuation()).toHaveCount(0); assert.equal(provider.requests.length, 7); await checkFile();
  assert.deepEqual(provider.actions, ["workspace_list_directory", "workspace_apply_changeset"]);
  const response = page.locator("[data-ui-assistant-response]").filter({ hasText: answer });
  await response.hover();
  await response.getByRole("button", { name: "复制消息", exact: true }).click();
  assert.equal((await page.evaluate(() => window.__wanexAcceptanceClipboard)).at(-1), answer);
  await page.screenshot({ path: join(screenshots, "zh-restarted-continued.png") });
  await send(autoPrompt);
  await expect(page.locator("[data-ui-assistant-response]").filter({ hasText: autoAnswer })).toHaveCount(1);
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute("data-ui-conversation-state", "succeeded");
  await expect(page.locator("[data-ui-conversation-timeline]")).toContainText(partialAnswer);
  await expect(page.locator("[data-ui-assistant-response]").filter({ hasText: autoAnswer })).not.toContainText("partial");
  await expect(continuation()).toHaveCount(0); assert.equal(provider.requests.length, 9);
  await page.screenshot({ path: join(screenshots, "zh-auto-continued.png") });
  await send(malformedPrompt);
  await expect(page.locator('[data-ui-conversation-failure]')).toContainText("模型多次返回了无效的工具参数");
  await expect(continuation()).toBeVisible(); await expect(continuation()).toBeEnabled();
  await expect(page.locator('[data-ui-recovery]')).toHaveCount(0);
  assert.equal(provider.requests.length, 14);
  const recoveryFiles = (await readdir(userDataDir, { recursive: true })).filter(name => name.endsWith("recovery-note.md"));
  assert.equal(recoveryFiles.length, 1);
  assert.equal(await readFile(join(userDataDir, recoveryFiles[0]), "utf8"), "preserved once\n");
  assert.equal((await readdir(userDataDir, { recursive: true })).some(name => name.endsWith("must-not-exist.md")), false);
  await page.screenshot({ path: join(screenshots, "zh-invalid-tool-call.png") });
  await close(); await launch();
  await expect(continuation()).toBeVisible(); assert.equal(provider.requests.length, 14);
  await continuation().focus(); await page.keyboard.press("Enter");
  await expect(page.locator('[data-ui-assistant-response]').filter({ hasText: recoveredAnswer })).toHaveCount(1);
  await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute("data-ui-conversation-state", "succeeded");
  await expect(continuation()).toHaveCount(0);
  assert.equal(provider.requests.length, 16);
  await expect(page.locator('[data-ui-delivered-file]').filter({ hasText: "recovery-note.md" })).toBeVisible();
  assert.deepEqual(provider.actions.slice(-2), ["workspace_apply_changeset", "workspace_present_files"]);
  assert.equal(await readFile(join(userDataDir, recoveryFiles[0]), "utf8"), "preserved once\n");
  await page.screenshot({ path: join(screenshots, "zh-recovered-file-delivery.png") });
  await send(networkPrompt);
  const reconnect = () => page.getByRole("status").filter({ hasText: "正在重新连接 1/5" });
  await expect(reconnect()).toHaveCount(1);
  await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute("data-ui-conversation-state", "running");
  await expect(page.locator('[data-ui-conversation-failure]')).toHaveCount(0);
  await expect(page.locator('[data-ui-action="cancel-conversation"]')).toBeEnabled();
  await page.screenshot({ path: join(screenshots, "zh-reconnecting.png") });
  await expect.poll(() => provider.requests.length).toBe(19);
  provider.releaseNetwork();
  await expect(page.locator('[data-ui-assistant-response]').filter({ hasText: networkAnswer })).toHaveCount(1);
  await expect(reconnect()).toHaveCount(0);
  const networkFiles = (await readdir(userDataDir, { recursive: true })).filter(name => name.endsWith("network-note.md"));
  assert.equal(networkFiles.length, 1); assert.equal(await readFile(join(userDataDir, networkFiles[0]), "utf8"), "written once\n");
  assert.equal(provider.actions.filter(action => action === "workspace_apply_changeset").length, 4);
  await language("en", "light");
  await send(exhaustionPrompt);
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toHaveCount(1);
  await page.screenshot({ path: join(screenshots, "en-reconnecting.png") });
  await expect(continuation()).toBeVisible({ timeout: 15000 });
  await expect(page.locator('[data-ui-conversation-failure]')).toContainText("connection");
  await expect(page.locator('[data-ui-recovery]')).toHaveCount(0);
  assert.equal(provider.requests.length, 25);
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toHaveCount(0);
  await page.screenshot({ path: join(screenshots, "en-retries-exhausted.png") });
  await continuation().click();
  await expect(page.locator('[data-ui-assistant-response]').filter({ hasText: exhaustionAnswer })).toHaveCount(1);
  assert.equal(provider.requests.length, 26);
  await send(cancelPrompt);
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting 1/5" })).toHaveCount(1);
  await page.locator('[data-ui-action="cancel-conversation"]').click();
  await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute("data-ui-conversation-state", "cancelled");
  assert.equal(provider.requests.length, 27);
  await page.screenshot({ path: join(screenshots, "en-reconnect-cancelled.png") });
  assert.deepEqual(provider.failures, []); assert.deepEqual(errors, []); assert.equal(provider.discoveries, 1);
  await removeProvider(); await close();
  const receipt = { ok: true, packaged: false, productionRenderer: true, controlledRequests: provider.requests.length,
    paidRequests: 0, fileWrites: 3, streamReconnection: true, interruptedToolNotExecuted: true, completedWriteNotReplayed: true,
    retryExhaustionContinuation: true, reconnectCancellation: true, malformedBatchRejected: true, restartMalformedContinuation: true, automaticContinuation: true, restartManualContinuation: true, virtualClipboard: true,
    bilingual: true, credentialCleanupPending: false, evidence, screenshots };
  await writeFile(join(output, "receipt.json"), JSON.stringify(receipt, null, 2)); console.log(JSON.stringify(receipt));
} catch (error) {
  if (page) { await page.screenshot({ path: join(screenshots, "failure.png") }).catch(() => {}); await writeFile(join(output, "failure.html"), await page.content()).catch(() => {}); }
  await writeFile(join(output, "failure.json"), JSON.stringify({ error: error.stack, fixtureFailures: provider.failures, requests: provider.requests, actions: provider.actions, errors }, null, 2));
  throw error;
} finally { try { await close(); } finally { await provider.close(); } }
