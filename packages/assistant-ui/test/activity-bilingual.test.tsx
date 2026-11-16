import { disclosureOpen, setDisclosureOpen } from "./support/disclosure.js";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import type { Client } from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ToolActivity, type ConversationToolPart } from "../src/ui/conversation/tool-activity.js";
import { OperationDetailContext } from "../src/ui/conversation/operation-details.js";
import { ApprovalPanel } from "../src/ui/conversation/approval.js";
import { RecoveryPanel } from "../src/ui/conversation/recovery.js";
import type { ConversationViewModel, Snapshot } from "../src/application/model.js";
import { chooseOption } from "./support/select.js";

it("changes trusted semantic labels without changing evidence, target, disclosures or detail reads", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div"); document.body.append(node);
  const root = createRoot(node);
  const tool: ConversationToolPart = { key: "read:exact", type: "tool", name: "workspace_read_text", state: "succeeded", detailRef: "call:exact",
    presentation: { summary: "Read file", action: "read", targets: ["README.md"], details: [{ label: "Outcome", value: "Completed" }] },
    activityMessages: { summary: { code: "read_file" }, detailBody: "operation", details: [{ label: { type: "message", message: { code: "outcome" } }, value: { type: "message", message: { code: "completed" } } }] },
  };
  const dispatchAction = vi.fn(async () => ({ ok: true, output: { kind: "web.operation-detail", result: {
    kind: "assistant.operation-detail", detailRef: "call:exact", revision: "1",
    blocks: [{ type: "text", title: "Returned file content", text: "Original content / 原始内容", truncated: false }],
    blockMessages: [{ blockIndex: 0, code: "returned_file_content" }],
  } } }));
  const client = { dispatchAction } as unknown as Client;
  const context = { client, sessionId: "session", accessKey: "unchanged" };
  const render = async (locale: "en" | "zh-CN") => act(async () => root.render(<AppLanguageProvider locale={locale}><OperationDetailContext.Provider value={context}><ToolActivity tools={[tool]} /></OperationDetailContext.Provider></AppLanguageProvider>));
  try {
    await render("en");
    const details = node.querySelector<HTMLElement>('[data-ui-tool-details]')!;
    await act(async () => { setDisclosureOpen(details, true);  });
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({ type: "read-operation-detail", input: { sessionId: "session", detailRef: "call:exact" } });
    const content = node.querySelector("code");
    await render("zh-CN");
    expect(node.textContent).toContain("读取文件"); expect(node.textContent).toContain("返回的文件内容");
    expect(node.textContent).toContain("README.md"); expect(node.textContent).toContain("Original content / 原始内容");
    expect(node.querySelector('[data-ui-tool-details]')).toBe(details); expect(disclosureOpen(details)).toBe(true);
    expect(node.querySelector("code")).toBe(content); expect(dispatchAction).toHaveBeenCalledTimes(1);
    expect(node.querySelector(".operation-metadata")).toBeNull();
    expect(tool.presentation?.summary).toBe("Read file"); expect(tool.presentation?.details?.[0]?.label).toBe("Outcome");
  } finally { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); }
});

it("leaves custom tool names, targets and authored summaries verbatim", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div"); document.body.append(node); const root = createRoot(node);
  try {
    await act(async () => root.render(<AppLanguageProvider locale="zh-CN"><ToolActivity tools={[{ key: "custom", type: "tool", name: "workspace_read_text", state: "succeeded", presentation: { summary: "Read file", targets: ["My 文件.txt"], details: [{ label: "User label", value: "3 parsed rows" }] } }]} /></AppLanguageProvider>));
    expect(node.textContent).toContain("Read file"); expect(node.textContent).toContain("User label"); expect(node.textContent).toContain("3 parsed rows"); expect(node.textContent).toContain("My 文件.txt");
    expect(node.textContent).not.toContain("读取文件");
  } finally { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); }
});

it("omits a summary that only repeats the row state", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div"); document.body.append(node); const root = createRoot(node);
  try {
    await act(async () => root.render(<AppLanguageProvider locale="zh-CN"><ToolActivity tools={[{ key: "failed", type: "tool", name: "workspace_read_text", state: "failed", presentation: { action: "read", summary: "Read file", targets: ["README.md"] }, activityMessages: { summary: { code: "read_file" }, details: [{ label: { type: "message", message: { code: "outcome" } }, value: { type: "message", message: { code: "failed" } } }] } }]} /></AppLanguageProvider>));
    expect(node.textContent).toContain("读取文件");
    expect(node.textContent).toContain("失败");
    expect(node.querySelector('[data-ui-tool-details]')).toBeNull();
    expect(node.textContent).not.toContain("摘要");
  } finally { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); }
});

