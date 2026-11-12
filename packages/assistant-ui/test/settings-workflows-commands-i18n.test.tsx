// @vitest-environment happy-dom
import { act, useState, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { AppLocale } from "@wanex/assistant/localization";
import type { Snapshot } from "../src/application/model.js";
import type { Client, McpServerList, McpServerMutationResult, McpSettingsClient, ProviderList, ProviderModelList } from "../src/client/contracts.js";
import { createAppI18n } from "../src/i18n/instance.js";
import { settingsEn, settingsZhCN } from "../src/i18n/settings.js";
import { workflowsEn, workflowsZhCN } from "../src/i18n/workflows.js";
import { commandsEn, commandsZhCN } from "../src/i18n/commands.js";
import { GeneralSection } from "../src/ui/settings/general.js";
import { AppearanceSection } from "../src/ui/settings/appearance.js";
import { ModelsSection } from "../src/ui/settings/models.js";
import { McpSection } from "../src/ui/settings/mcp.js";
import { ReviewDialog } from "../src/ui/settings/extension-dialogs.js";
import { ExtensionsSection } from "../src/ui/settings/extensions.js";
import { SchedulesSection } from "../src/ui/settings/schedules.js";
import { ConversationActionPanel } from "../src/ui/conversation-actions/panel.js";
import { GoalProgress, ImplementPlan } from "../src/ui/conversation-actions/controls.js";
import { CommandPalette } from "../src/ui/commands/palette.js";
import { CommandInputFields } from "../src/ui/commands/input.js";
import { projectCommandInput } from "../src/application/commands/input/projection.js";
import { settingsMessage, renderSettingsMessage } from "../src/ui/settings/messages.js";
import { scheduleTrigger } from "../src/ui/settings/schedule-format.js";
import { capabilityLabel } from "../src/ui/settings/extension-format.js";
import { chooseOption } from "./support/select.js";

const roots: Root[] = [];
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(async () => { while (roots.length) roots.pop()!.unmount(); });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function flatten(value: object, prefix = ""): Record<string, string> {
  return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof entry === "string" ? [[path, entry]] : Object.entries(flatten(entry, path));
  }));
}

it.each([
  ["settings", settingsEn, settingsZhCN], ["workflows", workflowsEn, workflowsZhCN], ["commands", commandsEn, commandsZhCN],
])("keeps %s catalogs complete with matching placeholders and plural branches", (_, en, zh) => {
  const english = flatten(en), chinese = flatten(zh);
  expect(Object.keys(english).sort()).toEqual(Object.keys(chinese).sort());
  const parameters = (value: string) => [...value.matchAll(/{{\s*([^}]+)\s*}}/g)].map((match) => match[1]!.trim()).sort();
  for (const [key, text] of Object.entries(english)) {
    expect(parameters(chinese[key]!)).toEqual(parameters(text));
    expect(text.trim()).not.toBe("");
    expect(chinese[key]!.trim()).not.toBe("");
  }
});

it("uses isolated offline resources, semantic feedback and unchanged unknown capability identifiers", async () => {
  const en = createAppI18n("en"), zh = createAppI18n("zh-CN");
  const feedback = settingsMessage("secureCleanup", { success: settingsMessage("serverAdded") });
  expect(renderSettingsMessage(en.getFixedT(null, "settings"), feedback)).toBe("Server added. Secure cleanup will retry.");
  expect(renderSettingsMessage(zh.getFixedT(null, "settings"), feedback)).toBe("已添加服务器。将重试安全清理。");
  expect(capabilityLabel("resource.read", zh.getFixedT(null, "settings"))).toBe("读取资源");
  expect(capabilityLabel("vendor.raw_capability", zh.getFixedT(null, "settings"))).toBe("vendor.raw_capability");
  expect(en.t("tools", { ns: "settings", count: 1 })).toBe("1 tool");
  expect(en.t("tools", { ns: "settings", count: 1_000 })).toBe("1,000 tools");
  expect(zh.t("tools", { ns: "settings", count: 1_000 })).toBe("1,000 个工具");
  expect(en.t("modelsUpdated", { ns: "settings", count: 1 })).toBe("Model list updated · 1 model");
  for (const [count, suffix] of [[1, "hour"], [2, "hours"]] as const) {
    const trigger = { kind: "interval" as const, intervalMs: count * 3_600_000, anchorAt: 0 };
    expect(scheduleTrigger(trigger, en.getFixedT(null, "settings"), "en")).toContain(`Every ${count} ${suffix}`);
    expect(scheduleTrigger(trigger, zh.getFixedT(null, "settings"), "zh-CN")).toContain(`每隔${count} 小时`);
  }
  await en.changeLanguage("zh-CN");
  expect(createAppI18n("en").t("commands", { ns: "commands" })).toBe("Commands");
});

