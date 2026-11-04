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
await mkdir(join(root, "target/attention-proof"), { recursive: true });
const output = await mkdtemp(join(root, "target/attention-proof/run-"));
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
  const cdp = await browser.contexts()[0].newCDPSession(page);
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
  await page.addInitScript(() => {
    window.attentionFrames = [];
    const original = window.fetch;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (response.headers.get("content-type")?.includes("text/event-stream")) {
        const reader = response.clone().body.getReader(); const decoder = new TextDecoder();
        void (async () => { try { for (;;) { const chunk = await reader.read(); if (chunk.done) break; window.attentionFrames.push(decoder.decode(chunk.value, { stream: true })); if (window.attentionFrames.length > 200) window.attentionFrames.shift(); } } catch {} })();
      }
      return response;
    };
  });
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (request.url().includes("/events")) responses.push({ eventsUrl: request.url() }); });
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
  await settings(); const toggle = page.getByRole("switch", { name: /后台通知|Background notifications/ });
  await expect(toggle).not.toBeChecked(); await toggle.click(); await expect(toggle).toBeChecked(); await closeSettings();
  await send("后台完成验证。");
  await expect.poll(() => requests.length).toBe(1);
  await page.locator('[data-ui-action="new-conversation"]').click();
  await expect(page.locator('[data-ui-attention="completed"]')).toHaveCount(1);
  const badge = page.locator('[data-ui-attention="completed"]');
  await expect(badge).toHaveAccessibleName(/有新回复|New response/);
  await capture("background-chat.png");
  const session = await badge.locator("xpath=ancestor::li").getAttribute("data-ui-session");
  await badge.locator("xpath=ancestor::li").locator('[data-ui-session-select]').click();
  await expect(badge).toHaveCount(0);
  const notice = { id: "native-production-proof", state: "completed", target: { key: "local", generation: 0, scope: "session", id: session } };
  await promisify(execFile)("osascript", ["-e", 'tell application "Electron" to activate']);
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  const foreground = await page.evaluate(value => window.wanexAssistant.notifyAttention(value), notice);
  assert.equal(foreground, false);
  await promisify(execFile)("osascript", ["-e", 'tell application "System Events" to set visible of process "Electron" to false']);
  const shown = await page.evaluate(value => window.wanexAssistant.notifyAttention(value), { ...notice, id: "native-production-proof-background" });
  assert.equal(shown, true, "real Electron Notification owner accepted one background notification");
  const duplicate = await page.evaluate(value => window.wanexAssistant.notifyAttention(value), { ...notice, id: "native-production-proof-background" });
  assert.equal(duplicate, false);
  await promisify(execFile)("osascript", ["-e", 'tell application "Electron" to activate']);
  const count = requests.length; await page.reload(); await expect(page.locator('[data-ui-attention]')).toHaveCount(0); assert.equal(requests.length, count);
  await settings(); await expect(toggle).toBeChecked(); await closeSettings();
  assert.deepEqual(errors, []); passed = true;
} finally {
  if (!passed && page) { responses.push({ frames: await page.evaluate(() => window.attentionFrames) }); await capture("failure.png").catch(() => {}); await writeFile(join(output, "failure.txt"), await page.locator("body").innerText().catch(() => "")); }
  if (child?.exitCode === null) await stop();
  provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve));
  await writeFile(join(output, "result.json"), JSON.stringify({ passed, requests, responses, errors, stdout, stderr }, null, 2));
  console.log(output);
}