it("localizes scoped approval without changing its revision, decision, scope or audit reason", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div"); document.body.append(node); const root = createRoot(node);
  const snapshot = { conversation: { sessionId: "session", operation: { approvals: { items: [{
    approvalId: "approval", approvalRevision: 7,
    tool: { name: "workspace_request_access", title: "Request folder access", titleMessage: { code: "request_access" }, risk: "mutating", idempotent: false },
    presentation: { summary: "Allow access?", details: [{ label: "Scope", value: "session" }] },
    presentationMessages: { summary: { code: "allow_access_session" }, details: [{ label: { type: "message", message: { code: "scope" } }, value: { type: "message", message: { code: "session" } } }] },
    availableDecisions: ["approve_once", "deny"],
  }] } } } } as unknown as Snapshot;
  const dispatch = vi.fn(async () => false);
  try {
    await act(async () => root.render(<AppLanguageProvider locale="en"><ApprovalPanel snapshot={snapshot} dispatch={dispatch} /></AppLanguageProvider>));
    const metadataLabel = node.querySelector("dt");
    await act(async () => root.render(<AppLanguageProvider locale="zh-CN"><ApprovalPanel snapshot={snapshot} dispatch={dispatch} /></AppLanguageProvider>));
    expect(node.querySelector("dt")).toBe(metadataLabel); expect(metadataLabel?.textContent).toBe("授权范围");
    expect(node.textContent).toContain("申请文件夹访问权限");
    expect(node.textContent).toContain("允许此对话访问该工作区目录吗？");
    expect(dispatch).not.toHaveBeenCalled();
    await act(async () => node.querySelector<HTMLButtonElement>('[data-ui-approval-scope="session"]')!.click());
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "resolve-conversation-approval", input: { sessionId: "session", approvalId: "approval", expectedApprovalRevision: 7, decision: "approve_once", workspaceScope: "session", reason: "User allowed this directory for this conversation" } });
  } finally { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); }
});

it("does not replace recovery observations or dispatch a review on language changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div"); document.body.append(node); const root = createRoot(node);
  const conversation = { state: "recovery_required", sessionId: "session", operation: { recovery: { items: [{
    recoveryId: "review", recoveryRevision: 9,
    tool: { name: "workspace_apply_changeset", title: "Apply text changes", titleMessage: { code: "apply_changes" }, risk: "mutating", idempotent: false },
    evidence: { message: "Original execution diagnostic" }, attempts: [], availableDecisions: ["confirm_succeeded", "confirm_failed", "abandon_turn"],
  }] } } } as unknown as ConversationViewModel;
  const dispatch = vi.fn(async () => false);
  const render = async (locale: "en" | "zh-CN") => act(async () => root.render(<AppLanguageProvider locale={locale}><RecoveryPanel conversation={conversation} dispatch={dispatch} /></AppLanguageProvider>));
  try {
    await render("en");
    expect(node.querySelector('form')).toBeNull();
    await act(async () => node.querySelector<HTMLElement>('[data-ui-recovery-details] > [data-ui-disclosure-trigger]')!.click());
    await act(async () => node.querySelector<HTMLElement>('[data-ui-recovery-advanced] > [data-ui-disclosure-trigger]')!.click());
    await chooseOption(node.querySelector<HTMLButtonElement>('[role="combobox"]')!, 'confirm_succeeded');
    const observation = node.querySelector("textarea")!;
    expect(node.querySelector('input:not([aria-hidden="true"])')).toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(observation, "Actually observed / 已核实");
      observation.dispatchEvent(new Event("input", { bubbles: true }));
    });
    observation.focus();
    await render("zh-CN");
    expect(node.querySelector("textarea")).toBe(observation); expect(document.activeElement).toBe(observation);
    expect(observation.value).toBe("Actually observed / 已核实");
    expect(node.querySelector('input:not([aria-hidden="true"])')).toBeNull();
    expect(node.textContent).toContain("应用文本更改"); expect(node.textContent).toContain("Original execution diagnostic");
    expect(dispatch).not.toHaveBeenCalled();
    await act(async () => node.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "resolve-conversation-recovery", input: { recoveryId: "review", expectedRecoveryRevision: 9, decision: "confirm_succeeded", reason: "用户人工确认此操作已成功。", sessionId: "session", content: [{ type: "text", text: "Actually observed / 已核实" }] } });
  } finally { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); }
});
