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
const { chromium, expect } = createRequire(join(root, "apps/desktop/package.json"))(
  "@playwright/test",
);
await mkdir(join(root, "target/agent-tasks-proof"), { recursive: true });
const output = await mkdtemp(join(root, "target/agent-tasks-proof/run-"));
const profile = join(output, "profile"),
  requests = [],
  errors = [],
  responses = [];
let releaseFirst, releaseSecond;
let firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  }),
  secondGate = new Promise((resolve) => {
    releaseSecond = resolve;
  });
let cancellation = false;
const provider = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = JSON.parse(Buffer.concat(chunks).toString());
  const prediction = body.messages?.some((message) =>
    JSON.stringify(message.content).includes("Predict at most one short message"),
  );
  requests.push({ prediction, body });
  const child = body.messages.some(
    (message) =>
      message.role === "user" &&
      JSON.stringify(message.content).includes("Complete only this delegated read-only task"),
  );
  const lastUser = body.messages.findLastIndex((message) => message.role === "user");
  const collected = body.messages.slice(lastUser + 1).some((message) => message.role === "tool");
  const first = child && JSON.stringify(body.messages).includes("review-layout");
  if (child) await (first ? firstGate : secondGate);
  if (res.destroyed) return;
  const delta = prediction
    ? { role: "assistant", content: '{"suggestion":null}' }
    : child
      ? {
          role: "assistant",
          content: first ? "布局审阅：对齐清晰，留白一致。" : "权限审阅：只读范围已核对。",
        }
      : collected
        ? { role: "assistant", content: "两项审阅均已完成，下面是汇总结论。" }
        : {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: cancellation ? "cancel-delegate" : "review-delegate",
                type: "function",
                function: {
                  name: "agent_delegate",
                  arguments: JSON.stringify({
                    tasks: [
                      {
                        name: "布局审阅",
                        task: "review-layout",
                        context: "explicit-desktop-context-318",
                      },
                      {
                        name: "权限核对",
                        task: "review-authority",
                        context: "explicit-desktop-context-318",
                      },
                    ],
                  }),
                },
              },
            ],
          };
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(
    `data: ${JSON.stringify({ choices: [{ delta, finish_reason: !child && !collected && !prediction ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\ndata: [DONE]\n\n`,
  );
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
  await send("private-parent-message-762：请分别审阅布局和权限");
  const rows = page.locator("[data-ui-child-task]");
  await expect(rows).toHaveCount(2);
  await expect(page.locator('[data-ui-child-task-state="running"]')).toHaveCount(2);
  await expect.poll(() => requests.filter((item) => !item.prediction).length).toBe(3);
  for (const request of requests.filter((item) =>
    item.body.messages.some(
      (message) =>
        message.role === "user" &&
        JSON.stringify(message.content).includes("Complete only this delegated read-only task"),
    ),
  )) {
    assert(!JSON.stringify(request.body.messages).includes("private-parent-message-762"));
    assert(
      !request.body.tools?.some((tool) =>
        [
          "agent_delegate",
          "workspace_exec",
          "workspace_apply_changeset",
          "workspace_request_access",
        ].includes(tool.function.name),
      ),
    );
  }
  await capture("running-light-wide.png");
  releaseFirst();
  await expect(page.locator('[data-ui-child-task-state="succeeded"]')).toHaveCount(1);
  await expect(page.locator('[data-ui-child-task-state="running"]')).toHaveCount(1);
  await expect(rows.first().locator("summary")).toBeVisible();
  await rows.first().locator("summary").click();
  await expect(rows.first().locator("[data-ui-child-task-result]")).toContainText(
    "布局审阅：对齐清晰，留白一致。",
  );
  await capture("partial-result-light-wide.png");
  releaseSecond();
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute(
    "data-ui-conversation-state",
    "succeeded",
  );
  await expect(page.locator('[data-ui-child-task-state="succeeded"]')).toHaveCount(2);
  await expect(rows.first().locator("details")).toHaveAttribute("open", "");
  await expect(page.locator("[data-ui-conversation-timeline]")).toContainText("两项审阅均已完成");
  const completedRequests = requests.length;
  await page.reload();
  await expect(page.locator('[data-ui-child-task-state="succeeded"]')).toHaveCount(2);
  assert.equal(requests.length, completedRequests, "Reload must not replay child work");
  await rows.first().locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(rows.first().locator("[data-ui-child-task-result]")).toBeVisible();
  await settings();
  await page.locator('[data-ui-settings-nav="appearance"]').click(); await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click();
  await page.locator('[data-ui-settings-nav="general"]').click();
  await page.locator('[data-ui-select="language"]').click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await closeSettings();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(rows.first().locator("details")).toHaveAttribute("open", "");
  await expect(rows.first()).toContainText("Completed");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture("completed-dark-narrow.png");
  await page.setViewportSize({ width: 1440, height: 1000 });
  cancellation = true;
  firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  secondGate = new Promise((resolve) => {
    releaseSecond = resolve;
  });
  await send("Stop this next delegation");
  await expect(page.locator('[data-ui-child-task-state="running"]')).toHaveCount(2);
  await page.locator('[data-ui-action="cancel-conversation"]').click();
  releaseFirst();
  releaseSecond();
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute(
    "data-ui-conversation-state",
    "cancelled",
  );
  await expect(page.locator('[data-ui-child-task-state="cancelled"]')).toHaveCount(2);
  await capture("cancelled-dark-wide.png");
  const totalRequests = requests.length;
  await stop();
  await launch();
  await connect();
  await expect(page.locator('[data-ui-child-task-state="cancelled"]')).toHaveCount(2);
  assert.equal(requests.length, totalRequests, "Restart must not replay delegated work");
  assert.equal(requests.filter((item) => !item.prediction).length, 7);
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
  releaseFirst();
  releaseSecond();
  if (child?.exitCode === null) await stop();
  provider.closeAllConnections();
  await new Promise((resolve) => provider.close(resolve));
  await writeFile(
    join(output, "result.json"),
    JSON.stringify({ passed, requests, responses, errors, stdout, stderr }, null, 2),
  );
  console.log(output);
}