it("normalizes absent language to system and persists only the chosen canonical preference", async () => {
  const dispatch = vi.fn(async () => true);
  const mounted = await render(<GeneralSection snapshot={partialSnapshot()} dispatch={dispatch} />);
  const language = element<HTMLButtonElement>('[data-ui-select="language"]');
  expect(language.textContent).toContain("Follow system / 跟随系统");
  await chooseOption(language, "zh-CN");
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "update-preferences", input: { preferences: { language: "zh-CN" } } });
  expect(language.textContent).toContain("Follow system / 跟随系统");
  await mounted.switchLanguage("zh-CN");
  expect(element("h2").textContent).toBe("通用");
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it.each(["en", "zh-CN", "system"] as const)("restores the raw %s preference without translating its value", async (language) => {
  const snapshot = partialSnapshot({ status: { ok: true, value: { state: { preferences: { language } } } } as Snapshot["status"] });
  await render(<GeneralSection snapshot={snapshot} dispatch={vi.fn(async () => true)} />);
  expect(element('[data-ui-select="language"]').textContent).toContain(language === "en" ? "English" : language === "zh-CN" ? "简体中文" : "Follow system / 跟随系统");
});

it("keeps general menu identity and retranslates settled errors without dispatching again", async () => {
  const pending = deferred<boolean>();
  const dispatch = vi.fn(() => pending.promise);
  const mounted = await render(<GeneralSection snapshot={partialSnapshot()} dispatch={dispatch} />);
  const language = element<HTMLButtonElement>('[data-ui-select="language"]');
  await act(async () => language.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  const option = element('[data-ui-select-option="en"]');
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-select-option="en"]')).toBe(option);
  expect(dispatch).not.toHaveBeenCalled();
  await act(async () => element('[role="listbox"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await act(async () => element<HTMLInputElement>('input[name="composerPredictions"]').click());
  await act(async () => pending.resolve(false));
  expect(element('[role="alert"]').textContent).toBe("设置未能更新");
  await mounted.switchLanguage("en");
  expect(element('[role="alert"]').textContent).toBe("Preferences could not be updated");
  expect(element('[data-ui-select="language"]')).toBe(language);
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it("keeps provider loads, drafts and focus stable while language changes during admission", async () => {
  const pending = deferred<ProviderList>();
  const listProviders = vi.fn(() => pending.promise);
  const client: Client = {
    readSnapshot: vi.fn(), dispatchAction: vi.fn(), listProviders, saveProvider: vi.fn(), removeProvider: vi.fn(),
    refreshModelCatalog: vi.fn(async () => ({ kind: "web.model-catalog-refreshed" as const, revision: "r1", providerCount: 1, modelCount: 2, suggestions: {} })),
  };
  const mounted = await render(<ModelsSection client={client} onSnapshot={vi.fn()} onError={vi.fn()} />);
  const draft = element<HTMLInputElement>('input[name="conversationModelId"]');
  draft.value = "vendor/model-do-not-translate";
  draft.focus();
  await mounted.switchLanguage("zh-CN");
  expect(listProviders).toHaveBeenCalledTimes(1);
  expect(element('input[name="conversationModelId"]')).toBe(draft);
  expect(document.activeElement).toBe(draft);
  expect(draft.value).toBe("vendor/model-do-not-translate");
  expect(document.body.textContent).toContain("正在加载服务商");
  await act(async () => pending.resolve({ kind: "assistant-host.configured-provider-list", providers: [] }));
  await act(async () => element<HTMLButtonElement>('button[title="获取最新的已知模型列表"]').click());
  expect(element('[data-ui-catalog-feedback]').textContent).toBe("已更新模型列表 · 2 个模型");
  await mounted.switchLanguage("en");
  expect(element('[data-ui-catalog-feedback]').textContent).toBe("Model list updated · 2 models");
  expect(client.refreshModelCatalog).toHaveBeenCalledTimes(1);
});

it("preserves an edited provider and pending discovery while translating its dirty-navigation prompt", async () => {
  const providers: ProviderList = { kind: "assistant-host.configured-provider-list", providers: [{
    connectionId: "openai", providerId: "openai", presetId: "openai", active: true, credentialConfigured: true,
    endpoints: [{ id: "openai", active: true, protocol: { id: "openai-chat-completions" }, model: {
      id: "vendor/model-do-not-translate", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: [],
    } }],
  }] };
  const pending = deferred<ProviderModelList>();
  const client: Client = {
    readSnapshot: vi.fn(), dispatchAction: vi.fn(), listProviders: vi.fn(async () => providers), removeProvider: vi.fn(),
    discoverProviderModels: vi.fn(() => pending.promise),
    saveProvider: vi.fn<NonNullable<Client["saveProvider"]>>(async () => ({ kind: "web.provider-mutated", providers, snapshot: {} as Snapshot })),
  };
  const mounted = await render(<ModelsSection client={client} onSnapshot={vi.fn()} onError={vi.fn()} />);
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  await act(async () => element<HTMLButtonElement>('[data-ui-provider-edit="openai"]').click());
  const form = element<HTMLFormElement>('[data-ui-provider-form]');
  const credential = element<HTMLInputElement>('input[name="credential"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(credential, "edited-private-key");
    credential.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => element<HTMLButtonElement>('[data-ui-action="discover-models"]').click());
  await act(async () => element<HTMLButtonElement>('[data-ui-action="cancel-provider-edit"]').click());
  const prompt = element('[role="alertdialog"]'), englishLabel = prompt.getAttribute("aria-label");
  await mounted.switchLanguage("zh-CN");
  expect(element('[role="alertdialog"]')).toBe(prompt);
  expect(prompt.getAttribute("aria-label")).not.toBe(englishLabel);
  expect(element('[data-ui-provider-form]')).toBe(form);
  expect(element('input[name="credential"]')).toBe(credential);
  expect(credential.value).toBe("edited-private-key");
  expect(element<HTMLInputElement>('input[name="conversationModelId"]').value).toBe("vendor/model-do-not-translate");
  await act(async () => pending.resolve({ kind: "assistant-host.provider-model-list", source: "provider", models: [{ id: "listed-raw-model" }] }));
  await act(async () => element<HTMLButtonElement>('[data-ui-action="keep-provider-draft"]').click());
  expect(document.activeElement).toBe(credential);
  expect(client.discoverProviderModels).toHaveBeenCalledExactlyOnceWith({ presetId: "openai", connectionId: "openai", credential: "edited-private-key" });
  expect(client.saveProvider).not.toHaveBeenCalled();
  await act(async () => form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })));
  expect(client.saveProvider).toHaveBeenCalledExactlyOnceWith({ connectionId: "openai", presetId: "openai", conversationModelId: "vendor/model-do-not-translate", credential: "edited-private-key", makeConversationActive: true });
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  expect(document.body.textContent).not.toContain("edited-private-key");
  expect(client.listProviders).toHaveBeenCalledTimes(1);
  expect(client.removeProvider).not.toHaveBeenCalled();
  expect(client.dispatchAction).not.toHaveBeenCalled();
});

it("keeps MCP request identity, open forms and pending conflict feedback across language changes", async () => {
  const servers: McpServerList = { kind: "assistant-host.mcp-servers", servers: [{ serverId: "raw.server", label: "Raw server name", enabled: true, configurationState: "valid", runtimeState: "ready", transport: "stdio", toolCount: 2, revision: 7 }] };
  const pending = deferred<McpServerMutationResult>();
  const client: McpSettingsClient = {
    listServers: vi.fn(async () => servers), updateServer: vi.fn(), readDetail: vi.fn(async () => ({ serverId: "raw.server", revision: 7, label: "Raw server name", enabled: true, connectTimeoutMs: 10000, requestTimeoutMs: 30000, transport: { kind: "stdio" as const, command: "node", args: [], cwd: "/workspace", environment: [] } })), catalog: vi.fn(async () => ({ capabilities: { tools: true, resources: false, prompts: false }, tools: [], resources: [], prompts: [] })),
    stageCredential: vi.fn(), saveServer: vi.fn(() => pending.promise), setServerEnabled: vi.fn(), removeServer: vi.fn(), reloadServers: vi.fn(),
  };
  const mounted = await render(<McpSection settings={client} />);
  await act(async () => element<HTMLButtonElement>('[data-ui-mcp-server="raw.server"] button').click());
  await act(async () => { const button = [...document.querySelectorAll("button")].find(b => b.textContent === "Edit connection"); if (!button) throw new Error("Missing edit action"); button.click(); });
  const form = element<HTMLFormElement>('[data-ui-mcp-form="edit"]');
  const name = element<HTMLInputElement>('input[name="label"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Edited raw name");
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  name.focus();
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-mcp-form="edit"]')).toBe(form);
  expect(document.activeElement).toBe(name);
  expect(name.value).toBe("Edited raw name");
  expect(document.body.textContent).toContain("编辑连接");
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(client.saveServer).toHaveBeenCalledExactlyOnceWith({ serverId: "raw.server", expectedRevision: 7, label: "Edited raw name", enabled: true, connectTimeoutMs: 10000, requestTimeoutMs: 30000, transport: { kind: "stdio", command: "node", args: [], cwd: "/workspace", environment: [] } });
  await mounted.switchLanguage("en");
  await act(async () => pending.resolve({ kind: "conflict", serverId: "raw.server", expectedRevision: 7, currentRevision: 8, servers, reloadOutcome: "unchanged" }));
  expect(element('[data-ui-mcp-error]').textContent).toContain("This server changed elsewhere.");
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-mcp-error]').textContent).toContain("此服务器已在其他位置更改");
  expect(element('[data-ui-mcp-form="edit"]')).toBe(form);
  expect(client.listServers).toHaveBeenCalledTimes(1);
  expect(client.saveServer).toHaveBeenCalledTimes(1);
  expect(client.updateServer).not.toHaveBeenCalled();
});

