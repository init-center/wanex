import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, expect } from "@playwright/test";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";
import { prepareAcceptancePage } from "../session.mjs";

const out = resolve(process.argv[2] ?? "target/2020-memory-source");
await mkdir(out, { recursive: true });
await buildNode({
  entry: { main: "apps/desktop/acceptance/lunar/team-recovery-main.ts" },
  outDir: out, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"],
});

const explicit = "以后碰到此类问题，我想先看结论再看解释。";
const proposed = "回答时先给结论，再解释。";
const correction = "请把之前保存的回答顺序改成先给解释。";
const review = "我通常只走短途步道，下次旅行也请参考。";
const reviewedMemory = "旅行准备时优先考虑短途步行。";
const observed = [];
const provider = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const { messages, tools } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const title = messages.some(message => message.role === "system" && String(message.content).includes("Name the user's conversation"));
  const lastUser = messages.findLastIndex(message => message.role === "user");
  const text = JSON.stringify(messages[lastUser]?.content ?? "");
  const recalled = messages.some(message => message.role === "system" && String(message.content).includes(proposed));
  const priorTool = messages.slice(lastUser + 1).some(message => message.role === "tool");
  const answer = text.includes(correction) ? "这条偏好暂时无法更新。" : recalled ? "已读取你的回答偏好。" : "已处理这轮消息。";
  let delta = { role: "assistant", content: title ? '{"title":"记忆验收"}' : answer };
  if (!title) {
    const reviewed = messages.some(message => message.role === "system" && String(message.content).includes(reviewedMemory));
    observed.push({ text, recalled, reviewed, priorTool });
    if (!priorTool && [explicit, review, correction].some(prompt => text.includes(prompt)) &&
        tools?.some(tool => tool.function.name === "manage_conversation_memory")) {
      let input = { intent: "explicit", scope: "user", text: proposed, preferenceKind: "structure" };
      if (text.includes(review)) input = { intent: "review", scope: "user", text: reviewedMemory };
      if (text.includes(correction)) input = { intent: "correct", scope: "user", text: "先给解释。", targetId: "mem_unavailable", targetRevision: 1 };
      delta = { role: "assistant", tool_calls: [{
        index: 0, id: "memory-write", type: "function",
        function: { name: "manage_conversation_memory", arguments: JSON.stringify(input) },
      }] };
    }
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: delta.tool_calls ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
});

