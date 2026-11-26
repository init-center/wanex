import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, expect } from "@playwright/test";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";

const out = resolve(process.argv[2] ?? "target/2001-team-recovery/electron");
await mkdir(out, { recursive: true });
await buildNode({
  entry: { main: "apps/desktop/acceptance/lunar/team-recovery-main.ts" },
  outDir: out, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"],
});
const run = await mkdtemp(join(tmpdir(), "wanex-group-recovery-"));
const mode = process.argv[3] === "coordinated" ? "coordinated" : "discussion";
const requests = [];
let classificationCount = 0;
const ordinaryMemoryUses = [];
const original = "@lead 重启前的群组消息";
const followUp = "重启后的新消息";
const savedReply = "已经核对群组历史，正在准备回复。";
const provider = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const { messages, tools } = JSON.parse(body);
  const latest = messages.findLast((message) => message.role === "user");
  const latestText = JSON.stringify(latest);
  const system = messages.filter(message => message.role === "system").map(message => message.content).join("\n");
  if (system.includes("Classify how the user wants this group message answered")) {
    classificationCount += 1;
    response.writeHead(200, { "content-type": "text/event-stream" });
    const delta = { role: "assistant", content: '{"style":"sequential"}' };
    response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    return;
  }
  const personal = latestText.includes("以后默认用中文回复");
  const isOrdinary = personal || latestText.includes("Explain Rust borrowing");
  if (isOrdinary) {
    response.writeHead(200, { "content-type": "text/event-stream" });
    const delta = { role: "assistant", content: "普通对话完成。" };
    if (system.includes("Name the user's conversation from their request.")) delta.content = '{"title":"对话验收"}';
    else if (!personal) ordinaryMemoryUses.push(system.includes("以后默认用中文回复"));
    response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    return;
  }
  const recipient = system.match(/"self":\{[^}]*"name":"(lead|reviewer)"/u)?.[1] ?? "unknown";
  const stage = latestText.includes("Continue this interrupted task") ? "continue"
    : latestText.includes(followUp) ? "follow-up" : "original";
  requests.push({
    stage, recipient, input: latestText, systemDiscussion: system.includes("earlierRepliesInThisDiscussion"),
    toolNames: tools?.map(tool => tool.function.name) ?? [],
    previousToolResult: messages.some(message => message.role === "tool" && message.tool_call_id === "history_step"),
  });
  const callTool = stage === "original" && requests.length === 1;
  const held = stage === "original" && !callTool;
  const content = callTool ? savedReply : held ? "未完成" : stage === "continue" ? "继续完成的回复" : `新的回复 ${recipient}`;
  const delta = {
    role: "assistant", content,
    ...(callTool ? { tool_calls: [{ index: 0, id: "history_step", type: "function",
      function: { name: "team_read_history", arguments: "{}" } }] } : {}),
  };
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: callTool ? "tool_calls" : held ? null : "stop" }] })}\n\n`);
  if (!held) response.end("data: [DONE]\n\n");
});
await new Promise((done) => provider.listen(0, "127.0.0.1", done));
let application;
const errors = [];
async function open(seed) {
  const env = {
    ...process.env, HOME: run, WANEX_TEAM_RECOVERY_DIR: run, WANEX_TEAM_RECOVERY_MODE: mode, WANEX_TEAM_RECOVERY_SEED: seed ? "1" : "0",
    WANEX_TEAM_RECOVERY_SERVICE: resolve("target/debug/wanex-system-service"),
    WANEX_TEAM_RECOVERY_PROVIDER: `http://127.0.0.1:${provider.address().port}/v1`,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  application = await electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [join(out, "main.cjs")], env, timeout: 30_000 });
  const page = await application.firstWindow();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.locator("[data-ui-team-row]").filter({ hasText: "恢复验收群组" }).click();
  await expect(page.locator('textarea[name="team-message"]')).toBeVisible();
  return page;
}

async function close() {
  assert.deepEqual(await application.evaluate(() => globalThis.__teamRecoveryEvidence), { shown: 0, focused: 0 });
  const child = application.process();
  await application.close();
  application = undefined;
  assert.equal(child.exitCode, 0);
}