it("keeps extension review, expiry and approval identity while translating owned evidence", async () => {
  const approve = vi.fn(async () => {}), cancel = vi.fn(async () => {});
  const initialFocus = { current: null as HTMLButtonElement | null }, returnFocus = { current: null as HTMLButtonElement | null };
  const mounted = await render(<ReviewDialog review={{
    kind: "plugin.management.local-review", reviewId: "review-raw", pluginId: "raw.plugin", displayName: "Raw extension", version: "1.0.0",
    sourceKind: "local", signatureStatus: "unsigned", artifactSha256: "a".repeat(64), totalBytes: 2048, fileCount: 2,
    capabilities: ["resource.read"], commands: [{ id: "raw.command", title: "Raw command title" }],
    dependencies: [{ name: "raw-dependency", distribution: "bundled", loading: "lazy", observedBytes: 1 }], expiresAt: Date.now() + 120_000,
  }} busy={false} isBusy={() => false} error={settingsMessage("extensionInstallFailed")} initialFocus={initialFocus} returnFocus={returnFocus} approve={approve} cancel={cancel} />);
  const dialog = element('[data-ui-extension-review]');
  const focused = document.activeElement;
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-extension-review]')).toBe(dialog);
  expect(document.activeElement).toBe(focused);
  expect(dialog.textContent).toContain("未签名的本地代码");
  expect(dialog.textContent).toContain("读取资源");
  expect(dialog.textContent).toContain("2 个文件");
  expect(dialog.textContent).toContain("raw-dependency · 内置 · 按需加载");
  expect(dialog.textContent).toContain("Raw command title");
  expect(dialog.textContent).toContain("无法安装扩展");
  expect(approve).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
  await act(async () => element<HTMLButtonElement>('[data-ui-extension-approve]').click());
  expect(approve).toHaveBeenCalledTimes(1);
});