const profile = await mkdtemp(join(tmpdir(), "wanex-memory-writes-"));
let app;
try {
  await new Promise(done => provider.listen(0, "127.0.0.1", done));
  const env = {
    ...process.env, WANEX_TEAM_RECOVERY_DIR: profile, WANEX_TEAM_RECOVERY_SEED: "0",
    WANEX_TEAM_RECOVERY_SERVICE: resolve("target/debug/wanex-system-service"),
    WANEX_TEAM_RECOVERY_PROVIDER: `http://127.0.0.1:${provider.address().port}/v1`,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [join(out, "main.cjs")], env });
  const page = await app.firstWindow();
  await prepareAcceptancePage(page);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  const notice = page.locator("[data-ui-conversation-memory]");
  async function openNew() {
    await page.locator('[data-ui-action="new-conversation"]').click();
    await expect(page.locator("[data-ui-empty-stage]")).toBeVisible();
  }
  async function submit(text) {
    const input = page.locator('[data-ui-composer] textarea[name="text"]');
    await input.fill(text);
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    await expect(page.locator('[data-ui-assistant-response]').first()).toBeVisible();
  }

  await submit(explicit);
  await expect(notice).toContainText(proposed);
  await expect(notice.getByRole("button", { name: "撤销" })).toBeVisible();
  const processToggle = page.locator('[data-ui-process-summary] > button').first();
  const memoryStep = page.locator('[data-ui-tool="manage_conversation_memory"]');
  async function expectMemoryStep(label, succeeded = true) {
    if (await processToggle.getAttribute("aria-expanded") === "false") await processToggle.click();
    await expect(memoryStep).toContainText(label);
    await expect(memoryStep.locator('[data-ui-icon="Memory"]')).toBeVisible();
    await expect(memoryStep.locator('[data-ui-icon="Wrench"]')).toHaveCount(0);
    await expect(memoryStep.locator('[data-ui-tool-success]')).toHaveCount(succeeded ? 1 : 0);
  }
  await expectMemoryStep("已记住");
  const savedButton = memoryStep.getByRole("button", { name: /已记住/ });
  await expect(savedButton).toHaveAttribute("aria-expanded", "false");
  await expect(memoryStep.getByText(proposed, { exact: true })).toHaveCount(0);
  const iconSlot = savedButton.locator("[data-ui-tool-action]");
  const symbol = iconSlot.locator('span:has(> [data-ui-icon="Memory"])');
  const arrow = iconSlot.locator('span:has(> [data-ui-icon="ChevronDown"])');
  await expect(savedButton.locator('[data-ui-icon="ChevronDown"]')).toHaveCount(1);
  await page.mouse.move(0, 0);
  await expect(symbol).toHaveCSS("opacity", "1");
  await expect(arrow).toHaveCSS("opacity", "0");
  await savedButton.screenshot({ path: join(out, "row-rest.png"), animations: "disabled" });
  await savedButton.hover();
  await expect(arrow).toHaveCSS("opacity", "1");
  await expect(symbol).toHaveCSS("opacity", "0");
  await savedButton.screenshot({ path: join(out, "row-hover.png"), animations: "disabled" });
  await page.mouse.move(0, 0);
  await expect(symbol).toHaveCSS("opacity", "1");
  await savedButton.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(savedButton).toBeFocused();
  await expect(arrow).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect(memoryStep.getByText(proposed, { exact: true })).toBeVisible();
  await savedButton.blur();
  await page.screenshot({ path: join(out, "saved.png"), animations: "disabled" });
  assert.equal(observed.filter(value => value.text.includes(explicit)).length, 2);

  await openNew();
  await submit("解释一下 Rust 的所有权。");
  await expect(page.getByText("已读取你的回答偏好。", { exact: true })).toBeVisible();

  await openNew();
  await submit(correction);
  await expect(page.locator("[data-ui-process-title]")).toHaveText("已完成");
  await expectMemoryStep("未能更新记忆", false);
  await expect(memoryStep).toHaveAttribute("data-ui-tool-state", "failed");
  const failedStep = memoryStep.getByRole("button", { name: "未能更新记忆", exact: true });
  const reason = memoryStep.getByText("记忆或其设置已变更，未能保存。", { exact: true });
  const cdp = await page.context().newCDPSession(page);
  await page.screenshot({ path: join(out, "failure.png"), animations: "disabled" });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(390);
  await page.mouse.move(0, 0);
  await expect(failedStep.locator('[data-ui-tool-action] span:has(> [data-ui-icon="ChevronDown"])')).toHaveCSS("opacity", "0");
  await expect(failedStep).toHaveAttribute("aria-expanded", "false");
  await expect(reason).not.toBeVisible();
  await failedStep.focus();
  await page.keyboard.press("Enter");
  await expect(failedStep).toHaveAttribute("aria-expanded", "true");
  await expect(reason).toBeVisible();
  await page.screenshot({ path: join(out, "failure-narrow.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Space");
  await expect(failedStep).toHaveAttribute("aria-expanded", "false");
  const bounds = await failedStep.boundingBox();
  assert.ok(bounds);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart", touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }],
  });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(reason).toBeVisible();
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await cdp.send("Emulation.clearDeviceMetricsOverride");

  await openNew();
  await submit(review);
  await expect(notice).toContainText("要记住这条吗");
  await expectMemoryStep("记忆待确认");
  await page.screenshot({ path: join(out, "review.png"), animations: "disabled" });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(390);
  await page.screenshot({ path: join(out, "review-narrow.png"), animations: "disabled", scale: "css" });
  const textarea = page.locator('[data-ui-composer] textarea[name="text"]');
  await textarea.fill("刚写好的草稿");
  await notice.getByRole("button", { name: "记住", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(textarea).toHaveValue("刚写好的草稿");
  await expect(notice.getByRole("button", { name: "撤销" })).toBeVisible();
  await notice.getByRole("button", { name: "撤销" }).click();
  await expect(notice).toContainText("已遗忘");
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  await openNew();
  const afterUndo = "旅行准备时步行多远？";
  await submit(afterUndo);
  await expect.poll(() => observed.find(value => value.text.includes(afterUndo))?.reviewed).toBe(false);
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(await app.evaluate(() => globalThis.__teamRecoveryEvidence), { shown: 0, focused: 0 });
  console.log("Checked saved, pending and failed memory activity, keyboard disclosure, cross-chat recall and undo in hidden Electron.");
} finally {
  await app?.close();
  await new Promise(done => provider.close(done));
  await rm(profile, { recursive: true, force: true });
}
