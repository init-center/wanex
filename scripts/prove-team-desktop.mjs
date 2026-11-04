#!/usr/bin/env node
import { prepareAcceptancePage } from "../apps/desktop/acceptance/session.mjs";
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const { chromium, expect } = createRequire(join(root, "apps/desktop/package.json"))(
  "@playwright/test",
);
await mkdir(join(root, "target/team-desktop-proof"), { recursive: true });
const output = await mkdtemp(join(root, "target/team-desktop-proof/run-"));
const profile = join(output, "profile"),
  requests = [],
  errors = [],
  snapshots = [];
let hold = true,
  release;
const provider = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = JSON.parse(Buffer.concat(chunks).toString());
  requests.push(body);
  if (
    JSON.stringify(
      body.messages.filter((message) => message.role === "user").at(-1)?.content,
    ).includes("Fail this member")
  ) {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        error: { message: "Controlled fixture failure", type: "invalid_request_error" },
      }),
    );
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  const write = (delta) =>
    res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }] })}\n\n`);
  if (
    JSON.stringify(
      body.messages.filter((message) => message.role === "user").at(-1)?.content,
    ).includes("Check an explicit folder") &&
    !body.messages.some((message) => message.tool_call_id === "call_folder")
  ) {
    write({
      tool_calls: [
        {
          index: 0,
          id: "call_folder",
          type: "function",
          function: {
            name: "workspace_request_access",
            arguments: JSON.stringify({
              path: output,
              effects: ["read"],
              scope: "session",
              reason: "Read the test folder",
            }),
          },
        },
      ],
    });
    res.end(
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}\n\ndata: [DONE]\n\n`,
    );
    return;
  }
  const delegate = body.tools?.find((tool) => tool.function.name === "team_delegate");
  if (
    delegate &&
    JSON.stringify(
      body.messages.filter((message) => message.role === "user").at(-1)?.content,
    ).includes("Review this architecture.") &&
    !body.messages.some((message) => message.tool_call_id === "call_review")
  ) {
    write({
      tool_calls: [
        {
          index: 0,
          id: "call_review",
          type: "function",
          function: {
            name: "team_delegate",
            arguments: JSON.stringify({
              tasks: [
                {
                  key: "review",
                  targetParticipantId:
                    delegate.function.parameters.properties.tasks.items.properties
                      .targetParticipantId.enum[0],
                  prompt: "Review the design, then report your findings.",
                },
              ],
            }),
          },
        },
      ],
    });
    res.end(
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}\n\ndata: [DONE]\n\n`,
    );
    return;
  }
  write({ role: "assistant", content: "Reviewing the shared proposal. " });
  if (hold)
    await new Promise((resolve) => {
      release = resolve;
      res.once("close", resolve);
      setTimeout(resolve, 20000).unref();
    });
  else await new Promise((resolve) => setTimeout(resolve, 1200));
  if (!res.destroyed)
    res.end(
      `data: ${JSON.stringify({ choices: [{ delta: { content: "Group review complete." }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
    );
});
await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
const port = provider.address().port;
let child = spawn(process.execPath, [join(root, "apps/desktop/scripts/dev.mjs")], {
  cwd: root,
  env: {
    ...process.env,
    WANEX_DESKTOP_DEV_PORT: "0",
    WANEX_DESKTOP_DEV_USER_DATA: profile,
    WANEX_DESKTOP_ACCEPTANCE_MODE: "background", WANEX_DESKTOP_DEV_INSPECT: "1",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let stdout = "",
  stderr = "",
  browser,
  page,
  passed = false;
child.stdout.on("data", (data) => {
  stdout += data;
});
child.stderr.on("data", (data) => {
  stderr += data;
});
let exited = new Promise((resolve) =>
  child.once("exit", (code, signal) => resolve({ code, signal })),
);
const previousOwned = new Set();
const stop = () => {
  child.kill("SIGTERM");
  release?.();
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  await expect
    .poll(() => stdout.includes("Wanex desktop development:"), { timeout: 60000 })
    .toBe(true);
  const debugPort = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  page = browser.contexts()[0].pages()[0]; await prepareAcceptancePage(page);
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /same key|unique.*key/iu.test(message.text()))
      errors.push(message.text());
  });
  page.on("response", async (response) => {
    if (!response.url().includes("/request")) return;
    try {
      const body = await response.json();
      if (body.snapshot)
        snapshots.push({
          at: Date.now(),
          operation: body.operation,
          cursor: body.snapshot.eventCursor,
          events: body.snapshot.events,
          work: body.snapshot.team?.work?.map((item) => ({
            id: item.conversation.operationId,
            state: item.conversation.state,
            approvals: item.conversation.operation?.approvals?.items.length,
          })),
          rounds: body.snapshot.team?.page?.rounds,
        });
    } catch {}
  });
  await expect(page.locator("[data-ui-assistant-shell]")).toBeVisible();
  // Model setup is a text action, separate from model identity and permission icons.
  await expect(page.locator("[data-ui-settings-panel]")).toHaveCount(0);
  await page.getByRole("button", { name: /^(Open settings|打开设置)$/i }).click();
  const settings = page.locator("[data-ui-settings-panel]");
  await expect(settings).toHaveAttribute("data-ui-settings-section", "general");
  await expect(page.locator('[data-ui-settings-nav="models"]')).toBeVisible();
  await expect(page.locator('[data-ui-settings-nav="connections"]')).toBeVisible();
  await page.locator('[data-ui-settings-nav="appearance"]').click();
  await capture("no-model-settings-wide.png");
  await page.locator('[data-ui-action="close-settings"]').click();
  await page.getByRole("button", { name: /^(Open settings|打开设置)$/i }).click();
  await expect(settings).toHaveAttribute("data-ui-settings-section", "appearance");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('[data-ui-settings-nav="appearance"]')).toBeVisible();
  await capture("no-model-settings-narrow.png");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('[data-ui-action="close-settings"]').click();
  const connectModel = page.getByRole("button", { name: /^(Connect a model|连接模型)$/ });
  await expect(connectModel).toBeVisible();
  await expect(connectModel.locator("svg")).toHaveCount(0);
  await capture("connect-model-text.png");
  await checkPermissionModes();
  await connectModel.click();
  await expect(settings).toHaveAttribute("data-ui-settings-section", "models");
  await expect(page.locator('[data-ui-settings-nav="appearance"]')).toBeVisible();
  await expect(page.locator("[data-ui-provider-form]")).toBeVisible();
  await capture("no-model-explicit-setup.png");
  assert.equal(requests.length, 0, "Opening model setup sends no inference");
  // Controlled trusted picker; the native OS dialog is not automated by this proof.
  const pickedProject = JSON.parse(
    (
      await promisify(execFile)(
        "pnpm",
        ["exec", "vpx", join(root, "scripts/prove-team-project-fixture.ts"), output],
        { cwd: root },
      )
    ).stdout.trim(),
  );
  assert.equal(pickedProject.kind, "assistant.project-picked");
  // Fixture preparation through the same authenticated management route as Settings.
  const setup = await page.evaluate(async (baseUrl) => {
    const config = document.querySelector("script[data-app-client]").dataset;
    return await (
      await fetch(config.providerManagementPath, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-wanex-host-session": config.hostSessionToken,
        },
        body: JSON.stringify({
          presetId: "openai-compatible",
          baseUrl,
          conversationModelId: "team-desktop-model",
          conversationFeatures: ["tool_calling"],
          conversationReasoning: {
            kind: "openai-effort",
            options: [
              { id: "low", value: "low" },
              { id: "high", value: "high" },
            ],
          },
          credential: "local-only-test",
          makeConversationActive: true,
        }),
      })
    ).json();
  }, `http://127.0.0.1:${port}/v1`);
  assert.equal(setup.ok, true, JSON.stringify(setup));
  await page.reload();
  const close = page.locator('[data-ui-action="close-settings"]');
  if (await close.isVisible()) await close.click();
  // Empty state and the exact nested editor surfaces from the user report.
  await page.getByRole("button", { name: /^(New group|新建群组)$/ }).click();
  const emptyGroup = page.locator("[data-ui-team-create-dialog]");
  await expect(emptyGroup.locator('[data-ui-action="new-group-assistant"]')).toBeEnabled();
  await expect(emptyGroup.locator("[data-ui-team-member-picker]")).toHaveCount(0);
  await assertEditorSurface(emptyGroup);
  await capture("empty-group-light.png");
  await emptyGroup.locator('[data-ui-action="new-group-assistant"]').click();
  await expect(
    emptyGroup.getByRole("button", { name: /^(Back to group|返回群组)$/ }),
  ).toBeVisible();
  await emptyGroup.locator("#assistant-tab-capabilities").click();
  const readSwitch = emptyGroup.locator('[data-ui-assistant-tool="workspaceRead"]');
  await readSwitch.focus();
  await page.keyboard.press("Space");
  await expect(readSwitch).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(readSwitch).toBeChecked();
  await assertEditorSurface(emptyGroup);
  await assertNativeScrollbar(emptyGroup);
  await capture("inline-capabilities-light.png");
  await emptyGroup.locator("#assistant-tab-config").click();
  await capture("inline-profile-light.png");
  await emptyGroup
    .locator('[data-ui-action="save-assistant"]')
    .locator("..")
    .getByRole("button", { name: /^(Cancel|取消)$/, exact: true })
    .click();
  await expect(emptyGroup.locator('[data-ui-action="new-group-assistant"]')).toBeVisible();
  await emptyGroup.locator(":scope>button").click();
  // Keep the production locale. Labels use both supported languages.
  await page.getByRole("button", { name: /^(Open settings|打开设置)$/i }).click();
  await expect(page.locator('[data-ui-settings-nav="models"] [data-ui-icon="Atom"]')).toBeVisible();
  await page.locator('[data-ui-settings-nav="models"]').click();
  await expect(page.locator('[data-ui-provider-mark="custom"]').first()).toHaveAttribute(
    "data-ui-icon",
    "ProviderEndpoint",
  );
  await capture("model-settings-icons.png");
  await expect(
    page.locator('[data-ui-settings-nav="assistants"] [data-ui-icon="Assistant"]'),
  ).toHaveAttribute("data-ui-icon-source", "wanex");
  await page.locator('[data-ui-settings-nav="assistants"]').click();
  await page.locator('[data-ui-action="new-assistant"]').click();
  await page.locator('input[name="assistantName"]').fill("Coordinator");
  await chooseAvatar("leonardo");
  await expect(page.locator('input[name="assistantName"]')).toHaveValue("Coordinator");
  await page
    .locator("[data-ui-assistant-settings] textarea")
    .first()
    .fill("Evaluate the proposal and report concise findings.");
  const rules = page.locator("#assistant-rules");
  await rules.fill("Preserve original rules.");
  await page
    .locator('[data-ui-assistant-settings] input[type="file"]')
    .setInputFiles({
      name: "AGENTS.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("Imported review rules."),
    });
  await expect(rules).toHaveValue("Imported review rules.");
  const undoImport = page.getByRole("button", { name: /^(Undo|撤销)$/, exact: true });
  await expect(undoImport).toBeVisible();
  await undoImport.click();
  await expect(rules).toHaveValue("Preserve original rules.");
  await expect(undoImport).toHaveCount(0);
  await page
    .locator('[data-ui-assistant-settings] input[type="file"]')
    .setInputFiles({
      name: "AGENTS.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("Second import"),
    });
  await rules.fill("Preserve original rules.");
  await expect(undoImport).toHaveCount(0);
  const ruleButtons = page
    .locator("[data-ui-assistant-settings] button")
    .filter({ has: page.locator('[data-ui-icon="FileImport"], [data-ui-icon="FileExport"]') });
  await expect(ruleButtons).toHaveCount(2);
  for (const button of await ruleButtons.all())
    assert(
      await button.evaluate(
        (node) =>
          ["flex", "inline-flex"].includes(getComputedStyle(node).display) &&
          getComputedStyle(node).alignItems === "center",
      ),
    );
  // Follow-default clears model-scoped reasoning; the selected override must
  // later reach the controlled Provider, beyond merely saving form state.
  await page.getByRole("combobox", { name: /^(Default model|默认模型)$/ }).click();
  await page.getByRole("option", { name: "team-desktop-model", exact: true }).click();
  await page.locator("#assistant-tab-capabilities").click();
  await page.getByRole("combobox", { name: /^(Thinking strength|思考强度)$/ }).click();
  await page.getByRole("option", { name: "high", exact: true }).click();
  await page.locator("#assistant-tab-config").click();
  await page.getByRole("combobox", { name: /^(Default model|默认模型)$/ }).click();
  await page.getByRole("option", { name: /^(Use the current default|使用当前默认模型)$/ }).click();
  await page.locator('[data-ui-action="save-assistant"]').click();
  await expect(page.locator('[data-ui-action="save-assistant"]')).toBeDisabled();
  await expect(page.locator("[data-ui-assistant-settings]")).toHaveAttribute("aria-busy", "false");
  await page.getByRole("combobox", { name: /^(Default model|默认模型)$/ }).click();
  await page.getByRole("option", { name: "team-desktop-model", exact: true }).click();
  await page.locator("#assistant-tab-capabilities").click();
  await page.getByRole("combobox", { name: /^(Thinking strength|思考强度)$/ }).click();
  await page.getByRole("option", { name: "high", exact: true }).click();
  await capture("assistant-capabilities-light.png");
  await page.locator("#assistant-tab-config").click();
  await page.locator('[data-ui-action="save-assistant"]').click();
  await expect(page.locator('[data-ui-action="save-assistant"]')).toBeDisabled();
  await expect(page.locator("[data-ui-assistant-settings]")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("tab", { name: /^(Memory|记忆)$/ })).toBeVisible();
  await capture("assistant-profile.png");
  await page.locator('[data-ui-action="close-settings"]').first().click();
  await page.getByRole("button", { name: /^(New group|新建群组)$/ }).click();
  const dialog = page.locator("[data-ui-team-create-dialog]");
  await dialog.locator("form>label input").fill("Architecture team");
  const firstCheckbox = dialog.locator('input[type="checkbox"]').first();
  await firstCheckbox.focus();
  await page.keyboard.press("Space");
  await expect(firstCheckbox).toBeChecked();
  assert.equal(await firstCheckbox.evaluate((node) => getComputedStyle(node).borderRadius), "5px");
  assert.equal(await firstCheckbox.evaluate((node) => getComputedStyle(node).appearance), "none");
  await page.emulateMedia({ forcedColors: "active" });
  assert.equal(await firstCheckbox.evaluate((node) => getComputedStyle(node).appearance), "auto");
  await page.emulateMedia({ forcedColors: "none" });
  await dialog.locator('[data-ui-action="new-group-assistant"]').click();
  await dialog.locator('input[name="assistantName"]').fill("Reviewer");
  await chooseAvatar("ada");
  await expect(dialog.locator('input[name="assistantName"]')).toHaveValue("Reviewer");
  await dialog
    .locator("[data-ui-assistant-settings] textarea")
    .first()
    .fill("Review independently, inspect only, and report evidence.");
  await dialog.locator("#assistant-tab-capabilities").click();
  await dialog.locator('[data-ui-assistant-tool="workspaceWrite"]').uncheck();
  await dialog.locator('[data-ui-assistant-tool="workspaceExecute"]').uncheck();
  await dialog.locator('[data-ui-action="save-assistant"]').click();
  await expect(dialog.locator("form>label input")).toHaveValue("Architecture team");
  await expect(dialog.locator('input[type="checkbox"]:checked')).toHaveCount(2);
  await expect(dialog.locator("[data-ui-team-mode]")).toBeVisible();
  await dialog.getByRole("button", { name: /^(Coordinated|协作)$/ }).click();
  await expect(dialog.locator("[data-ui-member-count]")).toContainText("2 / 8");
  await expect(dialog.locator("[data-ui-team-mode]").locator("details")).toHaveCount(0);
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(
      dialog.getByRole("button", { name: /^(Coordinated|协作)$/, exact: true }),
    ).toBeInViewport();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture(`create-group-${width}.png`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await capture("create-group.png");
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  const memberForm = page.locator("[data-ui-team-member-form]");
  await expect(memberForm).toBeHidden();
  await page.locator('[data-ui-add-team-member]').click();
  await expect(memberForm).toBeVisible();
  await expect(page.locator('[data-ui-add-team-member] [data-ui-icon="Plus"]')).toBeVisible();
  await expect(memberForm).toContainText(/All available assistants are already in this group|可用助手都已加入本群/);
  await expect(memberForm.locator('[data-ui-manage-assistants]')).toBeVisible();
  await expect(memberForm.locator('[role="combobox"], button[type="submit"]')).toHaveCount(0);
  await memberForm.locator('[data-ui-cancel-member]').click();
  await expect(page.locator('[data-ui-add-team-member]')).toBeFocused();
  await expect(
    page.locator('[data-ui-team-composer] button[type="submit"] [data-ui-icon="ArrowUp"]'),
  ).toHaveAttribute("width", "18");
  await expect(page.locator('[data-ui-select="agentSessionId"]')).toHaveCount(0);
  await expect(page.locator('[data-ui-team-participant-state="active"]')).toHaveCount(2);
  await expect(page.locator('[data-ui-team-context] [data-ui-icon="Coordination"]')).toBeVisible();
  await expect(page.locator('[data-ui-icon="Crown"]')).toHaveCount(0);
  const coordinatorStatus = page.locator('li[data-ui-team-coordinator="true"]');
  await expect(coordinatorStatus.locator('[data-ui-avatar="leonardo"]')).toBeVisible();
  await expect(
    page.locator('[data-ui-team-participant-state="active"] [data-ui-avatar="ada"]'),
  ).toBeVisible();
  await participantActions("Coordinator").click();
  const currentMemberMenu = page.locator('[data-ui-participant-menu][data-state="open"]');
  await expect(currentMemberMenu.getByRole("menuitem")).toHaveCount(2);
  for (const item of await currentMemberMenu.getByRole("menuitem").all())
    await expect(item).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(participantActions("Coordinator")).toBeFocused();
  await participantActions("Reviewer").focus();
  await page.keyboard.press("Enter");
  await expect(currentMemberMenu.getByRole("menuitem").first()).toBeFocused();
  await capture("group-member-menu-light.png");
  await page.keyboard.press("Enter");
  await expect(coordinatorStatus.locator("strong")).toHaveText("Reviewer");
  await expect(participantActions("Reviewer")).toBeFocused();
  // Restore the fixture coordinator before its controlled delegation journey.
  await participantActions("Coordinator").click();
  await currentMemberMenu
    .getByRole("menuitem", { name: /^(Make coordinator|设为协调者)$/ })
    .click();
  await expect(coordinatorStatus.locator("strong")).toHaveText("Coordinator");
  await participantActions("Reviewer").click();
  await currentMemberMenu.getByRole("menuitem", { name: /^(Mute member|禁言成员)$/ }).click();
  await expect(page.locator('[data-ui-team-participant-state="muted"]')).toHaveCount(1);
  await participantActions("Reviewer").click();
  await expect(currentMemberMenu.getByRole("menuitem")).toHaveCount(2);
  await currentMemberMenu.getByRole("menuitem", { name: /^(Reactivate member|重新启用)$/ }).click();
  await expect(page.locator('[data-ui-team-participant-state="active"]')).toHaveCount(2);
  assert.equal(requests.length, 0, "Member management sends no inference");
  const projectPanel = page.locator("[data-ui-group-project]");
  await projectPanel
    .getByRole("button", { name: /^(Link working directory|关联工作目录)$/ })
    .click();
  await projectPanel.getByRole("combobox").click();
  await page.getByRole("option", { name: pickedProject.project.displayPath, exact: true }).click();
  await projectPanel.getByRole("button", { name: /^(Link project|关联项目)$/ }).click();
  await expect(projectPanel).toContainText(pickedProject.project.displayPath);
  await page.locator('[data-ui-action="open-team-sources"]').click();
  const sources = page
    .locator('[role="alertdialog"]')
    .filter({ hasText: /Group sources|群组资料/ })
    .last();
  await expect(sources).toBeVisible();
  const projectTab = sources.getByRole("tab", { name: /^(Project knowledge|项目知识)$/ });
  await expect(projectTab).toBeEnabled();
  await projectTab.click();
  await expect(sources.locator('[data-ui-team-source-tab="project"]')).toBeVisible();
  const knowledge = sources.locator('[data-ui-memory-scope="project"]');
  const addProjectMemory = knowledge.getByRole("button", { name: /^(Add memory|添加记忆)$/ });
  await expect(addProjectMemory).toBeEnabled();
  await addProjectMemory.click();
  await knowledge.locator("textarea").fill("PROJECT-88: architecture design review uses the shared directory.");
  await knowledge.locator('button[type="submit"]').click();
  await expect(knowledge.locator("[data-ui-memory-record]")).toContainText("PROJECT-88");
  await capture("project-knowledge.png");
  await expect(page.locator("[data-ui-memory-scope]")).toHaveAttribute("aria-busy", "false");
  await page.getByRole("tab", { name: /^(Conclusions|Group conclusions|结论|群组结论)$/ }).click();
  const memory = page
    .locator('[role="alertdialog"]')
    .filter({ hasText: /Group sources|群组资料/ })
    .last()
    .locator('[data-ui-memory-scope="group"]');
  const addGroupMemory = memory.getByRole("button", { name: /^(Add memory|添加记忆)$/ });
  await expect(addGroupMemory).toBeEnabled();
  await addGroupMemory.click();
  await memory
    .locator("textarea")
    .fill("Group evidence: REVIEW-42 is the agreed acceptance target.");
  await memory.locator('button[type="submit"]').click();
  await expect(memory.locator("[data-ui-memory-record]")).toContainText("REVIEW-42");
  await capture("group-memory.png");
  await memory.getByRole("button", { name: /^(Edit|编辑)$/, exact: true }).click();
  await memory.locator("textarea").fill("UNSAVED: preserve until explicit discard.");
  await sources.getByRole("tab", { name: /^(Sources|资料)$/ }).click();
  const discardMemory = page
    .getByRole("alertdialog")
    .filter({ hasText: /Discard this memory draft|放弃这份记忆草稿/ })
    .last();
  await expect(discardMemory).toBeVisible();
  await expect(memory.locator("textarea")).toHaveValue("UNSAVED: preserve until explicit discard.");
  await page.keyboard.press("Escape");
  await expect(discardMemory).toHaveCount(0);
  await expect(memory.locator("textarea")).toHaveValue("UNSAVED: preserve until explicit discard.");
  await sources.locator('button[aria-label^="Close"], button[aria-label^="关闭"]').click();
  await expect(discardMemory).toBeVisible();
  await discardMemory.getByRole("button", { name: /^(Keep editing|继续编辑)$/ }).click();
  await sources.getByRole("tab", { name: /^(Sources|资料)$/ }).click();
  await discardMemory.getByRole("button", { name: /^(Discard changes|放弃更改)$/ }).click();
  const sourceTab = sources.getByRole("tab", { name: /^(Sources|资料)$/ });
  await expect(sourceTab).toHaveAttribute("aria-selected", "true");
  await sourceTab.focus();
  await page.keyboard.press("ArrowRight");
  const conclusionsTab = sources.getByRole("tab", { name: /^(Conclusions|群组结论)$/ });
  await expect(conclusionsTab).toBeFocused();
  await expect(sourceTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(conclusionsTab).toHaveAttribute("aria-selected", "true");

  await expect(page.locator("[data-ui-memory-scope]")).toHaveAttribute("aria-busy", "false");
  await sources.locator('button[aria-label^="Close"], button[aria-label^="关闭"]').click();
  await expect(page.locator("[data-ui-memory-scope]")).toHaveCount(0);
  await page.getByRole("button", { name: /^(Close group details|关闭群组详情)$/ }).click();
  const sidebarGroup = page.locator("[data-ui-team-row]").filter({ hasText: "Architecture team" });
  await expect(sidebarGroup.locator("[data-ui-team-portraits] [data-ui-avatar]")).toHaveCount(2);
  await expect(sidebarGroup).toContainText(/Coordinated|协作/);
  const composer = page.locator("[data-ui-team-composer] textarea");
  assert.equal(await composer.evaluate((node) => getComputedStyle(node).resize), "none");
  const shortHeight = await composer.evaluate((node) => node.getBoundingClientRect().height);
  await composer.fill(Array.from({ length: 12 }, (_, i) => `Line ${i}`).join("\n"));
  const tallHeight = await composer.evaluate((node) => node.getBoundingClientRect().height);
  assert(tallHeight > shortHeight && tallHeight <= 180);
  await composer.fill("");
  assert.equal(await composer.evaluate((node) => node.getBoundingClientRect().height), shortHeight);
  await composer.fill("Review this architecture.");
  await page.locator('[data-ui-team-composer] button[type="submit"]').click();
  await expect(page.locator("[data-ui-team-work]").first()).toBeVisible();
  await expect(page.locator("[data-ui-team-work] [data-ui-conversation-timeline]")).toHaveCount(0);
  await expect(
    page
      .locator("[data-ui-team-work]")
      .filter({ hasText: "Reviewing the shared proposal." })
      .first(),
  ).toBeVisible();
  const reviewerStream = page
    .locator("[data-ui-team-work]")
    .filter({ hasText: "Reviewer" })
    .locator("[data-ui-transient-assistant]");
  await reviewerStream.scrollIntoViewIfNeeded();
  await expect(reviewerStream).toBeInViewport();
  const workingAvatar = reviewerStream.locator("xpath=..").locator("header [data-ui-avatar]");
  await expect(workingAvatar).toHaveAttribute("data-ui-avatar-motion", "working");
  await workingAvatar.scrollIntoViewIfNeeded();
  await expect(workingAvatar).not.toHaveAttribute("data-ui-avatar-paused", "");
  assert(
    await workingAvatar.evaluate((node) =>
      node.getAnimations({ subtree: true }).some((animation) => animation.playState === "running"),
    ),
    "Current member's avatar animates in Electron",
  );
  await capture("group-streaming.png");
  release?.();
  hold = false;
  await expect(page.locator('[data-ui-team-round-status="completed"]')).toBeVisible();
  await expect(
    page.locator("[data-ui-team-message]").filter({ hasText: "Group review complete." }),
  ).toHaveCount(1);
  await composer.fill("Keep the next group question");
  await capture("group-desktop.png");
  await page.getByRole("button", { name: /^(New conversation|新对话)$/ }).click();
  await expect(page.locator("[data-ui-team-composer]")).toHaveCount(0);
  await page.getByRole("button", { name: /Architecture team/ }).click();
  await expect(page.locator("[data-ui-team-composer] textarea")).toHaveValue(
    "Keep the next group question",
  );
  await page.reload();
  await expect(
    page.locator("[data-ui-team-message]").filter({ hasText: "Group review complete." }),
  ).toHaveCount(1);
  assert.equal(requests.length, 3);
  assert.equal(
    requests[0].reasoning_effort,
    "high",
    "Assistant reasoning override reaches the Provider request",
  );
  const restrictedReviewer = requests.find((request) =>
    JSON.stringify(request.messages).includes("Review the design, then report your findings."),
  );
  assert(restrictedReviewer, "The delegated reviewer request was sent");
  assert(
    !restrictedReviewer.tools?.some((tool) => tool.function.name === "workspace_apply_changeset"),
    "Reviewer workspace write preference is enforced",
  );
  assert(
    !restrictedReviewer.tools?.some((tool) => tool.function.name === "workspace_exec"),
    "Reviewer workspace execute preference is enforced",
  );
  assert(requests.every((request) => JSON.stringify(request.messages).includes("PROJECT-88")));
  assert(
    requests.every((request) => JSON.stringify(request.messages).includes("REVIEW-42")),
    "Each participating assistant receives the confirmed group memory",
  );
  await page.locator("[data-ui-used-memory] summary").first().click();
  await expect(page.locator("[data-ui-used-memory]").first()).toContainText("REVIEW-42");
  await editGroupMemory("Group evidence: REVIEW-43 replaces the earlier acceptance target.");
  hold = true;
  await page.locator("[data-ui-team-composer] textarea").fill("Stop this review midway.");
  await page.locator('[data-ui-team-composer] button[type="submit"]').click();
  await expect.poll(() => requests.length).toBe(4);
  assert(JSON.stringify(requests.at(-1).messages).includes("REVIEW-43"));
  assert(!JSON.stringify(requests.at(-1).messages).includes("REVIEW-42"));
  await expect(
    page
      .locator("[data-ui-team-work]")
      .filter({ hasText: "Reviewing the shared proposal." })
      .first(),
  ).toBeVisible();
  await page.getByRole("button", { name: /^(Stop round|停止本轮)$/ }).click();
  await expect(page.locator('[data-ui-team-round-status="cancelled"]')).toBeVisible();
  release?.();
  await capture("group-stopped.png");
  hold = false;
  await page
    .locator("[data-ui-team-composer] textarea")
    .fill("Check an explicit folder with my approval.");
  await page.locator('[data-ui-team-composer] button[type="submit"]').click();
  const approval = page.locator("[data-ui-team-work] [data-ui-approval]");
  await expect(approval).toBeVisible();
  await expect(approval.locator("xpath=..").locator("header [data-ui-avatar]")).toHaveAttribute(
    "data-ui-avatar-motion",
    "static",
  );
  await capture("group-approval.png");
  await approval.locator('[data-ui-approval-decision="approve_once"]').click();
  await expect(approval).toHaveCount(0);
  await expect(page.locator('[data-ui-team-round-status="completed"]')).toHaveCount(2);
  assert.equal(requests.length, 6);
  await editGroupMemory(undefined);
  await page
    .locator("[data-ui-team-composer] textarea")
    .fill("Fail this member with a controlled provider error.");
  await page.locator('[data-ui-team-composer] button[type="submit"]').click();
  await expect(page.locator('[data-ui-team-round-status="failed"]')).toBeVisible();
  await expect(page.locator('[data-ui-team-work][data-ui-member-state="failed"]')).toBeVisible();
  await expect(page.locator("[data-ui-team-work] [data-ui-conversation-failure]")).toBeVisible();
  await capture("group-failure.png");
  assert.equal(requests.length, 7);
  assert(!JSON.stringify(requests.at(-1).messages).includes("REVIEW-43"));
  assert(!JSON.stringify(requests.at(-1).messages).includes("REVIEW-42"));
  await page.getByRole("button", { name: /^(Open settings|打开设置)$/i }).click();
  await page.locator('[data-ui-settings-nav="appearance"]').click();
  await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click();
  await page.locator('[data-ui-settings-nav="general"]').click();
  await expect(page.locator('[data-ui-select="language"]')).toBeEnabled();
  await page.locator('[data-ui-select="language"]').click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await expect(page.getByRole("button", { name: "General", exact: true })).toBeVisible();
  await page.locator('[data-ui-action="close-settings"]').click();
  await expect(page.getByRole("heading", { name: "Architecture team", exact: true })).toBeVisible();
  await capture("group-dark-en.png");
  // Actual Electron renderer at narrow dimensions; this is not a browser-only substitute.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("[data-ui-session-drawer]")).toBeHidden();
  await expect
    .poll(() =>
      page.locator("[data-ui-team-composer]").evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= window.innerWidth;
      }),
    )
    .toBe(true);
  const groupDetails = page.getByRole("button", { name: "Group details", exact: true });
  await groupDetails.click();
  const narrowPanel = page.locator('[data-ui-team-context][role="dialog"]');
  await expect(narrowPanel).toBeVisible();
  await expect(page.locator("[data-ui-team-main]")).toHaveAttribute("inert", "");
  await expect(narrowPanel.locator('[data-ui-action="team-context-close"]')).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  assert(await narrowPanel.evaluate((el) => el.contains(document.activeElement)));
  await page.keyboard.press("Tab");
  await expect(narrowPanel.locator('[data-ui-action="team-context-close"]')).toBeFocused();
  await capture("group-narrow-panel.png");
  await participantActions("Reviewer").focus();
  await page.keyboard.press("Enter");
  await expect(currentMemberMenu).toBeVisible();
  assert(
    await currentMemberMenu.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= window.innerWidth;
    }),
    "Member actions fit the narrow viewport",
  );
  await capture("group-member-menu-narrow.png");
  await page.keyboard.press("Escape");
  await expect(currentMemberMenu).toHaveCount(0);
  await expect(narrowPanel).toBeVisible();
  await expect(participantActions("Reviewer")).toBeFocused();
  await narrowPanel.locator('[data-ui-action="open-team-sources"]').click();
  const narrowSources = page.locator("[data-ui-team-sources]");
  await expect(narrowSources).toBeVisible();
  await expect(
    narrowSources.getByRole("tab", { name: "Project knowledge", exact: true }),
  ).toBeEnabled();
  await expect(narrowSources).toContainText(pickedProject.project.displayPath);
  await expect(narrowSources.locator('button[aria-label="Close memory"]')).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  assert(
    await narrowSources.evaluate((el) => el.contains(document.activeElement)),
    "Nested modal wraps backward keyboard focus",
  );
  await page.keyboard.press("Tab");
  assert(
    await narrowSources.evaluate((el) => el.contains(document.activeElement)),
    "Nested modal keeps keyboard focus",
  );
  assert(
    await narrowSources.evaluate((el) => el.scrollWidth <= el.clientWidth),
    "Sources wrap long paths and author names without horizontal scrolling",
  );
  await capture("group-narrow-sources.png");
  await page.keyboard.press("Escape");
  await expect(narrowSources).toHaveCount(0);
  await expect(narrowPanel).toBeVisible();
  await expect(narrowPanel.locator('[data-ui-action="open-team-sources"]')).toBeFocused();
  await page
    .getByRole("button", { name: "Close group details", exact: true })
    .first()
    .click({ position: { x: 10, y: 60 } });
  await expect(narrowPanel).toHaveCount(0);
  await expect(groupDetails).toBeFocused();
  await groupDetails.click();
  await expect(narrowPanel).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(narrowPanel).toHaveCount(0);
  await expect(groupDetails).toBeFocused();
  await capture("group-narrow.png");
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "New group", exact: true }).click();
  const discussion = page.locator("[data-ui-team-create-dialog]");
  await discussion.locator("form>label input").fill("Discussion review");
  await expect(discussion.locator('input[type="checkbox"]')).toHaveCount(2);
  for (const checkbox of await discussion.locator('input[type="checkbox"]').all())
    await checkbox.check();
  await discussion.locator('button[type="submit"]').click();
  const recipient = page.getByRole("combobox", { name: "Send to", exact: true });
  await recipient.click();
  await expect(
    page.getByRole("option", { name: "Reviewer", exact: true }).locator('[data-ui-avatar="ada"]'),
  ).toBeVisible();
  await page.getByRole("option", { name: "Reviewer", exact: true }).click();
  await page
    .locator("[data-ui-team-composer] textarea")
    .fill("Only the named reviewer should answer.");
  await page.locator('[data-ui-team-composer] button[type="submit"]').click();
  await expect(page.locator('[data-ui-team-round-status="completed"]')).toHaveCount(1);
  assert.equal(requests.length, 8);
  assert(!JSON.stringify(requests.at(-1).messages).includes("PROJECT-88"));
  assert(!JSON.stringify(requests.at(-1).messages).includes("REVIEW-42"));
  assert(!JSON.stringify(requests.at(-1).messages).includes("REVIEW-43"));
  await expect(
    page.locator("[data-ui-team-message]").filter({ hasText: "Group review complete." }),
  ).toHaveCount(1);
  await expect(page.locator('[data-ui-team-message] [data-ui-avatar="ada"]')).toBeVisible();
  assert(
    await page
      .locator("[data-ui-team-message] [data-ui-avatar]")
      .evaluateAll((nodes) =>
        nodes.every(
          (node) =>
            node.dataset.uiAvatarMotion === "static" &&
            node.getAnimations({ subtree: true }).length === 0,
        ),
      ),
    "Historical avatars stay static",
  );
  await capture("discussion-target.png");
  // An explicit appearance update changes current membership, not already published replies.
  await page.getByRole("button", { name: /^Open settings$/i, exact: true }).click();
  await page.locator('[data-ui-settings-nav="assistants"]').click();
  await page.locator("[data-ui-assistant-open]").filter({ hasText: "Reviewer" }).click();
  await chooseAvatar("mona");
  await page.locator('[data-ui-action="save-assistant"]').click();
  await expect(page.locator('[data-ui-action="save-assistant"]')).toBeDisabled();
  await expect(page.locator("[data-ui-assistant-settings]")).toHaveAttribute("aria-busy", "false");
  await page.locator('[data-ui-action="close-settings"]').first().click();
  await expect(page.locator('[data-ui-team-message] [data-ui-avatar="ada"]')).toBeVisible();
  assert(
    await page
      .locator("[data-ui-team-message] [data-ui-avatar]")
      .evaluateAll((nodes) =>
        nodes.every(
          (node) =>
            node.dataset.uiAvatarMotion === "static" &&
            node.getAnimations({ subtree: true }).length === 0,
        ),
      ),
    "Historical avatars stay static",
  );

  const initialRows = (await promisify(execFile)("ps", ["-axo", "pid=,ppid="])).stdout
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  previousOwned.add(child.pid);
  for (let size = 0; size !== previousOwned.size;) {
    size = previousOwned.size;
    for (const [pid, parent] of initialRows) if (previousOwned.has(parent)) previousOwned.add(pid);
  }
  await browser.close();
  stop();
  assert.equal((await exited).code, 0, "Desktop development must shut down without acceptance violations");
  await expect
    .poll(() =>
      [...previousOwned].every((pid) => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      }),
    )
    .toBe(true);
  const restartOffset = stdout.length;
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
  await expect
    .poll(() => stdout.slice(restartOffset).includes("Wanex desktop development:"), {
      timeout: 60000,
    })
    .toBe(true);
  const restartPort = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${restartPort}`);
  page = browser.contexts()[0].pages()[0]; await prepareAcceptancePage(page);
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /same key|unique.*key/iu.test(message.text()))
      errors.push(message.text());
  });
  await expect(page.locator("[data-ui-assistant-shell]")).toBeVisible();
  await page.getByRole("button", { name: /Architecture team/ }).click();
  await expect(
    page.locator("[data-ui-team-message]").filter({ hasText: "Group review complete." }),
  ).toHaveCount(2);
  const historical = page.locator("[data-ui-historical-execution]").first();
  await historical.locator(":scope>summary").click();
  await expect(historical.locator("[data-ui-team-work]")).toBeVisible();
  await historical.locator("[data-ui-used-memory]>summary").click();
  await expect(historical).toContainText("REVIEW-42");
  await expect(historical).toContainText("PROJECT-88");
  await capture("historical-execution.png");
  await expect(page.locator('[data-ui-team-message] [data-ui-avatar="leonardo"]')).toHaveCount(2);
  await page.getByRole("button", { name: /Discussion review/ }).click();
  await expect(page.locator('[data-ui-team-message] [data-ui-avatar="ada"]')).toHaveCount(1);
  await page.getByRole("combobox", { name: "Send to", exact: true }).click();
  await expect(
    page.getByRole("option", { name: "Reviewer", exact: true }).locator('[data-ui-avatar="mona"]'),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await capture("historical-avatar-identity.png");
  await page.getByRole("button", { name: /^Open settings$/i, exact: true }).click();
  await page.locator('[data-ui-settings-nav="assistants"]').click();
  await expect(page.locator("[data-ui-assistant-open]")).toHaveCount(2);
  await expect(
    page
      .locator("[data-ui-assistant-open]")
      .filter({ hasText: "Reviewer" })
      .locator('[data-ui-avatar="mona"]'),
  ).toBeVisible();
  await expect(
    page
      .locator("[data-ui-assistant-open]")
      .filter({ hasText: "Coordinator" })
      .locator('[data-ui-avatar="leonardo"]'),
  ).toBeVisible();
  await page.locator("[data-ui-assistant-open]").filter({ hasText: "Reviewer" }).click();
  await page.getByRole("button", { name: "Archive assistant", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Archive assistant", exact: true })
    .click();
  await expect(page.locator("[data-ui-assistant-settings]>details")).toBeVisible();
  await capture("assistant-restart-archived.png");
  await page.locator('[data-ui-action="close-settings"]').first().click();
  await page.getByRole("button", { name: "New group", exact: true }).click();
  await expect(page.locator('[data-ui-team-create-dialog] input[type="checkbox"]')).toHaveCount(1);
  await page.locator("[data-ui-team-create-dialog]>button").click();
  await expect(page.locator("[data-ui-team-create-dialog]")).toHaveCount(0);
  assert.equal(
    requests.length,
    8,
    "Restart, archive and list management issue no Provider inference",
  );
  await capturePolishStates();
  assert.equal(requests.length, 8, "Visual settings checks issue no Provider inference");
  assert.deepEqual(errors, []);
  passed = true;
} finally {
  if (!passed && page) {
    const snapshot = await page
      .evaluate(async () => {
        const config = document.querySelector("script[data-app-client]").dataset;
        return await (
          await fetch(config.requestPath, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-wanex-host-session": config.hostSessionToken,
            },
            body: JSON.stringify({
              kind: "web.request",
              operation: "refresh",
              requestId: "proof-failure-snapshot",
            }),
          })
        ).json();
      })
      .catch((error) => ({ error: error.message }));
    await writeFile(join(output, "failure-snapshot.json"), JSON.stringify(snapshot, null, 2));
    await page.screenshot({ path: join(output, "failure.png") }).catch(() => {});
    await writeFile(
      join(output, "failure.txt"),
      await page
        .locator("body")
        .innerText()
        .catch(() => ""),
    );
  }
  const processRows = (await promisify(execFile)("ps", ["-axo", "pid=,ppid="])).stdout
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  const owned = new Set([...previousOwned, child.pid]);
  for (let size = 0; size !== owned.size;) {
    size = owned.size;
    for (const [pid, parent] of processRows) if (owned.has(parent)) owned.add(pid);
  }
  await browser?.close();
  stop();
  let timer;
  try {
    await Promise.race([
      exited,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Desktop did not stop")), 15000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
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
  const url = [...stdout.matchAll(/Wanex desktop development: (http:\/\/[^\s]+)/g)].at(-1)?.[1];
  if (url)
    await expect
      .poll(async () => {
        try {
          await fetch(url);
          return false;
        } catch {
          return true;
        }
      })
      .toBe(true);
  provider.closeAllConnections();
  await new Promise((resolve) => provider.close(resolve));
  await writeFile(join(output, "snapshots.json"), JSON.stringify(snapshots, null, 2));
  await writeFile(join(output, "stdout.log"), stdout);
  await writeFile(join(output, "stderr.log"), stderr);
  await writeFile(
    join(output, "result.json"),
    JSON.stringify(
      {
        passed,
        requestCount: requests.length,
        errors,
        ownedProcessesStopped: true,
        projectPicker: "controlled trusted Host picker; native dialog not driven",
      },
      null,
      2,
    ),
  );
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
  console.log(output);
}

async function editGroupMemory(next) {
  await page.getByRole("button", { name: /^(Group details|群组详情)$/ }).click();
  await page.locator('[data-ui-action="open-team-sources"]').click();
  const sources = page
    .locator('[role="alertdialog"]')
    .filter({ hasText: /Group sources|群组资料/ })
    .last();
  await page.getByRole("tab", { name: /^(Conclusions|Group conclusions|结论|群组结论)$/ }).click();
  const panel = sources.locator('[data-ui-memory-scope="group"]');
  if (next !== undefined) {
    await panel.getByRole("button", { name: /^(Edit|编辑)$/, exact: true }).click();
    await panel.locator("textarea").fill(next);
    await panel.locator('button[type="submit"]').click();
    await expect(panel.locator("[data-ui-memory-record]")).toContainText("REVIEW-43");
  } else {
    await panel.getByRole("button", { name: /^(Forget|遗忘)$/, exact: true }).click();
    await page
      .getByRole("alertdialog")
      .last()
      .getByRole("button", { name: /^(Forget|遗忘)$/, exact: true })
      .click();
    await expect(panel.locator("[data-ui-memory-record]")).toHaveCount(0);
  }
  await expect(page.locator("[data-ui-memory-scope]")).toHaveAttribute("aria-busy", "false");
  await sources.locator('button[aria-label^="Close"], button[aria-label^="关闭"]').click();
  await expect(page.locator("[data-ui-memory-scope]")).toHaveCount(0);
  await page.getByRole("button", { name: /^(Close group details|关闭群组详情)$/ }).click();
}

function participantActions(name) {
  return page.getByRole("button", { name: new RegExp(`^(Actions for ${name}|${name}的操作)$`) });
}

async function assertEditorSurface(dialog) {
  const result = await dialog.evaluate((el) => {
    const footer = el.querySelector("[data-ui-form-actions]");
    const field = [...el.querySelectorAll("textarea")].find(
      (node) => node.getClientRects().length > 0,
    );
    const footerBounds = footer.getBoundingClientRect();
    const fieldBounds = field?.getBoundingClientRect();
    return {
      surface: getComputedStyle(el).backgroundColor,
      footer: getComputedStyle(footer).backgroundColor,
      overflowing: el.scrollHeight > el.clientHeight,
      bottomGap: el.getBoundingClientRect().bottom - footerBounds.bottom,
      fieldLeftCoverage: fieldBounds ? fieldBounds.left - footerBounds.left : undefined,
      fieldRightCoverage: fieldBounds ? footerBounds.right - fieldBounds.right : undefined,
    };
  });
  assert.equal(result.footer, result.surface, "Modal actions inherit their own surface");
  if (result.overflowing)
    assert(Math.abs(result.bottomGap) <= 2, "Sticky actions cover the dialog's bottom padding");
  if (result.fieldLeftCoverage !== undefined) {
    assert(
      result.fieldLeftCoverage >= 4 && result.fieldRightCoverage >= 4,
      "Action surface covers field borders and focus outlines on both sides",
    );
  }
}
async function assertNativeScrollbar(owner) {
  const result = await owner.evaluate((el) => ({
    width: getComputedStyle(el, "::-webkit-scrollbar").width,
    border: getComputedStyle(el, "::-webkit-scrollbar-thumb").borderLeftWidth,
    clip: getComputedStyle(el, "::-webkit-scrollbar-thumb").backgroundClip,
    background: getComputedStyle(el, "::-webkit-scrollbar").backgroundColor,
    track: getComputedStyle(el, "::-webkit-scrollbar-track").backgroundColor,
  }));
  assert.deepEqual(
    result,
    {
      width: "12px", border: "3px", clip: "padding-box",
      background: "rgba(0, 0, 0, 0)", track: "rgba(0, 0, 0, 0)",
    },
    "Actual renderer applies the shared scrollbar under CSP",
  );
}
async function assertAssistantTabLayout(dialog) {
  const editor = dialog.locator("[data-ui-assistant-settings]");
  const geometry = () =>
    dialog.evaluate((el) => {
      const root = el.querySelector("[data-ui-assistant-settings]");
      const bounds = (node) => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      };
      const rootBounds = bounds(root);
      return {
        dialog: bounds(el),
        editor: { x: rootBounds.x, y: rootBounds.y, width: rootBounds.width },
        heading: bounds(root.querySelector("h2")),
        tabs: bounds(root.querySelector('[role="tablist"]')),
        actions: bounds(root.querySelector("[data-ui-form-actions]")),
        clientWidth: el.clientWidth,
      };
    });
  const baseline = await geometry();
  const config = editor.locator("#assistant-tab-config");
  const capabilities = editor.locator("#assistant-tab-capabilities");
  await capabilities.click();
  await expect(editor.locator("#assistant-panel-config")).toBeHidden();
  await expect(editor.locator("#assistant-panel-capabilities")).toBeVisible();
  assert.deepEqual(await geometry(), baseline, "Pointer tab changes keep the editor anchored");
  await page.keyboard.press("ArrowLeft");
  await expect(config).toBeFocused();
  await expect(editor.locator("#assistant-panel-config")).toBeVisible();
  assert.deepEqual(await geometry(), baseline, "Keyboard tab changes keep the editor anchored");
  await page.keyboard.press("ArrowRight");
  await expect(capabilities).toBeFocused();
  assert.deepEqual(await geometry(), baseline);
  await config.click();
}
async function capturePolishStates() {
  for (const [locale, theme, width] of [
    ["en", "light", 1440],
    ["zh-CN", "dark", 1440],
    ["en", "dark", 768],
    ["zh-CN", "light", 768],
    ["zh-CN", "light", 390],
    ["en", "dark", 390],
  ]) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole("button", { name: /^(Open settings|打开设置)$/i }).click();
    await page.locator('[data-ui-settings-nav="appearance"]').click();
    const themeButton = page.locator(
      `[data-ui-preference="theme"][data-ui-preference-value="${theme}"]`,
    );
    if ((await themeButton.getAttribute("aria-pressed")) !== "true") await themeButton.click();
    await expect(themeButton).toHaveAttribute("aria-pressed", "true");
    await page.locator('[data-ui-settings-nav="general"]').click();
    await page.locator('[data-ui-select="language"]').click();
    await page
      .getByRole("option", { name: locale === "en" ? "English" : "简体中文", exact: true })
      .click();
    await page.locator('[data-ui-settings-nav="assistants"]').click();
    await page.locator("[data-ui-assistant-open]").filter({ hasText: "Coordinator" }).click();
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    await inspectAvatarPicker(`avatars-${locale}-${theme}-${width}`);
    await page.locator("#assistant-tab-capabilities").click();
    await page.locator('[data-ui-assistant-tool="workspaceRead"]').scrollIntoViewIfNeeded();
    await capture(`polish-${locale}-${theme}-${width}-capabilities.png`);
    await assertNativeScrollbar(page.locator("[data-ui-settings-panel]>div"));
    await page.locator('[data-ui-action="close-settings"]').first().click();
    if (width <= 780) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.getByRole("button", { name: /^(New group|新建群组)$/ }).click();
    const dialog = page.locator("[data-ui-team-create-dialog]");
    await dialog.locator('[data-ui-action="new-group-assistant"]').click();
    await inspectAvatarPicker(`avatars-nested-${locale}-${theme}-${width}`);
    await assertAssistantTabLayout(dialog);
    await assertEditorSurface(dialog);
    await capture(`polish-${locale}-${theme}-${width}-inline.png`);
    const rules = dialog.locator("textarea").last();
    await rules.click();
    const rulesBounds = await rules.boundingBox();
    const actionsBounds = await dialog.locator("[data-ui-form-actions]").boundingBox();
    assert(
      rulesBounds.y + rulesBounds.height <= actionsBounds.y,
      "Focused working rules remain above the actions",
    );
    await capture(`polish-${locale}-${theme}-${width}-rules.png`);
    await dialog.locator("#assistant-tab-capabilities").click();
    await capture(`polish-${locale}-${theme}-${width}-switches.png`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await dialog
      .locator('[data-ui-action="save-assistant"]')
      .locator("..")
      .getByRole("button", { name: /^(Cancel|取消)$/, exact: true })
      .click();
    await dialog.locator(":scope>button").click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('[data-ui-action="new-conversation"]').click();
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    const permission = page.locator("[data-ui-permission-selector]");
    await permission.click();
    await expect(
      page.locator('[data-ui-permission-mode="read_only"] [data-ui-icon="ShieldEye"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-ui-permission-mode="workspace_edit"] [data-ui-icon="ShieldPencil"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-ui-permission-mode="full_access"] [data-ui-icon="ShieldAlert"]'),
    ).toBeVisible();
    await capture(`permissions-${locale}-${theme}-${width}.png`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.keyboard.press("Escape");
    await expect(permission).toBeFocused();
  }
}

async function checkPermissionModes() {
  const permission = page.locator("[data-ui-permission-selector]");
  const mode = (preset) =>
    page.locator(`[data-ui-permission-mode="${preset}"] [role="menuitemradio"]`);
  await expect(permission).toHaveAttribute("data-ui-permission-selector", "workspace_edit");
  await expect(permission.locator('[data-ui-icon="ShieldPencil"]')).toHaveAttribute("width", "15");
  await permission.click();
  await expect(mode("workspace_edit")).toBeFocused();
  await expect(mode("workspace_edit").locator('[data-ui-icon="Check"]')).toBeVisible();
  await capture("permission-modes-light.png");
  await page.keyboard.press("ArrowUp");
  await expect(mode("read_only")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(permission).toHaveAttribute("data-ui-permission-selector", "read_only");
  await expect(permission.locator('[data-ui-icon="ShieldEye"]')).toHaveAttribute("width", "15");
  await capture("permission-view-only.png");
  await permission.click();
  await mode("full_access").click();
  const confirmation = page.locator('[data-ui-confirm-dialog="full-access"]');
  const confirm = page.locator('[data-ui-confirm-action="full-access"]');
  await expect(confirmation).toBeVisible();
  await expect(confirm).toBeDisabled();
  await confirmation.getByRole("button", { name: /^(Cancel|取消)$/ }).click();
  await expect(permission).toHaveAttribute("data-ui-permission-selector", "read_only");
  await permission.click();
  await mode("full_access").click();
  await confirmation.getByRole("checkbox").check();
  await confirm.click();
  await expect(permission).toHaveAttribute("data-ui-permission-selector", "full_access");
  await expect(permission.locator('[data-ui-icon="ShieldAlert"]')).toBeVisible();
  await capture("permission-full-access.png");
  await permission.click();
  await mode("workspace_edit").click();
  await expect(permission).toHaveAttribute("data-ui-permission-selector", "workspace_edit");
  assert.equal(requests.length, 0, "Permission selection issues no inference");
}

async function capture(name) {
  // Capture the settled interface, preserving actual finite entrance transitions.
  // Streaming/status animations are intentionally allowed to continue.
  await page.evaluate(async () => {
    const finite = document
      .getAnimations()
      .filter(
        (animation) =>
          animation.playState !== "finished" &&
          animation.effect?.getTiming().iterations !== Infinity,
      );
    await Promise.all(finite.map((animation) => animation.finished.catch(() => {})));
  });
  await page.screenshot({ path: join(output, name) });
}

async function chooseAvatar(id) {
  const trigger = page.locator("[data-ui-avatar-edit]");
  const before = await trigger.locator("[data-ui-avatar]").getAttribute("data-ui-avatar");
  await trigger.click();
  const picker = page.locator("[data-ui-avatar-picker]");
  await expect(picker).toBeVisible();
  await expect(picker.locator('[role="radio"]')).toHaveCount(8);
  await expect(picker.locator('[data-ui-avatar-motion="preview"]')).toHaveCount(1);
  await expect(picker.getByRole("radio")).toHaveCount(8);
  await expect(picker.locator('[aria-checked="true"]')).toBeFocused();
  await picker.locator(`[data-ui-avatar-choice="${id}"]`).click();
  await expect(trigger.locator("[data-ui-avatar]")).toHaveAttribute("data-ui-avatar", before);
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(picker.locator(`[data-ui-avatar-choice="${before}"]`)).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await picker.locator(`[data-ui-avatar-choice="${id}"]`).click();
  await picker.locator("[data-ui-avatar-apply]").click();
  await expect(picker).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger.locator("[data-ui-avatar]")).toHaveAttribute("data-ui-avatar", id);
}
async function inspectAvatarPicker(label) {
  const trigger = page.locator("[data-ui-avatar-edit]");
  const before = await trigger.locator("[data-ui-avatar]").getAttribute("data-ui-avatar");
  await trigger.click();
  const picker = page.locator("[data-ui-avatar-picker]");
  await expect(picker).toBeVisible();
  await expect(picker.locator('[aria-checked="true"]')).toBeFocused();
  const nestedBackdrop = await picker.evaluate((node) => {
    if (!node.closest("[data-ui-team-create-dialog]")) return undefined;
    const rect = node.previousElementSibling.getBoundingClientRect();
    return { left: rect.left, top: rect.top, right: rect.right - innerWidth, bottom: rect.bottom - innerHeight };
  });
  if (nestedBackdrop !== undefined)
    assert.deepEqual(nestedBackdrop, { left: 0, top: 0, right: 0, bottom: 0 },
      "The nested avatar backdrop covers the native dialog and its scrollbar gutter");
  await page.keyboard.press("End");
  await expect(picker.locator('[data-ui-avatar-choice="newton"]')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(picker.locator('[data-ui-avatar-choice="pearl"]')).toBeFocused();
  await page.keyboard.press("Home");
  await expect(picker.locator('[data-ui-avatar-choice="pearl"]')).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect
    .poll(() =>
      picker
        .locator("[data-ui-avatar]")
        .evaluateAll(
          (portraits) =>
            portraits.length === 9 &&
            portraits.every(
              (portrait) =>
                portrait instanceof SVGSVGElement &&
                portrait.viewBox.baseVal.width === 256 &&
                portrait.querySelectorAll('ellipse[fill="#302923"]').length === 2,
            ),
        ),
    )
    .toBe(true);
  const metrics = await picker.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return {
      x: rect.x,
      top: rect.top,
      bottom: rect.bottom,
      viewportHeight: window.innerHeight,
      right: rect.right,
      width: window.innerWidth,
      scroll: el.scrollWidth,
      client: el.clientWidth,
    };
  });
  assert(
    metrics.x >= 0 &&
      metrics.right <= metrics.width &&
      metrics.scroll <= metrics.client &&
      metrics.top >= 0 &&
      metrics.bottom <= metrics.viewportHeight,
    "Avatar picker fits the viewport",
  );
  await capture(`${label}.png`);
  if (label === "avatars-en-light-1440") {
    // Static visual audit only. Interaction acceptance uses the real Electron page above.
    const rendered = await page.evaluate(() => {
      const shell = document.querySelector("[data-ui-assistant-shell]").cloneNode(false);
      shell.removeAttribute("aria-hidden");
      shell.removeAttribute("inert");
      shell.append(document.querySelector("[data-ui-avatar-picker]").cloneNode(true));
      const css = [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
        .join("\n");
      return (
        '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
        css +
        "</style><body>" +
        shell.outerHTML +
        "</body></html>"
      );
    });
    await writeFile(join(output, "avatar-rendered-audit.html"), rendered);
  }
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  assert(
    await picker.evaluate((el) => el.contains(document.activeElement)),
    "Focus stays inside the avatar picker",
  );
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger.locator("[data-ui-avatar]")).toHaveAttribute("data-ui-avatar", before);
}
