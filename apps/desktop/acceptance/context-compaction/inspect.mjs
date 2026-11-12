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
import { compactionFixture } from "./fixture.mjs";
import { dirname } from "node:path";
import { createStorageTestStore } from "../../../../packages/storage/src/testing.ts";
import { modelEndpointFromJson, modelEndpointToJson } from "../../../../packages/runtime/src/provider/model-endpoint.ts";

// Uses the freshly built production renderer/main, without packaging or a dev server.
// No focus, OS clipboard, native picker, network model or existing profile is used.
await mkdir(join(workspaceRoot, "target/1914-desktop"), { recursive: true });
const output = await mkdtemp(join(workspaceRoot, "target/1914-desktop/run-"));
const userDataDir = join(output, "profile"), screenshots = join(output, "screenshots");
await mkdir(screenshots); await stageDesktopCredentialArtifact();
const credential = `output-proof-${randomUUID()}`, provider = await compactionFixture(credential);
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("WANEX_DESKTOP_") && key !== "ELECTRON_RUN_AS_NODE"));
const plan = createDesktopStartPlan({ env: clean });
const evidence = [], errors = [];
let app, browser, page;
async function launch() {
  app = await electron.launch({ executablePath: plan.desktop.command, args: ["--remote-debugging-port=0", ...plan.desktop.args],
    chromiumSandbox: true, timeout: 10000, env: { ...acceptanceEnvironment(plan.desktop.env, { userDataPath: userDataDir }),
      WANEX_DESKTOP_PROOF_USER_DATA: userDataDir, WANEX_DESKTOP_PROFILE_ID: "context-compaction" } });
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
async function capture(name) {
  await page.evaluate(async () => {
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    await Promise.all(document.getAnimations().filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})));
  });
  await page.screenshot({path:join(screenshots,name)});
}
async function removeProvider() {
  await settings("models");
  if (await page.locator('[data-ui-action="back-to-providers"]').isVisible()) await page.locator('[data-ui-action="back-to-providers"]').click();
  const card = page.locator('[data-ui-provider][data-ui-conversation-model-id="compaction-fixture"]');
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
  await page.locator('[data-ui-select-option="compaction-fixture"]').click();

  await form.locator('button[type="submit"]').click(); await expect(form).toHaveCount(0);
  await page.locator('[data-ui-settings-nav="general"]').click();
  await expect(page.locator('[name="composerPredictions"]')).not.toBeChecked();
  await page.locator('[data-ui-action="close-settings"]').click(); await language("en", "light");
  // Set declared fixture limits through Storage while the isolated Host is closed.
  // The product intentionally does not expose arbitrary numeric model limits in its form.
  await close();
  const names=await readdir(userDataDir,{recursive:true});
  const database=names.find(name=>name.endsWith("state.db")); assert.ok(database);
  const storage=createStorageTestStore({kind:"local-system-service",mode:"persistent",storeDir:dirname(join(userDataDir,database)),serviceBin:join(workspaceRoot,"target/debug/wanex-system-service")});
  try {
    const entries=await storage.listConfigEntries({prefix:"model.endpoint.",limit:100}); assert.equal(entries.length,1);
    const endpoint=modelEndpointFromJson(entries[0].value);
    await storage.putConfig(entries[0].key,modelEndpointToJson({...endpoint,model:{...endpoint.model,limits:{contextWindowTokens:200000,maxOutputTokens:32768}}}));
  } finally {await storage.dispose();}
  await launch();
  for(let index=1;index<=5;index++) {await send(`Record turn ${index}`);await expect(page.locator('[data-ui-assistant-response]').filter({hasText:`Completed: Record turn ${index}.`})).toHaveCount(1);await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute("data-ui-conversation-state","succeeded");}
  const trigger=()=>page.locator('[data-ui-statistics-trigger="context"]');
  await trigger().click();
  await page.locator('[data-ui-compact-context]').click();
  await expect.poll(()=>provider.summaries.length).toBe(2);
  assert.deepEqual(provider.summaries.map(body=>body.max_tokens),[16384,32768]);
  assert.deepEqual(provider.summaries[0].messages,provider.summaries[1].messages);
  await expect(page.locator('[data-ui-stop-compaction]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-ui-statistics-details]')).toHaveCount(0);
  await expect(trigger()).toContainText("Retrying compression");
  await capture("en-progress-outside-popup.png");
  provider.release();
  await expect(trigger()).not.toContainText("compression");
  await expect(page.locator('[data-ui-conversation-timeline]')).toContainText("Context compacted");
  assert.equal(provider.summaries.length,2);
  await trigger().click();
  await expect(page.locator('[data-ui-compact-context]')).toBeDisabled();
  await capture("en-completed.png");
  await page.keyboard.press("Escape");
  for(let index=6;index<=8;index++){await send(`Record turn ${index}`);await expect(page.locator('[data-ui-assistant-response]').filter({hasText:`Completed: Record turn ${index}.`})).toHaveCount(1);await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute("data-ui-conversation-state","succeeded");}
  provider.hold();
  await trigger().click(); await page.locator('[data-ui-compact-context]').click();
  await expect.poll(()=>provider.summaries.length).toBe(3);
  await page.locator('[data-ui-stop-compaction]').click();
  await expect(page.locator('[data-ui-stop-compaction]')).toHaveCount(0);
  await expect(page.locator('[data-ui-compact-context]')).toBeEnabled();
  provider.release();
  await capture("en-cancelled.png");
  await page.keyboard.press("Escape");
  await language("zh-CN","dark");
  await page.setViewportSize({width:480,height:800});
  await trigger().click();
  await expect(page.locator('[data-ui-compact-context]')).toBeEnabled();
  await capture("zh-dark-narrow.png");
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);assert.deepEqual(provider.failures,[]);assert.equal(provider.discoveries,1);
  await page.keyboard.press("Escape");await page.setViewportSize({width:1280,height:800});await removeProvider();await close();
  const receipt={ok:true,productionRenderer:true,packaged:false,controlledRequests:provider.requests.length,summaryRequests:provider.summaries.length,paidRequests:0,evidence,screenshots,automaticTruncationRetry:true,closedPopupProgress:true,cancellation:true,bilingual:true};
  await writeFile(join(output,"receipt.json"),JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt));
} catch(error){
  if(page){await page.screenshot({path:join(screenshots,"failure.png")}).catch(()=>{});await writeFile(join(output,"failure.html"),await page.content()).catch(()=>{});}
  await writeFile(join(output,"failure.json"),JSON.stringify({error:error.stack,failures:provider.failures,requestCount:provider.requests.length},null,2));throw error;
} finally {try{await close();}finally{await provider.close();}}