it("keeps schedule create identity, controlled drafts and selections across locale switches", async () => {
  const snapshot = partialSnapshot();
  const scheduleSettings: Snapshot["view"]["settings"]["schedules"] = { state: "ready", schedules: [], availability: {
    kind: "assistant.schedule-availability", state: "ready", reason: "configured",
    capabilities: { canList: true, canCreate: true, canEdit: true, canSetEnabled: true, canRemove: true },
  } };
  const dispatch = vi.fn();
  const mounted = await render(<SchedulesSection scheduleSettings={scheduleSettings} snapshot={snapshot} dispatch={dispatch} />);
  await act(async () => element<HTMLButtonElement>('[data-ui-schedule-create]').click());
  const form = element<HTMLFormElement>('[data-ui-schedule-form]');
  const prompt = element<HTMLTextAreaElement>('textarea[name="prompt"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(prompt, "Do not translate this prompt");
    prompt.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const intervalUnit = element<HTMLButtonElement>('[data-ui-select="intervalUnit"]');
  await chooseOption(intervalUnit, "days");
  await vi.waitFor(() => expect(document.activeElement).toBe(intervalUnit));
  prompt.focus();
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-schedule-form]')).toBe(form);
  expect(document.activeElement).toBe(prompt);
  expect(prompt.value).toBe("Do not translate this prompt");
  expect(element('[data-ui-select="intervalUnit"]').textContent).toContain("天");
  expect(dispatch).not.toHaveBeenCalled();
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const first = dispatch.mock.calls[0]![0];
  expect(first).toMatchObject({ type: "create-schedule", input: { definition: { prompt: "Do not translate this prompt", trigger: { kind: "interval", intervalMs: 86_400_000 } }, idempotencyKey: expect.any(String) } });
  await mounted.switchLanguage("en");
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(dispatch.mock.calls[1]![0]).toEqual(first);
});