try {
  let page = await open(true);
  await page.locator('textarea[name="team-message"]').fill(original);
  await page.getByRole("button", { name: "发送到群组", exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(page.locator('[data-ui-team-round-status="running"]')).toHaveCount(1);
  assert.deepEqual(requests.map(({ stage, recipient }) => [stage, recipient]), [["original", "lead"], ["original", "lead"]]);
  assert.equal(requests[1].previousToolResult, true);
  assert.equal(requests[0].toolNames.includes("team_delegate"), mode === "coordinated");
  await close();

  page = await open(false);
  const previousExecution = page.locator("[data-ui-team-interrupted-execution]");
  const originalMessage = page.locator("[data-ui-team-message]").filter({ hasText: original.slice(6) });
  const continueButton = previousExecution.getByRole("button", { name: "继续", exact: true });
  await expect(previousExecution).toHaveCount(1);
  await expect(page.locator('[data-ui-team-round-status="running"]')).toHaveCount(0);
  await expect(originalMessage).toHaveCount(1);
  await expect(originalMessage.locator("+ [data-ui-team-interrupted-execution]")).toHaveCount(1);
  await expect(previousExecution.getByText("回复已中断", { exact: true })).toBeVisible();
  await expect(previousExecution.getByText(savedReply, { exact: true })).toBeVisible();
  const process = previousExecution.locator("[data-ui-process-summary] button[data-ui-disclosure-trigger]");
  await expect(process).toHaveAttribute("aria-expanded", "false");
  await process.focus();
  await page.keyboard.press("Enter");
  await expect(process).toHaveAttribute("aria-expanded", "true");
  await expect(previousExecution.getByText(savedReply, { exact: true })).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(process).toHaveAttribute("aria-expanded", "false");
  await expect(continueButton).toBeEnabled();
  assert.equal(requests.length, 2);

  const input = page.locator('textarea[name="team-message"]');
  const send = page.getByRole("button", { name: "发送到群组", exact: true });
  await input.fill(followUp);
  if (mode === "discussion") {
    await expect(page.locator("[data-ui-team-composer] button")).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.screenshot({ path: join(out, "discussion-composer-390.png"), animations: "disabled" });
    await page.setViewportSize({ width: 1100, height: 800 });
  }
  await expect(send).toBeEnabled();
  await page.screenshot({ path: join(out, "reopened.png"), animations: "disabled" });
  await send.click();
  await expect(page.getByText("新的回复 lead", { exact: true })).toBeVisible();
  if (mode === "discussion") await expect(page.getByText("新的回复 reviewer", { exact: true })).toBeVisible();
  await expect(continueButton).toBeEnabled();
  const beforeContinue = mode === "discussion" ? 4 : 3;
  assert.equal(requests.length, beforeContinue);
  assert.equal(classificationCount, mode === "discussion" ? 1 : 0);
  if (mode === "discussion") {
    assert.deepEqual(requests.slice(2).map(item => item.systemDiscussion), [false, true]);
    const ordered = requests.slice(2).map(item => `新的回复 ${item.recipient}`);
    for (const width of [1100, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(page.locator("[data-ui-team-reply]").filter({ hasText: /新的回复 (lead|reviewer)/u })).toHaveCount(2);
      const texts = await page.locator("[data-ui-team-reply]").filter({ hasText: /新的回复 (lead|reviewer)/u }).allTextContents();
      ordered.forEach((text, index) => assert.ok(texts[index].includes(text)));
    }
  }
  for (const width of [1100, 760, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await previousExecution.scrollIntoViewIfNeeded();
    await expect(previousExecution.getByText(savedReply, { exact: true })).toBeVisible();
    await expect(continueButton).toBeVisible();
    const box = await continueButton.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width);
    await page.screenshot({ path: join(out, `interrupted-${width}.png`), animations: "disabled" });
  }
  await page.setViewportSize({ width: 1100, height: 800 });
  await input.fill("保留的草稿");
  await continueButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("继续完成的回复", { exact: true })).toBeVisible();
  const continuedMessage = page.getByRole("button", { name: "交给 lead 继续处理", exact: true });
  await expect(continuedMessage).toBeVisible();
  await expect(continuedMessage.locator("xpath=ancestor::article").locator('[data-ui-team-round-status="completed"]')).toHaveCount(0);
  await expect(continueButton).toHaveCount(0);
  await expect(input).toHaveValue("保留的草稿");
  await page.screenshot({ path: join(out, "continued.png"), animations: "disabled" });
  assert.equal(requests.length, beforeContinue + 1);
  const continued = requests.at(-1);
  assert.equal(continued.stage, "continue");
  assert.equal(continued.recipient, "lead");
  assert.ok(continued.input.includes(original));
  assert.equal(continued.previousToolResult, true);
  assert.equal(continued.toolNames.includes("team_delegate"), false);
  assert.deepEqual(errors, []);
  await close();

  page = await open(false);
  await expect(page.getByText("继续完成的回复", { exact: true })).toBeVisible();
  await expect(page.getByText("交给 lead 继续处理", { exact: true })).toBeVisible();
  await expect(page.locator("[data-ui-team-interrupted-execution]").getByRole("button", { name: "继续", exact: true })).toHaveCount(0);
  assert.equal(requests.length, beforeContinue + 1);
  const durable = "以后这个群查天气都带上降雨概率。";
  const composer = page.locator('textarea[name="team-message"]');
  await composer.fill(durable);
  await page.getByRole("button", { name: "发送到群组", exact: true }).click();
  const notice = page.locator("[data-ui-memory-notice]");
  await expect(notice.getByText("已记入群组记忆", { exact: true })).toBeVisible();
  for (const width of [1100, 768, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const bounds = await notice.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
    await page.screenshot({ path: join(out, `memory-notice-${width}.png`), animations: "disabled" });
  }
  await notice.getByRole("button", { name: "撤销", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(notice.getByText("已从群组记忆移除", { exact: true })).toBeVisible();
  const row = page.locator("[data-ui-team-message]").filter({ hasText: durable }).first();
  await expect(row.getByRole("button", { name: "存为群组记忆…" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "更多消息操作" })).toHaveCount(0);
  assert.deepEqual(errors, []);
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.locator('[data-ui-action="new-conversation"]').click();
  await expect(page.locator("[data-ui-empty-stage]")).toBeVisible();
  const ordinary = page.locator('[data-ui-composer] textarea[name="text"]');
  await ordinary.fill("记住，以后默认用中文回复");
  await ordinary.press("Enter");
  await expect(notice.getByText("已记住", { exact: true })).toBeVisible();
  await page.screenshot({ path: join(out, "personal-memory-notice.png"), animations: "disabled" });
  await expect(page.locator('[data-ui-action="cancel-conversation"]')).toHaveCount(0);
  await expect(ordinary).toBeEnabled();
  await ordinary.fill("Explain Rust borrowing.");
  await ordinary.press("Enter");
  await expect.poll(() => ordinaryMemoryUses).toEqual([true]);
  await expect(page.locator('[data-ui-action="cancel-conversation"]')).toHaveCount(0);
  await notice.getByRole("button", { name: "撤销", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(notice.getByText("已遗忘", { exact: true })).toBeVisible();
  await page.locator('[data-ui-action="new-conversation"]').click();
  await expect(page.locator("[data-ui-empty-stage]")).toBeVisible();
  await expect(ordinary).toHaveValue("");
  await ordinary.fill("Explain Rust borrowing again.");
  await ordinary.press("Enter");
  await expect.poll(() => ordinaryMemoryUses).toEqual([true, false]);
  await close();
  await writeFile(join(out, "evidence.json"), JSON.stringify({
    mode, requests, classificationCount, relaunches: 2, interruptedHistoryRestored: true, groupMemoryUndoAndNoMessageMenu: true, personalMemoryUndo: true, shown: 0, focused: 0, errors,
  }, null, 2));
  console.log(`Hidden Electron verified interrupted history and a single-recipient continuation in ${mode} mode.`);
} finally {
  await application?.close();
  provider.closeAllConnections();
  await new Promise((done) => provider.close(done));
  await rm(run, { recursive: true, force: true });
}
