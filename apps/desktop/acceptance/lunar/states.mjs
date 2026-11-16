import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";

export async function checkStates({ browser, url, snapshot, source, base, out, errors, requests }) {
  const names = ["runningSnapshot", "approvalSnapshot", "pendingFollowUpSnapshot", "recoverySnapshot"];
  const functions = names.map(name => {
    const start = source.indexOf(`function ${name}(`);
    return source.slice(start, source.indexOf("\nfunction ", start + 1));
  }).join("\n");
  const fixtures = new Function(stripTypeScriptTypes(base + functions) + `;return {${names.join(",")}};`)();
  const running = fixtures.runningSnapshot();
  const combine = state => {
    const next = structuredClone(snapshot);
    next.conversation = { ...next.conversation, ...state.conversation };
    next.conversation.operation = { ...next.conversation.operation, createdAt: Date.now() - 10000 };
    for (const key of ["conversationState", "conversationCanSubmit", "conversationCanCancel", "conversationCanSteer", "conversationCanQueueFollowUp", "conversationCanRegenerate"]) next.view[key] = state.view[key];
    return next;
  };
  const cases = {
    running: combine(running),
    approval: combine(fixtures.approvalSnapshot(running)),
    queue: combine(fixtures.pendingFollowUpSnapshot(running)),
    recovery: combine(fixtures.recoverySnapshot(running)),
  };
  cases.running.conversation.historyRows = cases.running.conversation.historyRows.filter(row => row.role === "user");
  cases.question = structuredClone(cases.running);
  cases.question.conversation.operation.state = "waiting";
  cases.question.conversation.operation.userInputs = [{ requestId: "question-card", state: "pending", questions: [{ id: "scope", question: "本轮先处理哪些界面？", options: [{ id: "one", label: "当前页面" }, { id: "all", label: "所有设置页面" }] }] }];
  cases.question.conversation.operation.userInputs[0].questions.push({ id: "priority", question: "先检查哪一项？", options: [{ id: "spacing", label: "间距与对齐" }, { id: "controls", label: "控件与状态" }] });
  // A running tool owns the animated moon; the model's waiting symbol remains an atom.
  cases.running.conversation.historyRows.push({ id: "running-tool", kind: "message", role: "assistant", status: "running", createdAt: Date.now() - 9000, updatedAt: Date.now(), parts: [{ key: "running-tool", type: "tool", name: "workspace_list", state: "running", presentation: { action: "list", summary: "查看工作目录", targets: ["/fixture/wanex"] } }], capabilityRequests: [] });
  cases.running.conversation.operation.transcript.rows = cases.running.conversation.historyRows.map(({ id, ...row }) => ({ ...row, key: id }));
  cases.running.conversation.operation.transcript.totalRows = cases.running.conversation.operation.transcript.rows.length;
  cases.failed = structuredClone(cases.running);
  for (const row of cases.failed.conversation.historyRows) {
    if (row.role !== "assistant") continue;
    row.status = "failed";
    for (const part of row.parts) if (part.type === "tool") part.state = "failed";
  }
  cases.failed.conversation.operation.transcript.rows = cases.failed.conversation.historyRows.map(({ id, ...row }) => ({ ...row, key: id }));
  Object.assign(cases.failed.conversation, { state: "failed", canCancel: false, canSteer: false, canQueueFollowUp: false, canSubmit: true });
  Object.assign(cases.failed.conversation.operation, { state: "failed", finishedAt: Date.now(), error: { code: "conversation_operation_failed", category: "runtime", message: "模型连接已断开，请重试。" }, capabilities: { terminal: true, steerable: false, cancellable: false, regeneratable: true } });
  Object.assign(cases.failed.view, { conversationState: "failed", conversationCanCancel: false, conversationCanSteer: false, conversationCanQueueFollowUp: false, conversationCanSubmit: true });
  const selectors = { running: '[data-ui-process-summary]', approval: '[data-ui-approval]', queue: '[data-ui-conversation-queue]', recovery: '[data-ui-recovery-item]', question: '[data-ui-user-input]', failed: '[data-ui-conversation-failure]' };
  const evidence = [];
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: "no-preference" });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (!request.url().startsWith(url)) requests.push(request.url()); });
    try {
      await page.goto(url); await page.locator('[data-ui-composer] textarea').waitFor();
      for (const [name, next] of Object.entries(cases)) {
        await page.evaluate(next => window.__lunarPublishSnapshot(next), next);
        await page.locator(selectors[name]).first().waitFor();
        await page.waitForTimeout(400);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.screenshot({ path: join(out, `state-${name}-${width}.png`) });
        if (name === "running") {
          const moon = page.locator('[data-ui-moon="working"]').first();
          const before = await moon.evaluate(node => getComputedStyle(node, "::before").getPropertyValue("--wanex-lunar-phase"));
          await page.waitForTimeout(200);
          const after = await moon.evaluate(node => getComputedStyle(node, "::before").getPropertyValue("--wanex-lunar-phase"));
          assert.notEqual(before, after);
          evidence.push({ width, moonAnimated: true });
        }
        if (name === "approval") {
          assert.equal(await page.locator('[data-ui-composer-dock] [data-ui-approval]').count(), 1);
          assert.equal(await page.locator('[data-ui-conversation-timeline] [data-ui-approval]').count(), 0);
          assert.equal(await page.locator('[data-ui-approval] :focus').count(), 0);
        }
        if (name === "question") {
          await page.locator('[data-ui-user-input] h2').focus();
          await page.keyboard.press("2");
          await page.locator('[data-ui-user-input] button[type="submit"]').click();
          await page.locator('[data-ui-user-input] h2').filter({ hasText: "先检查" }).waitFor();
          await page.keyboard.press("1");
          await page.locator('[data-ui-user-input] button[type="submit"]').click();
          await page.locator('[data-ui-question-review]').waitFor();
          await page.screenshot({ path: join(out, `state-question-review-${width}.png`) });
          assert.equal(await page.evaluate(() => window.__lunarActions.some(action => action.type === "answer-conversation-question")), false);
        }
      }
    } finally { await context.close(); }
  }
  await writeFile(join(out, "states.json"), JSON.stringify({ cases: Object.keys(cases), evidence }, null, 2));
}
