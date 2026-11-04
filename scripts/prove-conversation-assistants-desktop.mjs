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
await mkdir(join(root, "target/conversation-assistants-proof"), { recursive: true });
const output = await mkdtemp(join(root, "target/conversation-assistants-proof/run-"));
const profile = join(output, "profile"),
  requests = [],
  errors = [],
  responses = [];
const provider = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = JSON.parse(Buffer.concat(chunks).toString());
  const prediction = body.messages?.some((message) =>
    JSON.stringify(message.content).includes("Predict at most one short message"),
  );
  requests.push({ prediction, body });
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(
    `data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content: prediction ? "" : "先确认目标，再分步验证方案。" }, finish_reason: null }] })}\n\n`,
  );
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 800);
    res.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  if (res.destroyed) return;
  res.end(
    `data: ${JSON.stringify({ choices: [{ delta: { content: prediction ? '{"suggestion":"把这个方案整理成可执行的步骤"}' : "完成后检查结果。" }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\ndata: [DONE]\n\n`,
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
  const modelEndpointId = await page
    .locator("[data-ui-model-selector]")
    .getAttribute("data-ui-active-endpoint");
  const definition = {
    name: "审阅助手",
    description: "检查方案中的风险",
    identity: "desktop-reviewer-identity-742",
    workingRules: "Use concrete evidence.",
    access: "read_only",
    avatarId: "ada",
    modelEndpointId,
  };
  const saved = await action({
    type: "save-assistant",
    input: { id: "asst_desktop_reviewer", expectedRevision: null, archived: false, definition },
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const input = page.locator("[data-ui-composer] textarea");
  await expect(page.locator("[data-ui-assistant-selector]")).toContainText(/通用助手|General/);
  await send("直接开始普通对话");
  await expect.poll(() => requests.length).toBe(1);
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute(
    "data-ui-conversation-state",
    "succeeded",
  );
  assert(!JSON.stringify(requests[0].body.messages).includes("desktop-reviewer-identity"));
  await choose("asst_desktop_reviewer");
  await expect(page.locator("[data-ui-assistant-selector]")).toContainText("审阅助手");
  await input.fill("保留选择过程中的草稿");
  await page.locator("[data-ui-assistant-selector]").click();
  const search = page.locator("[data-ui-assistant-popup] input");
  await search.fill("审阅");
  await search.press("Escape");
  await expect(page.locator("[data-ui-assistant-selector]")).toBeFocused();
  await expect(input).toHaveValue("保留选择过程中的草稿");
  await capture("selected-light-wide.png");
  await send("请审阅这个方案");
  await expect.poll(() => requests.length).toBe(2);
  await expect(
    page
      .locator("[data-ui-assistant-response] [data-ui-message-header]")
      .filter({ hasText: "审阅助手" }),
  ).toHaveCount(1);
  assert(JSON.stringify(requests[1].body.messages).includes("desktop-reviewer-identity-742"));
  assert(
    !requests[1].body.tools?.some((tool) =>
      ["workspace_exec", "workspace_apply_changeset", "team_delegate"].includes(tool.function.name),
    ),
  );
  await page.reload();
  await expect(page.locator("[data-ui-assistant-selector]")).toContainText("审阅助手");
  assert.equal(requests.length, 2, "Reload must not execute a turn");
  await settings();
  await page.locator('[data-ui-settings-nav="appearance"]').click(); await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click();
  await page.locator('[data-ui-settings-nav="general"]').click();
  await page.locator('[data-ui-select="language"]').click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await closeSettings();
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute("lang", "en");
  await capture("selected-dark-wide.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await capture("selected-dark-narrow.png");
  assert(
    await page.locator("[data-ui-composer]").evaluate((element) => {
      const r = element.getBoundingClientRect();
      return (
        r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth
      );
    }),
  );
  await page.locator("[data-ui-assistant-selector]").click();
  await expect(page.locator("[data-ui-assistant-popup] input")).toBeFocused();
  await expect(page.locator('[data-ui-assistant-option="asst_desktop_reviewer"]')).toBeVisible();
  await capture("picker-dark-narrow.png");
  await page.locator('[data-ui-assistant-option="default"]').click();
  await expect(page.locator("[data-ui-assistant-selector]")).toContainText("General");
  await send("Continue with the general assistant");
  await expect.poll(() => requests.length).toBe(3);
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute(
    "data-ui-conversation-state",
    "succeeded",
  );
  assert(!JSON.stringify(requests[2].body.messages).includes("desktop-reviewer-identity"));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Open settings", exact: true }).click();
  await page.locator('[data-ui-settings-nav="assistants"]').click();
  await page.locator('[data-ui-assistant-open="asst_desktop_reviewer"]').click();
  await page.locator('[data-ui-action="assistant-start-conversation"]').click();
  await expect(page.locator("[data-ui-settings-panel]")).toHaveCount(0);
  await expect(page.locator("[data-ui-assistant-selector]")).toContainText("审阅助手");
  await expect(input).toHaveValue("");
  await send("从助手详情开始新对话");
  await expect.poll(() => requests.length).toBe(4);
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute(
    "data-ui-conversation-state",
    "succeeded",
  );
  await capture("from-assistant-settings.png");
  await stop();
  await launch();
  await connect();
  await expect(page.locator("[data-ui-assistant-selector]")).toContainText("审阅助手");
  assert.equal(requests.length, 4, "Restart must not replay inference");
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
