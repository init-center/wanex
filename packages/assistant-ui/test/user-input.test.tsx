// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { UserInputCard } from "../src/ui/composer/user-input.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import type { ConversationOperationReadModel } from "@wanex/assistant";

let root: Root | undefined;
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); vi.unstubAllGlobals(); });
const request = { requestId: "opaque", state: "pending", questions: [{id:"scope",question:"选择范围",options:[{id:"one",label:"当前页面"},{id:"all",label:"整个应用"}]}] } satisfies NonNullable<ConversationOperationReadModel["userInputs"]>[number];
function button(name: string) { const result = [...document.querySelectorAll("button")].find(button => button.textContent === name || button.getAttribute("aria-label") === name); if (!result) throw new Error(name); return result; }
async function mount(options: Partial<Parameters<typeof UserInputCard>[0]> = {}) {
  const node = document.createElement("div"); document.body.append(node); root = createRoot(node);
  await act(async () => root!.render(createElement(AppLanguageProvider,{locale:"zh-CN",children:createElement(UserInputCard,{
    request,sessionId:"session",dispatch:async()=>true,drafts:new Map(),onStop:()=>{},...options,
  })})));
}
it("requires a deliberate choice, fences repeated sends, and preserves drafts across collapse/remount", async () => {
  const drafts = new Map();
  let release!: (value: boolean) => void;
  const dispatch = vi.fn(() => new Promise<boolean>(resolve => {release=resolve}));
  await mount({drafts,dispatch});
  expect(document.querySelector("input:checked")).toBeNull();
  expect(button("发送").disabled).toBe(true);
  await act(async () => (document.querySelector('input[value="one"]') as HTMLInputElement).click());
  expect(dispatch).not.toHaveBeenCalled();
  await act(async () => button("收起问题").click());
  expect(document.querySelector("[data-ui-user-input-collapsed]")).not.toBeNull();
  await act(async () => button("等待你回答").click());
  expect((document.querySelector('input[value="one"]') as HTMLInputElement).checked).toBe(true);
  await act(async () => root!.unmount()); root=undefined;
  await mount({drafts,dispatch});
  expect((document.querySelector('input[value="one"]') as HTMLInputElement).checked).toBe(true);
  await act(async () => { button("发送").click(); button("发送").click(); });
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.calls[0]).toEqual([{type:"answer-conversation-question",input:{sessionId:"session",requestId:"opaque",response:{status:"answered",answers:[{questionId:"scope",optionId:"one"}]}}}]);
  await act(async () => release(true));
  expect(drafts.size).toBe(0);
});
it("keeps failed answers for retry, while stop and skip remain separate", async () => {
  const dispatch = vi.fn(async () => false), onStop=vi.fn();
  await mount({dispatch,onStop});
  await act(async () => button("停止").click());
  expect(onStop).toHaveBeenCalledOnce(); expect(dispatch).not.toHaveBeenCalled();
  await act(async () => button("跳过").click());
  expect(dispatch.mock.calls[0]).toEqual([{type:"answer-conversation-question",input:{sessionId:"session",requestId:"opaque",response:{status:"skipped",answers:[]}}}]);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("草稿已保留");
  expect(button("跳过").disabled).toBe(false);
});
it("retains answers between questions and never submits a partial response", async () => {
  const dispatch = vi.fn(async () => true);
  await mount({dispatch,request:{...request,questions:[...request.questions,{id:"style",question:"选择样式",options:[{id:"round",label:"圆润"}]}]}});
  await act(async () => (document.querySelector('input[value="one"]') as HTMLInputElement).click());
  await act(async () => button("下一题").click());
  expect(dispatch).not.toHaveBeenCalled();
  expect(button("核对回答").disabled).toBe(true);
  await act(async () => (document.querySelector('input[value="round"]') as HTMLInputElement).click());
  await act(async () => button("上一题").click());
  expect((document.querySelector('input[value="one"]') as HTMLInputElement).checked).toBe(true);
  await act(async () => button("下一题").click());
  await act(async () => button("核对回答").click());
  expect(dispatch).not.toHaveBeenCalled();
  expect(document.querySelector("[data-ui-question-review]")?.textContent).toContain("圆润");
  await act(async () => button("发送").click());
  expect(dispatch).toHaveBeenCalledOnce();
});
it("supports text-only answers, handles a rejected transport and retains the answer for retry", async () => {
  const dispatch = vi.fn().mockRejectedValueOnce(new Error("Disconnected")).mockResolvedValue(true);
  const drafts = new Map();
  await mount({ dispatch, drafts, request: { ...request, questions: [{ id: "scope", question: "说明范围", options: [] }] } });
  const textarea = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "仅当前页面");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("发送").click());
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  expect(textarea.value).toBe("仅当前页面");
  expect(drafts.size).toBe(1);
  await act(async () => button("发送").click());
  expect(dispatch).toHaveBeenLastCalledWith({ type: "answer-conversation-question", input: {
    sessionId: "session", requestId: "opaque", response: { status: "answered", answers: [{ questionId: "scope", text: "仅当前页面" }] },
  } });
  expect(drafts.size).toBe(0);
});