it("translates canonical goal reasons and verification states without changing cancellation audit data", async () => {
  const goal: NonNullable<Snapshot["goal"]["goal"]> = {
    kind: "assistant.goal", goalId: "goal-raw", sessionId: "session-raw", revision: 8, state: "active", objective: "Raw objective",
    boundaries: [], constraints: [], successCriteria: [{ id: "criterion-raw", description: "Raw criterion" }],
    stopPolicy: { maxAttempts: 5, maxConsecutiveBlockedAttempts: 2 }, reason: { code: "verification_blocked" }, attemptCount: 1,
    attempts: [{ attemptId: "attempt-raw", attemptNumber: 1, inputId: "input-raw", turnId: "turn-raw", jobId: "job-raw", trigger: "initial", boundAt: 1,
      review: { disposition: "blocked", createdAt: 2 }, verifications: [{ requirementId: "verification-raw", result: "inconclusive", reason: "Raw verification reason", createdAt: 2 }] }],
    canPause: true, canResume: false, canCancel: true, createdAt: 1, updatedAt: 2,
  };
  const dispatch = vi.fn(async () => true);
  const mounted = await render(<WorkflowFixture snapshot={partialSnapshot({ goal: { kind: "web.goal", state: "active", goal } })} busy={false} dispatch={dispatch} onClose={vi.fn()} />);
  const article = element('[data-ui-goal="goal-raw"]');
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-goal="goal-raw"]')).toBe(article);
  expect(article.textContent).toContain("目标 · 进行中");
  expect(article.textContent).toContain("验证受阻");
  expect(article.textContent).toContain("第 1 次尝试");
  expect(article.textContent).toContain("无法判定: Raw verification reason");
  expect(article.textContent).toContain("Raw objective");
  expect(element<HTMLDetailsElement>('[data-ui-goal-history]').open).toBe(false);
  expect(dispatch).not.toHaveBeenCalled();
  const cancel = [...article.querySelectorAll("button")].find((button) => button.textContent === "取消")!;
  await act(async () => cancel.click());
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "cancel-goal", input: { goalId: "goal-raw", expectedRevision: 8, reason: "cancelled by user" } });
});

