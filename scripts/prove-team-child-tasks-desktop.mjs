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
await mkdir(join(root, "target/team-child-tasks-proof"), { recursive: true });
const output = await mkdtemp(join(root, "target/team-child-tasks-proof/run-"));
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
let phase = "read",
  rootId;
const provider = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = JSON.parse(Buffer.concat(chunks).toString());
  const prediction = body.messages.some((m) =>
    JSON.stringify(m.content).includes("Predict at most one short message"),
  );
  requests.push({ prediction, phase, body });
  const current = body.messages.slice(body.messages.findLastIndex((m) => m.role === "user"));
  const readChild = JSON.stringify(current[0]?.content).includes(
    "Complete only this delegated read-only task",
  );
  const workspaceChild = JSON.stringify(current[0]?.content).includes(
    "Complete only this delegated isolated workspace task",
  );
  const calls = current.flatMap((m) => m.tool_calls ?? []).map((c) => c.function.name);
  const tool = (name, input) => ({
    role: "assistant",
    tool_calls: [
      {
        index: 0,
        id: `call-${requests.length}`,
        type: "function",
        function: { name, arguments: JSON.stringify(input) },
      },
    ],
  });
  let delta;
  if (readChild) {
    const first = JSON.stringify(current[0].content).includes("review-layout");
    res.once("close", () => (first ? releaseFirst : releaseSecond)());
    await (first ? firstGate : secondGate);
    delta = {
      role: "assistant",
      content: first ? "布局审阅：对齐清晰，留白一致。" : "权限审阅：只读范围已核对。",
    };
  } else if (workspaceChild) {
    delta =
      calls.filter((n) => n === "workspace_read_text").length === 0
        ? tool("workspace_read_text", { rootId, path: "note.txt" })
        : calls.filter((n) => n === "workspace_apply_changeset").length === 0
          ? tool("workspace_apply_changeset", {
              changes: [
                {
                  rootId,
                  path: "note.txt",
                  kind: "update",
                  baseText: "BEFORE\n",
                  targetText: "INTERMEDIATE\n",
                },
              ],
            })
          : calls.filter((n) => n === "workspace_read_text").length === 1
            ? tool("workspace_read_text", { rootId, path: "note.txt" })
            : calls.filter((n) => n === "workspace_apply_changeset").length === 1
              ? tool("workspace_apply_changeset", {
                  changes: [
                    {
                      rootId,
                      path: "note.txt",
                      kind: "update",
                      baseText: "INTERMEDIATE\n",
                      targetText: "AFTER\n",
                    },
                  ],
                })
              : !calls.includes("workspace_exec")
                ? tool("workspace_exec", {
                    rootId,
                    program: "node",
                    args: [
                      "-e",
                      "if(require('node:fs').readFileSync('note.txt','utf8')!=='AFTER\\n')process.exit(1);console.log('CHECK_AFTER')",
                    ],
                  })
                : { role: "assistant", content: "私有修改完成，等待成员审阅。" };
  } else if (prediction) delta = { role: "assistant", content: '{"suggestion":null}' };
  else if (calls.includes("agent_delegate"))
    delta = {
      role: "assistant",
      content:
        phase === "workspace"
          ? "修改提案已完成，请审阅后应用。"
          : "两项审阅均已完成，下面是成员的汇总结论。",
    };
  else
    delta = tool("agent_delegate", {
      tasks:
        phase === "workspace"
          ? [
              {
                name: "更新说明",
                task: "Read/edit/read/edit/check the note in one isolated worktree",
                access: "isolated_workspace",
                rootId,
                context: `Use root ${rootId}. Change BEFORE to AFTER in note.txt.`,
              },
            ]
          : [
              { name: "布局审阅", task: "review-layout", context: "explicit-team-handoff-318" },
              { name: "权限核对", task: "review-authority", context: "explicit-team-handoff-318" },
            ],
    });
  if (res.destroyed) return;
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(
    `data: ${JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`,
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
  for (const [id, name, avatarId] of [
    ["writer", "研究助手", "ada"],
    ["reviewer", "审阅助手", "pearl"],
  ]) {
    const saved = await action({
      type: "save-assistant",
      input: {
        id: `asst_${id}`,
        expectedRevision: null,
        archived: false,
        definition: {
          name,
          avatarId,
          description: "",
          identity: "frozen-team-identity",
          workingRules: "Use only explicit handoffs.",
          access: "workspace",
        },
      },
    });
    assert.equal(saved.actionResult.ok, true, JSON.stringify(saved));
  }
  const created = await action({
    type: "create-team-conversation",
    input: {
      mode: "discussion",
      title: "设计协作",
      members: [
        { assistantId: "asst_writer", expectedRevision: 1 },
        { assistantId: "asst_reviewer", expectedRevision: 1 },
      ],
      idempotencyKey: "team-child-proof",
    },
  });
  assert.equal(created.actionResult.ok, true, JSON.stringify(created));
  const snapshot = created.actionResult.snapshot;
  const groupId = snapshot.team.conversationId;
  const member = snapshot.team.page.participants.find((m) => m.assistant?.id === "asst_writer");
  assert(member);
  const initialRoster = snapshot.team.page.participants;
  await page.reload();
  async function submit(text, key) {
    const result = await action({
      type: "submit-team-round",
      input: {
        conversationId: groupId,
        text,
        targetParticipantId: member.participantId,
        idempotencyKey: key,
      },
    });
    assert.equal(result.actionResult.ok, true, JSON.stringify(result));
  }
  await submit("private-group-assignment-762：分别审阅布局和权限。", "read");
  const rows = page.locator("[data-ui-child-task]");
  await expect(rows).toHaveCount(2);
  await expect(page.locator('[data-ui-child-task-state="running"]')).toHaveCount(2);
  await expect.poll(() => requests.length).toBe(3);
  await page.getByRole("button", { name: /^(Group details|群组详情)$/ }).click();
  await expect(page.locator('[data-ui-team-participant-state="active"]')).toHaveCount(2);
  await page.getByRole("button", { name: /^(Group details|群组详情)$/ }).click();
  await expect(page.locator("[data-ui-session-row]")).toHaveCount(0);
  for (const request of requests.filter((r) =>
    r.body.messages.some(
      (m) =>
        m.role === "user" &&
        JSON.stringify(m.content).includes("Complete only this delegated read-only task"),
    ),
  )) {
    assert(!JSON.stringify(request.body.messages).includes("private-group-assignment-762"));
    assert(JSON.stringify(request.body.messages).includes("explicit-team-handoff-318"));
    for (const name of [
      "agent_delegate",
      "team_delegate",
      "team_pass",
      "workspace_exec",
      "workspace_apply_changeset",
      "workspace_request_access",
    ])
      assert(!request.body.tools.some((t) => t.function.name === name));
  }
  await capture("running-light-wide.png");
  releaseFirst();
  await expect(page.locator('[data-ui-child-task-state="succeeded"]')).toHaveCount(1);
  await expect(page.locator('[data-ui-child-task-state="running"]')).toHaveCount(1);
  const details = rows.first().locator("details");
  await rows.first().locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(details).toHaveAttribute("open", "");
  await details.evaluate((n) => (n.dataset.proofRetained = "yes"));
  await capture("partial-result-light-wide.png");
  releaseSecond();
  await expect(page.locator('[data-ui-team-round-status="completed"]')).toHaveCount(1);
  await expect(page.locator('[data-ui-child-task-state="succeeded"]')).toHaveCount(2);
  await expect(details).toHaveAttribute("open", "");
  await expect(details).toHaveAttribute("data-proof-retained", "yes");
  await expect(
    page.locator("[data-ui-team-message]").filter({ hasText: "两项审阅均已完成" }),
  ).toHaveCount(1);
  await expect(
    page.locator("[data-ui-team-message]").filter({ hasText: "布局审阅：对齐清晰" }),
  ).toHaveCount(0);
  const completedRequests = requests.length;
  await page.reload();
  await expect(rows).toHaveCount(2);
  assert.equal(requests.length, completedRequests, "Reload must not replay group children");
  const roots = (await readdir(profile, { recursive: true })).filter((p) =>
    p.endsWith(".wanex-task-owner"),
  );
  assert.equal(roots.length, 1);
  const project = join(profile, roots[0], "..");
  rootId = requests[0].body.tools
    .find((t) => t.function.name === "workspace_read_text")
    .function.description.split("Available root IDs: ")[1];
  assert(rootId && !rootId.includes(","));
  await writeFile(join(project, "note.txt"), "BEFORE\n");
  for (const args of [
    ["init"],
    ["config", "user.name", "Wanex Test"],
    ["config", "user.email", "test@wanex.local"],
    ["add", "."],
    ["commit", "-m", "initial"],
  ])
    await promisify(execFile)("git", ["-C", project, ...args]);
  phase = "workspace";
  await submit("private-workspace-assignment-742：隔离修改说明。", "workspace");
  const task = page.locator("[data-ui-team-work]").last().locator("[data-ui-child-task]");
  await expect(task).toHaveCount(1);
  for (let step = 1; step <= 6; step++)
    await expect
      .poll(
        () =>
          requests.filter((r) =>
            r.body.messages.some(
              (m) =>
                m.role === "user" &&
                JSON.stringify(m.content).includes(
                  "Complete only this delegated isolated workspace task",
                ),
            ),
          ).length,
      )
      .toBeGreaterThanOrEqual(step);
  await expect(task).toHaveAttribute("data-ui-child-task-state", "succeeded");
  await expect(page.locator('[data-ui-team-round-status="completed"]')).toHaveCount(2);
  assert.equal(await readFile(join(project, "note.txt"), "utf8"), "BEFORE\n");
  const card = page.locator('[data-ui-team-timeline] [data-ui-workspace-change="proposal"]');
  await expect(card).toHaveCount(1);
  await card.getByRole("button", { name: /^(Review changes|审查更改)$/ }).click();
  const reader = page.locator("[data-ui-results-reader]");
  const review = reader.locator('[data-ui-workspace-change="proposal"]');
  await expect(review.locator('[data-ui-workspace-review-state="ready"]')).toBeVisible();
  await expect(review).toContainText("BEFORE");
  await expect(review).toContainText("AFTER");
  await capture("proposal-review-light-wide.png");
  await review.getByRole("button", { name: /^(Approve|批准)$/ }).click();
  await review.getByRole("button", { name: /^(Apply changes|应用更改)$/ }).click();
  await expect.poll(() => readFile(join(project, "note.txt"), "utf8")).toBe("AFTER\n");
  await review.getByRole("button", { name: /^(Undo|撤销)$/ }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => readFile(join(project, "note.txt"), "utf8")).toBe("BEFORE\n");
  await expect(review.getByRole("button", { name: /^(Reapply|重新应用)$/ })).toBeEnabled();
  await reader.locator('[data-ui-action="close-results"]').click();
  await settings();
  await page.locator('[data-ui-settings-nav="appearance"]').click(); await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click();
  await page.locator('[data-ui-settings-nav="general"]').click();
  await page.locator('[data-ui-select="language"]').click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await closeSettings();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await card.getByRole("button", { name: "Review changes", exact: true }).click();
  await expect(reader).toHaveAttribute("role", "dialog");
  await expect(review.locator('[data-ui-workspace-review-state="ready"]')).toBeVisible();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture("proposal-undone-dark-narrow.png");
  await reader.locator('[data-ui-action="close-results"]').click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  phase = "cancel";
  firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  secondGate = new Promise((resolve) => {
    releaseSecond = resolve;
  });
  await submit("Stop this group delegation.", "cancel");
  await expect(page.locator('[data-ui-child-task-state="running"]')).toHaveCount(2);
  const stopped = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.request().postData()?.includes('"type":"stop-team-round"'),
  );
  await page.getByRole("button", { name: /^(Stop round|停止本轮)$/ }).click();
  const stopReceipt = await (await stopped).json();
  assert.equal(stopReceipt.actionResult.ok, true, JSON.stringify(stopReceipt));
  await expect(page.locator('[data-ui-team-round-status="cancelled"]')).toHaveCount(1);
  await expect(page.locator('[data-ui-child-task-state="cancelled"]')).toHaveCount(2);
  await capture("cancelled-dark-wide.png");
  for (const request of requests.filter((r) =>
    r.body.messages.some(
      (m) =>
        m.role === "user" &&
        JSON.stringify(m.content).includes("Complete only this delegated isolated workspace task"),
    ),
  )) {
    assert(!JSON.stringify(request.body.messages).includes("private-workspace-assignment-742"));
    for (const name of ["workspace_read_text", "workspace_apply_changeset", "workspace_exec"])
      assert(request.body.tools.some((t) => t.function.name === name));
    for (const name of [
      "agent_delegate",
      "team_delegate",
      "team_pass",
      "workspace_request_access",
      "capability_request",
    ])
      assert(!request.body.tools.some((t) => t.function.name === name));
  }
  const totalRequests = requests.length;
  await stop();
  await launch();
  await connect();
  await expect(page.locator('[data-ui-child-task-state="cancelled"]')).toHaveCount(2);
  const historical = page
    .locator("[data-ui-team-message]")
    .filter({ hasText: "修改提案已完成" })
    .locator("[data-ui-historical-execution]");
  await expect(historical).toBeVisible();
  await historical.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(
    historical
      .locator('[data-ui-workspace-change="proposal"]')
      .getByRole("button", { name: "Reapply", exact: true }),
  ).toBeVisible();
  await historical.getByRole("button", { name: "Review changes", exact: true }).click();
  await expect(
    page.locator('[data-ui-results-reader] [data-ui-workspace-review-state="ready"]'),
  ).toBeVisible();
  await page.locator('[data-ui-action="close-results"]').click();
  assert.equal(requests.length, totalRequests, "Restart must not replay group children");
  assert.equal(requests.length, 15);
  assert.equal(requests.filter((r) => r.prediction).length, 0);
  await page.getByRole("button", { name: /^(Group details|群组详情)$/ }).click();
  await expect(page.locator('[data-ui-team-participant-state="active"]')).toHaveCount(
    initialRoster.filter((m) => m.kind === "agent").length,
  );
  await page.getByRole("button", { name: /^(Group details|群组详情)$/ }).click();
  await expect(page.locator("[data-ui-session-row]")).toHaveCount(0);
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
