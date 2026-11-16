import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
import { checkMotion } from "./motion.mjs";
import { checkStates } from "./states.mjs";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const out = resolve(root, process.argv[2] || "target/1921-lunar/browser"); await mkdir(out, { recursive: true });
const require = createRequire(new URL("../../package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const source = await readFile(join(root, "packages/assistant-ui/test/client-renderer.test.tsx"), "utf8");
const base = source.slice(source.indexOf("function baseSnapshot()"), source.indexOf("\nfunction scheduleSnapshot()"));
const snapshot = new Function(stripTypeScriptTypes(base) + "; return baseSnapshot();")();
const settingsFunctions = source.slice(source.indexOf("function scheduleSnapshot()"), source.indexOf("\nfunction localExtensionReview()"));
const settingsFixture = new Function(stripTypeScriptTypes(base + settingsFunctions) + "; return extensionSnapshot(scheduleSnapshot());")();
snapshot.view.settings.schedules = settingsFixture.view.settings.schedules;
snapshot.view.settings.plugins = settingsFixture.view.settings.plugins;
snapshot.scheduleList = settingsFixture.scheduleList;
snapshot.pluginManagement = settingsFixture.pluginManagement;
const assistants = ["通用助手", "写作助手", "审阅助手"].map((name, i) => ({ id: `asst_lunar_${i}`, revision: 1, name, description: ["整理信息与推进任务", "表达、结构与措辞", "检查实现与设计"][i], identity: "保持清晰、准确", workingRules: "", avatarId: ["pearl", "ada", "newton"][i], modelEndpointId: "endpoint_react", access: "workspace", archived: false, updatedAt: 1 }));
await writeFile(join(out, "assistants.json"), JSON.stringify(assistants));
const teamSource = source.slice(source.indexOf("function teamSnapshot("), source.indexOf("\nfunction commandPaletteSnapshot()"));
const makeTeam = new Function(stripTypeScriptTypes(base + "\nconst teamAssistants = " + JSON.stringify(assistants) + ";\n" + teamSource) + "; return teamSnapshot({secondAgent:true});");
let activeSnapshot = snapshot;
snapshot.view.title = snapshot.view.selectedSessionTitle = "梳理工作区的设计规范";
snapshot.conversation.historyRows[0].parts[0].text = "帮我梳理工作区的设计规范，重点看布局和组件的一致性。";
snapshot.conversation.historyRows[1].parts = [
  { key: "thought", type: "reasoning", text: "先查看现有的设计文件和组件，核对布局、间距与交互状态。\n\n- 保留阅读与输入的焦点\n- 统一圆角和颜色\n- 检查窄屏布局\n\n确认后整理成可实施的修改步骤。" },
  { key: "answer", type: "text", text: "我已整理了当前的设计规范。\n\n## 布局与组件\n\n主体采用独立的阅读区域，侧栏负责会话导航，右侧面板按任务展示结果和工具。\n\n- **间距**：使用 4px 基础刻度，相关内容紧凑排列。\n- **圆角**：根据组件层级递进，内外边缘保持协调。\n- **交互**：保留明确的焦点反馈，支持键盘与触控。\n\n```css\n.reading-column {\n  max-width: 768px;\n  margin-inline: auto;\n}\n```\n\n下一步可以从设置页面和群组成员管理开始落实。" },
];
const now = Date.now(); snapshot.view.recentSessions = ["梳理工作区的设计规范", "整理项目笔记", "检查接口实现"].map((label, index) => ({ ...snapshot.view.recentSessions[0], sessionId: index ? `session_${index}` : "session_react", label, updatedAt: now - index * 86400000, selected: !index }));
snapshot.status = { ok: true, value: { state: { preferences: { language: "zh-CN", theme: "light", palette: "moon", density: "comfortable" } } } };
snapshot.view.theme = "light";
const endpoint = snapshot.view.settings.profile.endpoints[0];
endpoint.endpointDigest = "a".repeat(64);
endpoint.reasoningOptionId = "high";
endpoint.model.features.push("reasoning");
endpoint.model.reasoning = { kind: "openai-effort", options: [{ id: "low", value: "low" }, { id: "high", value: "high" }] };
const selectedAssistant = { ...assistants[0] };
delete selectedAssistant.identity; delete selectedAssistant.workingRules;
snapshot.home.value = { conversationAssistant: { assistant: selectedAssistant }, providerReadiness: snapshot.view.settings.profile.readiness };
snapshot.descriptor.value = { commands: [], commandCount: 0 };
snapshot.modelEndpoints.value = { endpoints: snapshot.view.settings.profile.endpoints, activeEndpointId: endpoint.id };
snapshot.settings.value = { ...snapshot.view.settings, renderer: { ...snapshot.view.settings.renderer, preferences: snapshot.status.value.state.preferences } };
snapshot.view.workspaceFolders = { available: true, canPick: true, folders: [{ grantId: "project", name: "wanex", displayPath: "/workspace/wanex", access: "read_write" }], recent: [], sessionId: "session_react", permissions: {
  hostId: "local-host", revision: 3, preset: "workspace_edit", network: "selected_routes", allowedPresets: ["read_only", "workspace_edit", "full_access"], reviewer: "user", enforcement: "library_guard",
  execution: { fileSystem: { mode: "workspace_write", scope: "authorized_roots", enforcement: "library_guard" }, commands: { available: true, mode: "workspace_write", scope: "selected_root", programPolicy: "exact", enforcement: "os" }, network: { approval: "unrestricted", commandAccess: "unrestricted" }, approval: { reviewer: "user", outOfScope: "ask" } },
} };
snapshot.workspaceFolders.value = snapshot.view.workspaceFolders;
const bytes = {
  md: Buffer.from("# 设计规范\n\n保持布局、组件和交互的一致性。\n\n- 清晰的阅读区域\n- 键盘和触控均可操作\n"),
  html: Buffer.from('<h1>界面规范</h1><script>window.__unsafeLunar = true</script>'),
};
const resources = Object.fromEntries(Object.entries(bytes).map(([id, body]) => [id, { key: id, type: "resource", sourceToolName: "workspace_present_files", resourceId: id, sha256: createHash("sha256").update(body).digest("hex"), sizeBytes: body.length, kind: "document", mediaType: id === "md" ? "text/markdown" : "text/html", label: id === "md" ? "设计规范.md" : "界面规范.html" }]));
snapshot.conversation.historyRows[1].parts.push(...Object.values(resources));
snapshot.conversation.operation = {
  operationId: "operation_react", sessionId: "session_react", inputId: "input", turnId: "turn", jobId: "job", state: "succeeded", createdAt: now - 23000, updatedAt: now, finishedAt: now,
  transcript: { rows: snapshot.conversation.historyRows.map(({ id, ...row }) => ({ ...row, key: id })), totalRows: 2, truncated: false }, capabilities: { terminal: true, regeneratable: true, cancellable: false, steerable: false },
  statistics: { scope: "session", turns: 3, steps: 12, providerInvocations: 12, reportedInvocations: 12, durationMs: 91000, toolDurationMs: 12000, inputTokens: 25100, outputTokens: 2300, totalTokens: 27400, decodeTokens: 2300, decodeDurationMs: 40000, contextUsage: { systemPromptTokens: 1000, toolDefinitionTokens: 2000, conversationTokens: 22000, inputTokens: 25000, contextWindowTokens: 128000 } },
};
snapshot.conversation.historyRows[1].workspaceChanges = [{ kind: "assistant.workspace-change", changeRef: "direct", changeKind: "direct", groupRef: "turn-root", folder: "wanex", status: "applied", available: true, actions: ["undo"], totalFileCount: 2, files: [{ path: "src/theme.css", kind: "update" }, { path: "docs/design.md", kind: "create" }] }];
snapshot.goal = { kind: "web.goal", state: "completed", sessionId: "session_react", goal: {
  kind: "assistant.goal", goalId: "goal-design", sessionId: "session_react", revision: 8, state: "completed", objective: "整理并统一设计规范", boundaries: [], constraints: [], successCriteria: [{ id: "design", description: "确认布局与交互的一致性" }], stopPolicy: { maxAttempts: 5, maxConsecutiveBlockedAttempts: 2 }, reason: { code: "completed" }, attemptCount: 2,
  attempts: [{ attemptId: "first", attemptNumber: 1, inputId: "input", turnId: "turn", jobId: "job", trigger: "initial", boundAt: now - 60000, review: { disposition: "continue", createdAt: now - 50000 }, verifications: [] }, { attemptId: "second", attemptNumber: 2, inputId: "input2", turnId: "turn2", jobId: "job2", trigger: "continuation", boundAt: now - 40000, review: { disposition: "complete", createdAt: now - 10000 }, verifications: [] }], canPause: false, canResume: false, canCancel: false, createdAt: now - 60000, updatedAt: now - 10000,
} };
snapshot.view.recentSessions[1].pinned = true;
const groupExample = makeTeam().team.conversations[0];
snapshot.team.conversations = Array.from({ length: 6 }, (_, index) => ({ ...groupExample, conversationId: `team-${index}`, title: ["每周设计评审", "产品讨论", "发布检查", "工作记录", "研究小组", "文档整理"][index], mode: index % 2 ? "discussion" : "coordinated" }));
await writeFile(join(out, "resources.json"), JSON.stringify(resources));
for (const [id, body] of Object.entries(bytes)) await writeFile(join(out, `${id}.bytes`), body);
await writeFile(join(out, "fixture.json"), JSON.stringify(snapshot));
await buildBrowser({ root, entry: join(root, "apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const csp = "default-src 'none'; base-uri 'none'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; frame-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; style-src 'self'";
const server = createServer(async (req, res) => {
  if (req.url?.startsWith("/bytes/")) { const id = req.url.slice(7); if (!bytes[id]) { res.writeHead(404); res.end(); return; } res.setHeader("Content-Type", "text/plain"); res.end(bytes[id]); return; }
  if (req.url === "/resources.json") { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(resources)); return; }
  if (req.url === "/fixture.json") { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(activeSnapshot)); return; }
  if (req.url === "/assistants.json") { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(assistants)); return; }
  if (req.url === "/app.js" || req.url === "/app.css") { res.setHeader("Content-Type", req.url.endsWith("css") ? "text/css" : "application/javascript"); res.end(await readFile(join(out, req.url.slice(1)))); return; }
  res.setHeader("Content-Security-Policy", csp); res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}`;
// Wait for React/Base UI's measured layout and finite transitions before judging pixels.
async function photograph(page, path) {
  await page.evaluate(async () => {
    const frames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    await frames();
    await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation => animation.finished.catch(() => {})));
    await frames();
  });
  await page.screenshot({ animations: "disabled", path });
}
async function selectSettings(page, section) {
  const trigger = page.locator('[data-ui-settings-navigation-open]');
  if (await trigger.isVisible()) await trigger.click();
  await page.locator(`[data-ui-settings-nav="${section}"]`).click();
  if (await trigger.isVisible()) await page.waitForFunction(() => document.querySelector('[data-ui-settings-panel]')?.dataset.uiSettingsNavigation === "closed");
}
const browser = await chromium.launch({ headless: true, channel: "chrome" }); const errors = [], requests = [], evidence = [];
try {
  if (!process.argv.includes("--states-only")) {
  for (const locale of ["en", "zh-CN"].filter(value => !process.argv.includes("--quick") || value === "zh-CN")) for (const width of [1440, 768, 390].filter(value => !process.argv.includes("--quick") || value === 390)) for (const mode of ["light", "dark"].filter(value => !process.argv.includes("--quick") || value === "light")) {
    activeSnapshot = snapshot; snapshot.status.value.state.preferences.language = locale; snapshot.view.theme = mode; snapshot.status.value.state.preferences.theme = mode; snapshot.settings.value.renderer.preferences = snapshot.status.value.state.preferences;
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: "reduce" }); const page = await context.newPage();
    page.on("pageerror", e => errors.push(e.message)); page.on("request", req => { if (!req.url().startsWith(url)) requests.push(req.url()); });
    await page.goto(url); await page.locator("[data-ui-composer] textarea").waitFor(); await page.evaluate(() => document.fonts.ready);
    const geometry = await page.evaluate(() => { const shell = document.querySelector('[data-ui-assistant-shell]'); const main = document.querySelector('[data-ui-conversation-main]').getBoundingClientRect(); return { overflow: document.documentElement.scrollWidth > innerWidth, main: { x: main.x, width: main.width }, background: getComputedStyle(shell).backgroundColor, sheet: getComputedStyle(shell).getPropertyValue('--color-sheet') }; });
    assert.equal(geometry.overflow, false); assert.ok(geometry.main.width > 280);
    const toolbar = await page.locator('[data-ui-composer]').evaluate(node => {
      const assistant = node.querySelector('[data-ui-assistant-selector]'), reasoning = node.querySelector('[data-ui-reasoning-selector]');
      return { width: node.getBoundingClientRect().width, reasoning: reasoning && getComputedStyle(reasoning).display, assistant: !!assistant, overflow: node.scrollWidth > node.clientWidth };
    });
    assert.equal(toolbar.overflow, false); assert.equal(toolbar.assistant, true);
    assert.equal(toolbar.reasoning, toolbar.width <= 520 ? "none" : "flex");
    await page.waitForTimeout(250); await photograph(page, join(out, `${locale}-${mode}-${width}-chat.png`));
    await page.locator('[data-ui-process-summary] > button').click();
    const reasoning = page.locator('[data-ui-reasoning]');
    await reasoning.waitFor();
    assert.equal(await reasoning.getAttribute('data-ui-reasoning-expanded'), 'false');
    const expand = page.locator('[data-ui-reasoning]').locator('..').getByRole('button');
    await expand.focus(); await page.keyboard.press('Enter');
    assert.equal(await reasoning.getAttribute('data-ui-reasoning-expanded'), 'true');
    const reading = await reasoning.evaluate(node => {
      const range = document.createRange(); range.selectNodeContents(node);
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
      return { text: selection.toString(), overflowY: getComputedStyle(node).overflowY, height: node.getBoundingClientRect().height };
    });
    assert.ok(reading.text.includes('保留阅读与输入的焦点'));
    assert.ok(reading.height > 63); assert.equal(['auto', 'scroll'].includes(reading.overflowY), false);
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.waitForTimeout(250); await photograph(page, join(out, `${locale}-${mode}-${width}-reasoning.png`));
    await expand.click();
    await page.locator('[data-ui-process-summary] > button').click();
    await page.locator('[data-ui-action="open-results"]').click(); await page.locator('[data-ui-workbench]:visible').waitFor(); await page.waitForTimeout(250); await photograph(page, join(out, `${locale}-${mode}-${width}-panel.png`));
    assert.equal(await page.locator('[data-ui-result-section="deliveries"] [data-ui-result-entry]').count(), 2);
    assert.equal(await page.locator('[data-ui-result-section="changes"] [data-ui-result-entry]').count(), 2);
    assert.equal(await page.evaluate(() => window.__lunarActions.some(action => action.type === "read-workspace-change")), false);
    await page.locator('[data-ui-result-section="deliveries"] [data-ui-result-entry]').first().click();
    await page.locator('[data-ui-results-reader] pre').filter({ hasText: "界面规范" }).waitFor();
    assert.equal(await page.evaluate(() => window.__unsafeLunar), undefined);
    await photograph(page, join(out, `${locale}-${mode}-${width}-resource.png`));
    await page.locator('[data-ui-results-reader]').getByRole('button', { name: locale === 'en' ? 'All results' : '所有成果', exact: true }).click();
    await page.locator('[data-ui-result-section="deliveries"] [data-ui-result-entry]').last().click();
    await page.locator('[data-ui-results-reader] h1').filter({ hasText: "设计规范" }).waitFor();
    await photograph(page, join(out, `${locale}-${mode}-${width}-markdown.png`));
    await page.locator('[data-ui-results-reader]').getByRole('button', { name: locale === 'en' ? 'All results' : '所有成果', exact: true }).click();
    await page.locator('[data-ui-result-section="changes"] [data-ui-result-entry]').first().click();
    await page.locator('[data-ui-workspace-review-state="ready"]').first().waitFor();
    await photograph(page, join(out, `${locale}-${mode}-${width}-diff.png`));
    const activeTab = page.locator('[data-ui-workbench] [role="tab"][aria-selected="true"]');
    await activeTab.focus(); await page.keyboard.press('End'); await page.keyboard.press('Home');
    assert.equal(await page.locator('[data-ui-workbench] [role="tab"]').first().evaluate(node => node === document.activeElement), true);
    const controls = await activeTab.getAttribute('aria-controls');
    assert.equal(await page.locator(`[id="${controls}"]`).getAttribute('role'), 'tabpanel');
    await page.locator('[data-ui-workbench] [role="tab"]').nth(1).click();
    await page.locator('[data-ui-goal-history]').waitFor();
    assert.equal(await page.locator('[data-ui-goal-history]').getByText('complete', { exact: true }).count(), 0);
    assert.equal(await page.locator('[data-ui-goal-history] time').count(), 2);
    await photograph(page, join(out, `${locale}-${mode}-${width}-goal.png`));
    await page.locator('[data-ui-close-workbench]').focus();
    await page.locator('[data-ui-close-workbench]').click();
    assert.equal(await page.locator('[data-ui-action="open-results"]').evaluate(node => node === document.activeElement), true);
    if (width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await selectSettings(page, "appearance");
    await page.waitForTimeout(250); await photograph(page, join(out, `${locale}-${mode}-${width}-appearance.png`));
    await page.locator('[data-ui-preference-value="jade"]').click(); assert.equal(await page.locator('[data-ui-assistant-shell]').getAttribute('data-palette'), "jade");
    await selectSettings(page, "general"); await page.locator('[data-ui-settings-section="general"]').waitFor(); await page.waitForTimeout(250); await photograph(page, join(out, `${locale}-${mode}-${width}-settings.png`));
    await selectSettings(page, "assistants");
    await page.locator('[data-ui-assistant-settings]').waitFor();
    await page.waitForTimeout(250); await photograph(page, join(out, `${locale}-${mode}-${width}-assistants.png`));
    await page.locator('[data-ui-assistant-open]').first().click();
    await page.locator('#assistant-panel-config').waitFor();
    await photograph(page, join(out, `${locale}-${mode}-${width}-assistant-edit.png`));
    await page.locator('#assistant-tab-capabilities').click();
    await page.locator('#assistant-panel-capabilities').waitFor();
    await page.locator('#assistant-tab-capabilities[aria-selected="true"]').waitFor();
    await photograph(page, join(out, `${locale}-${mode}-${width}-assistant-capabilities.png`));
    await page.keyboard.press("Escape");
    await page.locator('[data-ui-editor-dialog]').waitFor({ state: "hidden" });
    for (const section of ["models", "skills", "tool-servers"]) {
      await selectSettings(page, section);
      await page.locator(section === "models" ? '[data-ui-provider-settings]' : section === "skills" ? '[data-ui-skills-settings]' : '[data-ui-mcp-settings]').waitFor();
      await page.waitForTimeout(250);
      await photograph(page, join(out, `${locale}-${mode}-${width}-${section}.png`));
      if (section === "models") {
        await page.locator('[data-ui-provider-select]').first().click();
        await page.locator('[data-ui-provider-select][aria-expanded="true"]').waitFor();
        await photograph(page, join(out, `${locale}-${mode}-${width}-model-detail.png`));
        await page.locator('[data-ui-provider-edit]').click();
        await page.locator('[data-ui-provider-form]').waitFor();
        await photograph(page, join(out, `${locale}-${mode}-${width}-model-form.png`));
        await page.locator('[data-ui-action="cancel-provider-edit"]').click();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    await page.locator('[data-ui-mcp-add]').click();
    await page.locator('[data-ui-mcp-form]').waitFor();
    await photograph(page, join(out, `${locale}-${mode}-${width}-mcp-form.png`));
    await page.keyboard.press("Escape");
    await page.locator('[data-ui-editor-dialog]').waitFor({ state: "hidden" });
    for (const section of ["schedules", "extensions", "connections"]) {
      await selectSettings(page, section);
      await page.locator(`[data-ui-settings-section="${section}"]`).waitFor();
      await page.locator(`[data-ui-settings-nav="${section}"][aria-current="page"]`).waitFor();
      await photograph(page, join(out, `${locale}-${mode}-${width}-${section}.png`));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (section === "schedules") {
        const actions = page.locator('[data-ui-schedule-menu]').first();
        await actions.focus(); await page.keyboard.press("ArrowDown");
        await page.locator('[data-ui-schedule-remove]').waitFor();
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => document.querySelector('[data-ui-schedule-menu]') === document.activeElement);
        assert.equal(await actions.evaluate(node => node === document.activeElement), true);
        await actions.click(); await page.locator('[data-ui-schedule-remove]').click();
        const dialog = page.locator('[data-ui-schedule-remove-dialog]');
        await dialog.waitFor();
        assert.ok((await dialog.textContent()).includes("Daily review"));
        await dialog.getByRole('button', { name: locale === "en" ? "Keep schedule" : "保留定时任务", exact: true }).click();
        await page.waitForFunction(() => document.querySelector('[data-ui-schedule-menu]') === document.activeElement);
      }
      if (section === "connections") {
        await page.locator('[data-ui-server-profile-action="add"]').click();
        await page.locator('[data-ui-server-profile-form]').waitFor();
        await page.locator('.server-profile-advanced [data-ui-disclosure-trigger]').click();
        const advanced = page.locator('.server-profile-advanced');
        await advanced.locator('[data-ui-disclosure-trigger][aria-expanded="true"]').waitFor();
        const profileId = advanced.locator('[data-ui-server-profile-field="profile-id"]');
        await profileId.waitFor();
        await profileId.fill("lunar-preview");
        await page.waitForFunction(() => {
          const field = document.querySelector('[data-ui-server-profile-field="profile-id"]');
          const panel = field?.closest('.server-profile-advanced > div');
          if (!field || !panel || panel.hasAttribute("data-starting-style") || panel.hasAttribute("data-ending-style")) return false;
          const fieldBox = field.getBoundingClientRect(), panelBox = panel.getBoundingClientRect();
          return fieldBox.top >= panelBox.top && fieldBox.bottom <= panelBox.bottom && getComputedStyle(panel).opacity === "1";
        });
        assert.equal(await profileId.inputValue(), "lunar-preview");
        assert.equal(await page.locator('[data-ui-server-profile-action="more"]').count(), 1);
        await photograph(page, join(out, `${locale}-${mode}-${width}-connection-form.png`));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.locator('[data-ui-server-profile-form] .server-profile-actions > button[type="button"]').click();
        await page.locator('[data-ui-settings-confirm-action="connection-discard"]').click();
        await page.locator('[data-ui-editor-dialog]').waitFor({ state: "hidden" });
        await page.waitForFunction(() => document.querySelector('[data-ui-server-profile-action="add"]') === document.activeElement);
        assert.equal(await page.locator('[data-ui-server-profile-action="add"]').evaluate(node => node === document.activeElement), true);
        await page.locator('[data-ui-server-profile-action="more"]').first().click();
        await page.locator('[data-ui-server-profile-action="edit"]').click();
        await page.locator('[data-ui-server-profile-field="name"]').waitFor();
        await page.waitForFunction(() => document.querySelector('[data-ui-server-profile-field="name"]') === document.activeElement);
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => document.querySelector('[data-ui-server-profile-action="more"]') === document.activeElement);
      }
    }
    await selectSettings(page, "memory");
    await page.locator('[data-ui-memory-settings]').waitFor();
    await page.waitForTimeout(250); await photograph(page, join(out, `${locale}-${mode}-${width}-memory.png`));
    await selectSettings(page, "archived");
    await page.locator('[data-ui-archived-settings]').waitFor();
    await page.waitForTimeout(250); await photograph(page, join(out, `${locale}-${mode}-${width}-archived.png`));
    activeSnapshot = makeTeam();
    activeSnapshot.status = snapshot.status; activeSnapshot.view.theme = mode;
    await page.goto(url); await page.locator('[data-ui-action="toggle-group-details"]').click();
    await page.locator('[data-ui-team-context]').waitFor();
    await page.waitForTimeout(250); await photograph(page, join(out, `${locale}-${mode}-${width}-group.png`));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    evidence.push({ locale, width, mode, ...geometry }); await context.close();
  }
  activeSnapshot = snapshot;
  for (const options of [{ hasTouch: true, isMobile: true }, { forcedColors: "active" }]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", ...options });
    const page = await context.newPage(); await page.goto(url);
    await page.locator('[data-ui-action="open-results"]').click();
    await page.locator('[data-ui-close-workbench]').focus(); await page.keyboard.press("Escape");
    assert.equal(await page.locator('[data-ui-workbench]').isVisible(), false);
    await photograph(page, join(out, options.hasTouch ? "touch.png" : "forced-colors.png"));
    await context.close();
  }
  activeSnapshot = snapshot;
  await checkMotion({ browser, url, snapshot, out, errors, requests });
  }
  await checkStates({ browser, url, snapshot, source, base, out, errors, requests });
  assert.deepEqual(errors, []); assert.deepEqual(requests, []); await writeFile(join(out, "evidence.json"), JSON.stringify({ evidence, errors, requests }, null, 2));
} finally { await writeFile(join(out, "diagnostics.json"), JSON.stringify({ errors, requests }, null, 2)); await browser.close(); await new Promise(done => server.close(done)); }
