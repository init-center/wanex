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
await mkdir(join(root, "target/results-reader-proof"), { recursive: true });
const output = await mkdtemp(join(root, "target/results-reader-proof/run-"));
const profile = join(output, "profile"), requests = [], errors = [], responses = [];
const provider = createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = JSON.parse(Buffer.concat(chunks).toString()); requests.push(body);
  const text = body.messages.map(message => typeof message.content === "string" ? message.content : "").join("\n");
  const environment = text.split("\n").flatMap(line => { try { const value = JSON.parse(line); return value.workspace ? [value.workspace] : []; } catch { return []; } })[0];
  res.writeHead(200, { "content-type": "text/event-stream" });
  if (!body.messages.some(message => message.role === "tool")) {
    const rootId = environment?.defaultWorkspace?.rootId ?? environment?.roots?.[0]?.rootId ?? environment?.roots?.[0]?.id;
    assert(rootId, JSON.stringify(environment));
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", tool_calls: [{ index: 0, id: "write-result", type: "function", function: { name: "workspace_apply_changeset", arguments: JSON.stringify({ title: "验证报告", changes: [{ rootId, path: "result.md", kind: "create", targetText: "# 阅读验证报告\n\n这是实际文件写入后保存的版本。\n\n- 阅读成果\n- 保留草稿\n- 返回对话\n\n**校验通过**" }] }) } }] }, finish_reason: "tool_calls" }] })}\n\ndata: [DONE]\n\n`);
  } else {
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content: "已写入 result.md，请打开成果查看。" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  }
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
  await browser?.close(); child.kill("SIGTERM"); assert.equal((await exited).code, 0, "Desktop development must shut down without acceptance violations");
  await expect.poll(() => [...owned].every(pid => { try { process.kill(pid, 0); return false; } catch { return true; } })).toBe(true);
}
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
  await send("生成一份 Markdown 验证报告。");
  const input = page.locator("[data-ui-composer] textarea");
  await expect(page.locator('[data-ui-workspace-change]')).toBeVisible();
  await expect(page.locator('[data-ui-composer] button[type="submit"]')).toBeDisabled();
  await input.fill("我的下一条草稿");
  const original = await input.elementHandle();
  await page.locator('[data-ui-action="open-results"]').click();
  const pane = page.locator("[data-ui-results-reader]");
  await expect(pane.locator('[data-ui-workspace-review-state="ready"]')).toBeVisible();
  await pane.getByRole("button", { name: "预览", exact: true }).click();
  await expect(pane.locator("h1")).toHaveText("阅读验证报告");
  await expect(input).toHaveValue("我的下一条草稿");
  assert(await original.evaluate(element => element.isConnected));
  await capture("wide-light-zh.png");
  await pane.getByRole("button", { name: "更改", exact: true }).click();
  await expect(pane.locator('[data-ui-diff-kind="add"]').first()).toBeVisible();
  await capture("wide-diff.png");
  await page.locator('[data-ui-action="close-results"]').click();
  await settings(); await page.locator('[data-ui-settings-nav="appearance"]').click(); await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click();
  await page.locator('[data-ui-settings-nav="general"]').click();
  await page.locator('[data-ui-select="language"]').click(); await page.getByRole("option", { name: "English", exact: true }).click(); await closeSettings();
  await page.locator('[data-ui-action="open-results"]').click();
  await expect(pane.locator('[data-ui-workspace-review-state="ready"]')).toBeVisible();
  await pane.getByRole("button", { name: "Preview", exact: true }).click(); await capture("wide-dark-en.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(pane).toHaveAttribute("role", "dialog");
  assert(await pane.evaluate(element => { const r = element.getBoundingClientRect(); return r.x >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }));
  await capture("narrow-dark-en.png");
  await page.keyboard.press("Escape"); await expect(pane).toHaveCount(0); await expect(input).toHaveValue("我的下一条草稿");
  await page.locator('[data-ui-action="open-results"]').focus(); await page.keyboard.press("Enter"); await expect(pane).toBeVisible();
  const cdp = await page.context().newCDPSession(page); await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await page.emulateMedia({ reducedMotion: "reduce" }); await capture("narrow-touch.png");
  await page.locator('[data-ui-action="close-results"]').click();
  const count = requests.length; await page.reload(); await expect(pane).toHaveCount(0); assert.equal(requests.length, count);
  assert.equal(requests.length, 2, "one real tool call and one final response; reading never calls provider");
  assert.deepEqual(errors, []); passed = true;
} finally {
  if (!passed && page) { await capture("failure.png").catch(() => {}); await writeFile(join(output, "failure.txt"), await page.locator("body").innerText().catch(() => "")); }
  if (child?.exitCode === null) await stop();
  provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve));
  await writeFile(join(output, "result.json"), JSON.stringify({ passed, requests, responses, errors, stdout, stderr }, null, 2));
  console.log(output);
}