it("localizes only proven runtime continuation notices and preserves model-authored reasons", async () => {
  const goal: NonNullable<Snapshot["goal"]["goal"]> = {
    kind: "assistant.goal", goalId:"notice",sessionId:"session",revision:2,state:"active",objective:"Goal",boundaries:[],constraints:[],successCriteria:[],stopPolicy:{maxAttempts:5,maxConsecutiveBlockedAttempts:2},reason:{code:"created"},attemptCount:1,
    attempts:[{attemptId:"attempt",attemptNumber:1,inputId:"input",turnId:"turn",jobId:"job",trigger:"initial",boundAt:1,review:{disposition:"continue",createdAt:2},verifications:[{requirementId:"verification",result:"failed",reason:"Internal English audit reason",reasonCode:"provider_response_abandoned",createdAt:2}]}],
    canPause:true,canResume:false,canCancel:true,createdAt:1,updatedAt:2
  };
  const mounted=await render(<WorkflowFixture snapshot={partialSnapshot({goal:{kind:"web.goal",state:"active",goal}})} busy={false} dispatch={vi.fn(async()=>true)} onClose={vi.fn()}/>);
  expect(element("[data-ui-goal-verification]").textContent).toBe("Continued with completed tool results retained");
  await mounted.switchLanguage("zh-CN");
  expect(element("[data-ui-goal-verification]").textContent).toBe("已继续，保留此前完成的工具结果");
  expect(document.body.textContent).not.toContain("Internal English audit reason");
});

it("offers explicit verification retry in both languages without exposing raw failure details", async () => {
  const goal: NonNullable<Snapshot["goal"]["goal"]> = {
    kind: "assistant.goal", goalId: "goal-check", sessionId: "session", revision: 3, state: "paused", objective: "Write once",
    boundaries: [], constraints: [], successCriteria: [], stopPolicy: { maxAttempts: 3, maxConsecutiveBlockedAttempts: 1 },
    reason: { code: "verification_inconclusive", detail: "PRIVATE_JSON_PARSE_ERROR" }, attemptCount: 1, activeAttemptId: "attempt",
    attempts: [{ attemptId: "attempt", attemptNumber: 1, inputId: "input", turnId: "turn", jobId: "job", trigger: "initial", boundAt: 1, verifications: [] }],
    canPause: false, canResume: true, canCancel: true, createdAt: 1, updatedAt: 2,
  };
  const dispatch = vi.fn(async () => true);
  const snapshot = partialSnapshot({ goal: { kind: "web.goal", state: "paused", goal } });
  const mounted = await render(<><GoalProgress snapshot={snapshot} busy={false} dispatch={dispatch} onDetails={() => {}} /><WorkflowFixture snapshot={snapshot} busy={false} dispatch={dispatch} onClose={vi.fn()} /></>);
  expect(element('[data-ui-goal-progress]').textContent).toContain("Retry verification");
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-goal-progress]').textContent).toContain("核验未完成");
  expect(element('[data-ui-goal-progress]').textContent).toContain("重试核验");
  expect(document.body.textContent).not.toContain("PRIVATE_JSON_PARSE_ERROR");
  const retry = element<HTMLButtonElement>('[data-ui-goal-progress] [data-ui-action="resume-goal"]');
  await act(async () => retry.click());
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "resume-goal", input: { goalId: "goal-check", expectedRevision: 3 } });
});

it("keeps the exact plan execution identity across language changes and duplicate presses", async () => {
  const pending = deferred<boolean>();
  const dispatch = vi.fn(() => pending.promise);
  const snapshot = partialSnapshot({ conversation: { sessionId: "session-raw", operationId: "operation-raw", operation: { plan: { ready: true } } } as Snapshot["conversation"] });
  const implemented = vi.fn();
  const mounted = await render(<ImplementPlan snapshot={snapshot} dispatch={dispatch} onImplemented={implemented} />);
  const button = element<HTMLButtonElement>('[data-ui-action="implement-conversation-plan"]');
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-action="implement-conversation-plan"]')).toBe(button);
  expect(button.textContent).toContain("按此计划执行");
  await act(async () => { button.click(); button.click(); });
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.calls[0]).toEqual([{ type: "execute-plan-proposal", input: { conversation: { sessionId: "session-raw", operationId: "operation-raw" }, expectedRevision: 1, idempotencyKey: expect.any(String) } }]);
  await mounted.switchLanguage("en");
  expect(button.disabled).toBe(true);
  await act(async () => pending.resolve(true));
  expect(implemented).toHaveBeenCalledTimes(1);
});

