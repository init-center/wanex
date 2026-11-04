#!/usr/bin/env node
import { prepareAcceptancePage } from "../apps/desktop/acceptance/session.mjs";
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const { chromium, expect } = createRequire(join(root, "apps/desktop/package.json"))("@playwright/test");
await mkdir(join(root, "target/composer-predictions-proof"), { recursive: true });
const output = await mkdtemp(join(root, "target/composer-predictions-proof/run-"));
const profile = join(output, "profile"), requests = [], errors = [], responses = [];
let releasePrediction, holdPrediction = false;
const provider = createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = JSON.parse(Buffer.concat(chunks).toString());
  const prediction = body.messages?.some(message => JSON.stringify(message.content).includes("Predict at most one short message"));
  requests.push({ prediction, body });
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content: prediction ? "" : "先确认目标，再分步验证方案。" }, finish_reason: null }] })}\n\n`);
  await new Promise(resolve => { const timer = setTimeout(resolve, 800); res.once("close", () => { clearTimeout(timer); resolve(); }); });
  if (prediction && holdPrediction) await new Promise(resolve => { releasePrediction = resolve; res.once("close", resolve); });
  if (res.destroyed) return;
  res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: prediction ? '{"suggestion":"把这个方案整理成可执行的步骤"}' : "完成后检查结果。" }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\ndata: [DONE]\n\n`);
});
await new Promise(resolve => provider.listen(0, "127.0.0.1", resolve));
let child, browser, page, exited, stdout = "", stderr = "", passed = false;
const owned = new Set();
function launch() {
  const offset = stdout.length;
  child = spawn(process.execPath, [join(root, "apps/desktop/scripts/dev.mjs")], { cwd: root, env: { ...process.env, WANEX_DESKTOP_DEV_PORT: "0", WANEX_DESKTOP_DEV_USER_DATA: profile, WANEX_DESKTOP_ACCEPTANCE_MODE: "background", WANEX_DESKTOP_DEV_INSPECT: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", data => { stdout += data; }); child.stderr.on("data", data => { stderr += data; });
  exited = new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
  return expect.poll(() => stdout.slice(offset).includes("Wanex desktop development:"), { timeout: 60000 }).toBe(true);
}
async function connect() {
  const port = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  page = browser.contexts()[0].pages()[0]; await prepareAcceptancePage(page); page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", async response => {
    if (!response.url().includes("/request")) return;
    try { const data = await response.json(); const snapshot = data.snapshot ?? data.actionResult?.snapshot;
      responses.push({ operation: data.operation, ok: data.ok, prediction: data.prediction, input: response.request().postDataJSON(), preferences: snapshot?.settings?.value?.renderer?.preferences, conversation: snapshot && { sessionId: snapshot.conversation.sessionId, operationId: snapshot.conversation.operationId, state: snapshot.conversation.state, history: snapshot.conversation.history } });
    } catch {}
  });
  await expect(page.locator("[data-ui-assistant-shell]")).toBeVisible();
}
async function stop() {
  const rows = (await promisify(execFile)("ps", ["-axo", "pid=,ppid="])).stdout.trim().split("\n").map(line => line.trim().split(/\s+/).map(Number));
  owned.add(child.pid);
  for (let size = 0; size !== owned.size;) { size = owned.size; for (const [pid, parent] of rows) if (owned.has(parent)) owned.add(pid); }
  await browser?.close(); child.kill("SIGTERM"); releasePrediction?.(); assert.equal((await exited).code, 0, "Desktop development must shut down without acceptance violations");
  await expect.poll(() => [...owned].every(pid => { try { process.kill(pid, 0); return false; } catch { return true; } })).toBe(true);
}
const predictions = () => requests.filter(request => request.prediction).length;
async function settings() { if (!await page.getByRole("button", { name: /^(Open settings|打开设置)$/ }).isVisible()) await page.locator('[data-ui-action="open-conversations"]').click(); await page.getByRole("button", { name: /^(Open settings|打开设置)$/ }).click(); await page.locator('[data-ui-settings-nav="general"]').click(); }
async function closeSettings() { await page.locator('[data-ui-action="close-settings"]').first().click(); }
async function capture(name) { await page.screenshot({ path: join(output, name), fullPage: true, animations: "disabled" }); }
async function send(text) { let input = page.locator("[data-ui-composer] textarea"); await input.fill(text); await expect(page.locator('[data-ui-composer] button[type="submit"]')).toBeEnabled(); await input.press("Enter"); }
try {
  await launch(); await connect();
  const setup = await page.evaluate(async baseUrl => {
    const c = document.querySelector("script[data-app-client]").dataset;
    return await (await fetch(c.providerManagementPath, { method: "POST", headers: { "content-type": "application/json", "x-wanex-host-session": c.hostSessionToken }, body: JSON.stringify({ presetId: "openai-compatible", baseUrl, conversationModelId: "prediction-test", credential: "local-only-test", makeConversationActive: true }) })).json();
  }, `http://127.0.0.1:${provider.address().port}/v1`);
  assert.equal(setup.ok, true, JSON.stringify(setup)); await page.reload();
  await settings(); let toggle = page.getByRole("switch", { name: /建议下一步提问|Suggest next messages/ }); await expect(toggle).not.toBeChecked();
  await capture("setting-default-off.png"); await closeSettings();
  await send("分析这个方案的下一步。"); await expect.poll(() => requests.length).toBe(1);
  await expect(page.locator('[data-ui-composer] button[type="submit"]')).toBeDisabled();
  assert.equal(predictions(), 0);
  await settings(); await toggle.click(); await expect(toggle).toBeChecked(); await closeSettings();
  let input = page.locator("[data-ui-composer] textarea"), ghost = page.locator("[data-ui-composer-prediction]");
  await send("把验证方案说清楚。"); await expect(ghost).toHaveText("把这个方案整理成可执行的步骤");
  await expect(input).toHaveValue(""); assert.equal(predictions(), 1);
  const box = await input.boundingBox(); await input.focus(); await capture("prediction-light-zh.png");
  assert.equal((await input.boundingBox()).height, box.height);
  await input.press("Shift+Tab"); await expect(input).toHaveValue(""); await input.focus();
  await input.press("Enter"); await expect(ghost).toBeVisible(); assert.equal(requests.length, 3);
  await input.evaluate(element => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", isComposing: true, bubbles: true, cancelable: true })));
  await expect(input).toHaveValue("");
  await input.press("Tab"); await expect(input).toHaveValue("把这个方案整理成可执行的步骤"); await expect(ghost).toHaveCount(0);
  assert.equal(requests.length, 3, "Tab adopts without sending");
  await input.press("Enter"); await expect(ghost).toBeVisible(); assert.equal(predictions(), 2);
  await input.press("Escape"); await expect(ghost).toHaveCount(0); await input.fill("保留我的草稿"); await expect(input).toHaveValue("保留我的草稿"); await input.fill("");
  holdPrediction = true; await send("再检查一下。"); await expect.poll(predictions).toBe(3);
  await input.fill("正在输入的草稿"); releasePrediction?.(); await expect(input).toHaveValue("正在输入的草稿"); await expect(ghost).toHaveCount(0); await input.fill("");
  holdPrediction = false;
  await send("提供下一步建议。"); await expect(ghost).toBeVisible();
  await settings(); await page.locator('[data-ui-settings-nav="appearance"]').click(); await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click();
  await page.locator('[data-ui-settings-nav="general"]').click();
  await expect(toggle).toBeEnabled(); await page.locator('[data-ui-select="language"]').click(); await page.getByRole("option", { name: "English", exact: true }).click(); await closeSettings();
  await send("Explain what I should verify next."); await expect(ghost).toBeVisible(); await input.focus(); await capture("prediction-dark-en.png");
  await page.setViewportSize({ width: 390, height: 844 }); await expect(page.locator("[data-ui-session-drawer]")).toBeHidden(); await capture("prediction-narrow.png");
  assert(await ghost.evaluate(element => { const r = element.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await expect.poll(() => page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await capture("prediction-touch-reduced-motion.png");
  await page.getByRole("button", { name: "Use suggested message", exact: true }).click(); await expect(input).not.toHaveValue(""); await expect(ghost).toHaveCount(0);
  const count = requests.length; await page.reload(); await expect(ghost).toHaveCount(0); await settings(); await expect(toggle).toBeChecked(); await closeSettings(); assert.equal(requests.length, count);
  await stop(); await launch(); await connect(); toggle = page.getByRole("switch", { name: /建议下一步提问|Suggest next messages/ }); input = page.locator("[data-ui-composer] textarea"); ghost = page.locator("[data-ui-composer-prediction]"); await settings(); await expect(toggle).toBeChecked(); await closeSettings();
  await expect(ghost).toHaveCount(0); assert.equal(requests.length, count, "Reload and restart never infer historical suggestions");
  assert(requests.filter(request => request.prediction).every(({ body }) => !body.tools && body.max_tokens === 256));
  assert.deepEqual(errors, []); passed = true;
} finally {
  if (!passed && page) { await capture("failure.png").catch(() => {}); await writeFile(join(output, "failure.txt"), await page.locator("body").innerText().catch(() => "")); }
  if (child?.exitCode === null) await stop();
  provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve));
  await writeFile(join(output, "result.json"), JSON.stringify({ passed, requests, responses, errors, stdout, stderr }, null, 2));
  console.log(output);
}
