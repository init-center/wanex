#!/usr/bin/env node
import { prepareAcceptancePage } from "../apps/desktop/acceptance/session.mjs";
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const { chromium, expect } = createRequire(join(root, "apps/desktop/package.json"))(
  "@playwright/test",
);
await mkdir(join(root, "target/agent-task-workspaces-proof"), { recursive: true });
const output = await mkdtemp(join(root, "target/agent-task-workspaces-proof/run-"));
const profile = join(output, "profile"),
  requests = [],
  errors = [],
  responses = [];
let rootId;
const provider = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = JSON.parse(Buffer.concat(chunks).toString());
  const prediction = body.messages?.some((message) => JSON.stringify(message.content).includes("Predict at most one short message"));
  requests.push({ prediction, body });
  const lastUser = body.messages.findLastIndex((message) => message.role === "user");
  const current = body.messages.slice(lastUser);
  const childTask = current.some((message) => message.role === "user" && JSON.stringify(message.content).includes("Complete only this delegated isolated workspace task"));
  const calls = current.flatMap((message) => message.tool_calls ?? []).map((call) => call.function.name);
  const tool = (name, input) => ({ role: "assistant", tool_calls: [{ index: 0, id: `call-${requests.length}`, type: "function", function: { name, arguments: JSON.stringify(input) } }] });
  const delta = prediction ? { role: "assistant", content: '{"suggestion":null}' }
    : JSON.stringify(current[0]?.content).includes("bootstrap-proposal-fixture") ? { role: "assistant", content: "工作目录已准备好。" }
    : childTask ? calls.filter(name => name === "workspace_read_text").length === 0
      ? tool("workspace_read_text", { rootId, path: "note.txt" })
      : calls.filter(name => name === "workspace_apply_changeset").length === 0
      ? tool("workspace_apply_changeset", { changes: [{ rootId, path: "note.txt", kind: "update", baseText: "BEFORE\n", targetText: "INTERMEDIATE\n" }] })
      : calls.filter(name => name === "workspace_read_text").length === 1
      ? tool("workspace_read_text", { rootId, path: "note.txt" })
      : calls.filter(name => name === "workspace_apply_changeset").length === 1
      ? tool("workspace_apply_changeset", { changes: [{ rootId, path: "note.txt", kind: "update", baseText: "INTERMEDIATE\n", targetText: "AFTER\n" }] })
      : !calls.includes("workspace_exec")
      ? tool("workspace_exec", { rootId, program: "node", args: ["-e", "if(require('node:fs').readFileSync('note.txt','utf8')!=='AFTER\\n')process.exit(1);console.log('CHECK_AFTER')"] })
      : { role: "assistant", content: "已完成连续编辑和检查，原文件尚未改变。" }
    : calls.includes("agent_delegate") ? { role: "assistant", content: "子任务已完成，请审阅修改后再应用。" }
      : tool("agent_delegate", { tasks: [{ name: "更新说明", task: "Read/edit/read/edit/check the note in one isolated worktree", access: "isolated_workspace", rootId, context: `Use root ${rootId}. Change BEFORE to AFTER in note.txt.` }] });
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\ndata: [DONE]\n\n`);
});
await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
let child,
  browser,
  page,
  exited,
  stdout = "",
  stderr = "",
  passed = false;
const owned = new Set();
function launch() {
  const offset = stdout.length;
  child = spawn(process.execPath, [join(root, "apps/desktop/scripts/dev.mjs")], {
    cwd: root,
    env: {
      ...process.env,
      WANEX_DESKTOP_DEV_PORT: "0",
      WANEX_DESKTOP_DEV_USER_DATA: profile,
      WANEX_DESKTOP_ACCEPTANCE_MODE: "background", WANEX_DESKTOP_DEV_INSPECT: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (data) => {
    stdout += data;
  });
  child.stderr.on("data", (data) => {
    stderr += data;
  });
  exited = new Promise((resolve) =>
    child.once("exit", (code, signal) => resolve({ code, signal })),
  );
  return expect
    .poll(() => stdout.slice(offset).includes("Wanex desktop development:"), { timeout: 60000 })
    .toBe(true);
}
async function connect() {
  const port = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  page = browser.contexts()[0].pages()[0]; await prepareAcceptancePage(page);
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", async (response) => {
    if (!response.url().includes("/request")) return;
    try {
      const data = await response.json();
      const snapshot = data.snapshot ?? data.actionResult?.snapshot;
      responses.push({
        operation: data.operation,
        ok: data.ok,
        prediction: data.prediction,
        input: response.request().postDataJSON(),
        preferences: snapshot?.settings?.value?.renderer?.preferences,
        conversation: snapshot && {
          sessionId: snapshot.conversation.sessionId,
          operationId: snapshot.conversation.operationId,
          state: snapshot.conversation.state,
          history: snapshot.conversation.history,
        },
      });
    } catch {}
  });
  await expect(page.locator("[data-ui-assistant-shell]")).toBeVisible();
}
async function stop() {
  const rows = (await promisify(execFile)("ps", ["-axo", "pid=,ppid="])).stdout
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  owned.add(child.pid);
  for (let size = 0; size !== owned.size;) {
    size = owned.size;
    for (const [pid, parent] of rows) if (owned.has(parent)) owned.add(pid);
  }
  await browser?.close();
  child.kill("SIGTERM");
  assert.equal((await exited).code, 0, "Desktop development must shut down without acceptance violations");
  await expect
    .poll(() =>
      [...owned].every((pid) => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      }),
    )
    .toBe(true);
}
async function settings() {
  if (!(await page.getByRole("button", { name: /^(Open settings|打开设置)$/ }).isVisible()))
    await page.locator('[data-ui-action="open-conversations"]').click();
  await page.getByRole("button", { name: /^(Open settings|打开设置)$/ }).click();
  await page.locator('[data-ui-settings-nav="general"]').click();
}
async function closeSettings() {
  await page.locator('[data-ui-action="close-settings"]').first().click();
}
async function capture(name) {
  await page.screenshot({ path: join(output, name), fullPage: true, animations: "disabled" });
}
async function send(text) {
  let input = page.locator("[data-ui-composer] textarea");
  await input.fill(text);
  await expect(page.locator('[data-ui-composer] button[type="submit"]')).toBeEnabled();
  await input.press("Enter");
}
async function action(action) {
  return page.evaluate(async (action) => {
    const c = document.querySelector("script[data-app-client]").dataset;
    return (
      await fetch(c.requestPath, {
        method: "POST",
        headers: { "content-type": "application/json", "x-wanex-host-session": c.hostSessionToken },
        body: JSON.stringify({
          kind: "web.request",
          operation: "dispatchAction",
          requestId: crypto.randomUUID(),
          action,
        }),
      })
    ).json();
  }, action);
}
async function choose(id) {
  await page.locator("[data-ui-assistant-selector]").click();
  await page.locator(`[data-ui-assistant-option="${id}"]`).click();
  await expect(page.locator("[data-ui-assistant-popup]")).toBeHidden();
}
try {
  await launch();
  await connect();
  const setup = await page.evaluate(async (baseUrl) => {
    const c = document.querySelector("script[data-app-client]").dataset;
    return (
      await fetch(c.providerManagementPath, {
        method: "POST",
        headers: { "content-type": "application/json", "x-wanex-host-session": c.hostSessionToken },
        body: JSON.stringify({
          presetId: "openai-compatible",
          baseUrl,
          conversationModelId: "assistant-desktop-model",
          conversationFeatures: ["tool_calling"],
          credential: "local-only-test",
          makeConversationActive: true,
        }),
      })
    ).json();
  }, `http://127.0.0.1:${provider.address().port}/v1`);
  assert.equal(setup.ok, true, JSON.stringify(setup));
  await page.reload();
  await send("bootstrap-proposal-fixture");
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute("data-ui-conversation-state", "succeeded");
  const roots = (await readdir(profile, { recursive: true })).filter((path) => path.endsWith(".wanex-task-owner"));
  assert.equal(roots.length, 1);
  const project = join(profile, roots[0], "..");
  rootId = requests[0].body.tools.find((tool) => tool.function.name === "workspace_read_text").function.description.split("Available root IDs: ")[1];
  assert(rootId && !rootId.includes(","));
  await writeFile(join(project, "note.txt"), "BEFORE\n");
  for (const args of [["init"], ["config", "user.name", "Wanex Test"], ["config", "user.email", "test@wanex.local"], ["add", "."], ["commit", "-m", "initial"]])
    await promisify(execFile)("git", ["-C", project, ...args]);
  await send("private-parent-742：请委派子任务，隔离修改 note.txt。");
  const task = page.locator("[data-ui-child-task]");
  await expect(task).toHaveCount(1);
  for (let step = 1; step <= 6; step++) {
    await expect.poll(() => requests.filter(item => item.body.messages.some(message =>
      message.role === "user" && JSON.stringify(message.content).includes("Complete only this delegated isolated workspace task"))).length).toBeGreaterThanOrEqual(step);
  }
  await expect(task).toHaveAttribute("data-ui-child-task-state", "succeeded");
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute("data-ui-conversation-state", "succeeded");
  assert.equal(await readFile(join(project, "note.txt"), "utf8"), "BEFORE\n");
  const card = page.locator('[data-ui-conversation-timeline] [data-ui-workspace-change="proposal"]');
  await expect(card).toHaveCount(1);
  await card.getByRole("button", { name: /^(Review changes|审查更改)$/ }).click();
  const reader = page.locator("[data-ui-results-reader]");
  const review = reader.locator('[data-ui-workspace-change="proposal"]');
  await expect(review.locator('[data-ui-workspace-review-state="ready"]')).toBeVisible();
  await expect(review).toContainText("BEFORE");
  await expect(review).toContainText("AFTER");
  await task.locator("summary").click();
  await capture("proposal-review-light-wide.png");
  await review.getByRole("button", { name: /^(Approve|批准)$/ }).click();
  await review.getByRole("button", { name: /^(Apply changes|应用更改)$/ }).click();
  await expect.poll(() => readFile(join(project, "note.txt"), "utf8")).toBe("AFTER\n");
  await expect(review.getByRole("button", { name: /^(Undo|撤销)$/ })).toBeEnabled();
  await capture("proposal-applied-light-wide.png");
  await review.getByRole("button", { name: /^(Undo|撤销)$/ }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => readFile(join(project, "note.txt"), "utf8")).toBe("BEFORE\n");
  await expect(review.getByRole("button", { name: /^(Reapply|重新应用)$/ })).toBeEnabled();
  const completedRequests = requests.length;
  await page.reload();
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("button", { name: /^(Reapply|重新应用)$/ })).toBeVisible();
  assert.equal(requests.length, completedRequests, "Reload must not replay isolated work");
  await settings();
  await page.locator('[data-ui-settings-nav="appearance"]').click(); await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click();
  await page.locator('[data-ui-settings-nav="general"]').click();
  await page.locator('[data-ui-select="language"]').click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await closeSettings();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await card.getByRole("button", { name: "Review changes", exact: true }).click();
  await expect(reader).toHaveAttribute("role", "dialog");
  await expect(review.locator('[data-ui-workspace-review-state="ready"]')).toBeVisible();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture("proposal-undone-dark-narrow.png");
  await reader.locator('[data-ui-action="close-results"]').click();
  for (const request of requests.filter((item) => item.body.messages.some((message) => message.role === "user" && JSON.stringify(message.content).includes("Complete only this delegated isolated workspace task")))) {
    assert(!JSON.stringify(request.body.messages).includes("private-parent-742"));
    const names = request.body.tools.map((tool) => tool.function.name);
    assert(names.includes("workspace_apply_changeset"));
    assert(names.includes("workspace_exec"));
    assert(names.includes("workspace_read_text"));
    for (const denied of ["workspace_prepare_isolated_changes", "workspace_request_access", "agent_delegate", "capability_request"])
      assert(!names.includes(denied));
  }
  const childRequests = requests.filter(item => item.body.messages.some(message => JSON.stringify(message.content).includes("Complete only this delegated isolated workspace task")));
  assert.equal(childRequests.length, 6);
  const results = childRequests.at(-1).body.messages.filter(message => message.role === "tool");
  assert(JSON.stringify(results).includes("INTERMEDIATE"));
  assert(JSON.stringify(results).includes("CHECK_AFTER"));
  const totalRequests = requests.length;
  await stop();
  await launch();
  await connect();
  await expect(page.locator('[data-ui-conversation-timeline] [data-ui-workspace-change="proposal"]').getByRole("button", { name: "Reapply", exact: true })).toBeVisible();
  assert.equal(requests.length, totalRequests, "Restart must not replay isolated work");
  assert.equal(requests.filter((item) => !item.prediction).length, 9);
  assert.deepEqual(errors, []);
  passed = true;
} finally {
  if (!passed && page) {
    await capture("failure.png").catch(() => {});
    await writeFile(
      join(output, "failure.txt"),
      await page
        .locator("body")
        .innerText()
        .catch(() => ""),
    );
  }
  if (child?.exitCode === null) await stop();
  provider.closeAllConnections();
  await new Promise((resolve) => provider.close(resolve));
  await writeFile(
    join(output, "result.json"),
    JSON.stringify({ passed, requests, responses, errors, stdout, stderr }, null, 2),
  );
  console.log(output);
}