it("retranslates a failed aside fallback while retaining its question and dismiss identity", async () => {
  const dispatch = vi.fn(async () => true);
  const mounted = await render(<WorkflowFixture kind="aside" snapshot={partialSnapshot({ sideQuery: { kind: "web.side-query", state: "failed", queryId: "query-raw", question: "Raw side question" } })} busy={false} dispatch={dispatch} onClose={vi.fn()} />);
  const article = element('[data-ui-side-query="query-raw"]');
  expect(element('[role="alert"]').textContent).toBe("Temporary question failed");
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-side-query="query-raw"]')).toBe(article);
  expect(element('[role="alert"]').textContent).toBe("临时提问失败");
  expect(article.textContent).toContain("Raw side question");
  expect(dispatch).not.toHaveBeenCalled();
  await act(async () => element<HTMLButtonElement>('[data-ui-action="dismiss-side-query"]').click());
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "dismiss-side-query", input: { queryId: "query-raw" } });
});

it("uses extension rejection reason codes and retranslates settled feedback without another review", async () => {
  const snapshot = partialSnapshot();
  const dispatch = vi.fn(async () => ({ ok: true as const, action: "request-local-plugin-review" as const, snapshot,
    output: { kind: "web.plugin-management-action" as const, action: "request-local-plugin-review" as const,
      result: { kind: "plugin.management.rejected" as const, reason: "review_expired" as const, message: "The Plugin review expired." } },
  }));
  const mounted = await render(<ExtensionsSection plugins={{ state: "ready", installs: [] }} dispatch={dispatch} />);
  await act(async () => element<HTMLButtonElement>('[data-ui-extension-add]').click());
  expect(element('[data-ui-extension-error]').textContent).toBe("The Plugin review expired.");
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-extension-error]').textContent).toBe("扩展审核已过期。");
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it("keeps palette selection, draft and raw third-party contributions while localizing controls", async () => {
  const input = projectCommandInput({ type: "object", additionalProperties: false, properties: { query: { type: "string", title: "Raw Query" } }, required: ["query"] });
  const snapshot = partialSnapshot();
  const command = { id: "vendor.command", name: "raw-command", title: "Raw title", handlerRef: "raw.handler", sourceKind: "plugin", sourceId: "raw.source", trust: "trusted", input };
  const commandSnapshot = { ...snapshot, view: { ...snapshot.view, commandPalette: { kind: "web.command-palette" as const, state: "ready" as const, message: "Raw catalog", diagnostics: [], rows: [command] } } };
  const dispatch = vi.fn(async () => true);
  const mounted = await render(<CommandPalette snapshot={commandSnapshot} open busy={false} dispatch={dispatch} returnFocusRef={{ current: null }} onClose={vi.fn()} />);
  await act(async () => element<HTMLButtonElement>('[data-ui-command="vendor.command"]').click());
  const draft = element<HTMLInputElement>('[data-ui-command-field="/query"] input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(draft, "Raw user input");
    draft.dispatchEvent(new Event("input", { bubbles: true }));
  });
  draft.focus();
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-command-field="/query"] input')).toBe(draft);
  expect(document.activeElement).toBe(draft);
  expect(draft.value).toBe("Raw user input");
  expect(document.body.textContent).toContain("Raw Query");
  expect(document.body.textContent).toContain("Raw title");
  expect(element<HTMLButtonElement>('[data-ui-command-input] button[type="submit"]').textContent).toBe("审核");
  expect(dispatch).not.toHaveBeenCalled();
  await act(async () => element<HTMLFormElement>('[data-ui-command-input]').dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "preview-command", input: { commandId: "vendor.command", input: { query: "Raw user input" } } });
});

it("translates boolean and empty-value chrome without changing schema values", async () => {
  const input = projectCommandInput({ type: "object", additionalProperties: false, properties: { raw: { type: "string", title: "Raw enum", enum: ["", "Keep Raw"] }, enabled: { type: "boolean", title: "Raw boolean", enum: [true, false] } }, required: ["raw", "enabled"] });
  if (input.mode !== "generated") throw new Error("Expected generated schema");
  const control = input.root;
  const changed = vi.fn();
  function Fields(): ReactNode {
    const [value, setValue] = useState<unknown>({ raw: "Keep Raw", enabled: true });
    return <CommandInputFields control={control} value={value} onChange={(next) => { changed(next); setValue(next); }} />;
  }
  const mounted = await render(<Fields />, "zh-CN");
  await chooseOption(element<HTMLButtonElement>('[aria-label="Raw enum"]'), "0");
  await chooseOption(element<HTMLButtonElement>('[aria-label="Raw boolean"]'), "false");
  expect(changed).toHaveBeenLastCalledWith({ raw: "", enabled: false });
  expect(element('[aria-label="Raw enum"]').textContent).toContain("空值");
  expect(element('[aria-label="Raw boolean"]').textContent).toContain("否");
  await mounted.switchLanguage("en");
  expect(element('[aria-label="Raw enum"]').textContent).toContain("Empty value");
  expect(changed).toHaveBeenCalledTimes(2);
});

function partialSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    settings: { ok: false }, status: { ok: false }, conversation: { sessionId: "session-raw" },
    plan: { proposal: { kind: "assistant.plan-proposal.no-selection" } }, goal: { state: "idle" }, sideQuery: { state: "idle" },
    view: { theme: "system", density: "comfortable", conversationCanSubmit: true, planCanGenerate: true, goalCanStart: true, sideQueryCanStart: true, settings: { profile: { endpoints: [] } }, commandPreview: {}, commandExecution: {} },
    ...overrides,
  } as Snapshot;
}

function element<T extends Element = HTMLElement>(selector: string): T {
  const result = document.querySelector<T>(selector);
  if (result === null) throw new Error(`Missing element: ${selector}`);
  return result;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

async function render(node: ReactNode, locale: AppLocale = "en") {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const i18n = createAppI18n(locale);
  await act(async () => root.render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>));
  return { switchLanguage: async (next: AppLocale) => { await act(async () => { await i18n.changeLanguage(next); }); } };
}

function WorkflowFixture(props: Omit<ComponentProps<typeof ConversationActionPanel>, "draft" | "changeDraft" | "narrow" | "returnFocus" | "onAdopt" | "kind"> & { kind?: "goal" | "aside" }): ReactNode {
  const [draft, setDraft] = useState<Readonly<Record<string, string>>>({});
  return <ConversationActionPanel kind="goal" narrow={false} returnFocus={{ current: null }} onAdopt={() => {}} {...props} draft={draft} changeDraft={(field, value, expected) => setDraft(previous => expected !== undefined && (previous[field] ?? "") !== expected ? previous : ({ ...previous, [field]: value }))} />;
}
async function editWorkflowField(field: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    const prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("keeps appearance choices canonical and retranslates them without resubmission", async () => {
  const dispatch = vi.fn(async () => false);
  const mounted = await render(<AppearanceSection snapshot={partialSnapshot()} dispatch={dispatch} />);
  const dark = element<HTMLButtonElement>('[data-ui-preference="theme"][data-ui-preference-value="dark"]');
  await act(async () => dark.click());
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "update-preferences", input: { preferences: { theme: "dark" } } });
  expect(dark.getAttribute("aria-pressed")).toBe("false");
  await mounted.switchLanguage("zh-CN");
  expect(element('[data-ui-preference="theme"][data-ui-preference-value="dark"]')).toBe(dark);
  expect(dark.textContent).toBe("深色");
  expect(element('[data-ui-preference="density"][data-ui-preference-value="compact"]').textContent).toBe("紧凑");
  expect(element('[role="alert"]').textContent).toBe("设置未能更新");
  expect(dispatch).toHaveBeenCalledTimes(1);
});
