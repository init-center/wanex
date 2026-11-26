// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { idleConversation } from "../src/application/conversation/projection.js";
import type { ConversationViewModel } from "../src/application/model.js";
import { ConversationFeedback } from "../src/ui/conversation/feedback.js";
import { stream } from "./support/stream.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { MessageActions } from "../src/ui/conversation/message-actions.js";

let root: Root;
let container: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  container.remove();
});
const running = (): ConversationViewModel => ({ ...idleConversation("session-one"), operationId: "op-one", state: "running", canCancel: true });
const render = async (conversation: ConversationViewModel): Promise<void> => {
  await act(async () => root.render(<ConversationFeedback conversation={conversation} dispatch={async () => true} />));
};

describe("conversation progress feedback", () => {
  it("offers the admitted successful reply's icon-only retry beside copy", async () => {
    const dispatch = vi.fn(async () => true);
    await act(async () => root.render(<MessageActions rowId="answer" text="Final answer" conversation={{ ...running(), state: "succeeded", canRegenerate: true }} dispatch={dispatch} />));
    const footer = container.querySelector('[data-ui-message-actions]')!;
    const copy = footer.querySelector('[data-ui-copy-message]')!;
    const retry = footer.querySelector<HTMLButtonElement>('[data-ui-action="regenerate-conversation"]');
    expect(retry).not.toBeNull();
    expect(copy.nextElementSibling).toBe(retry);
    expect(retry!.textContent).toBe("");
    await act(async () => retry!.click());
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "regenerate-conversation", input: { sessionId: "session-one", operationId: "op-one" } });
  });

  it.each([{ canRegenerate: false }, { canRegenerate: true, queuedMessages: [{ id: "queued" }] }])("does not invent successful retry authority: %j", async overrides => {
    await act(async () => root.render(<MessageActions rowId="answer" conversation={{ ...running(), state: "succeeded", ...overrides } as ConversationViewModel} dispatch={async () => true} />));
    const button = container.querySelector<HTMLButtonElement>('[data-ui-action="regenerate-conversation"]');
    if (overrides.canRegenerate) expect(button?.disabled).toBe(true);
    else expect(button).toBeNull();
  });
  it.each(["en", "zh-CN"] as const)("localizes request rejection in feedback and unfinished-reply cards in %s", async locale => {
    const conversation: ConversationViewModel = { ...running(), state: "failed", operation: {
      kind: "assistant.conversation-operation", sessionId: "session-one", operationId: "op-one", state: "failed", createdAt: 1, updatedAt: 2,
      transcript: { rows: [], totalRows: 0, truncated: false },
      capabilities: { terminal: true, cancellable: false, regeneratable: false, continuable: false, steerable: false },
      error: { code: "provider_request_rejected", category: "runtime", message: "private upstream text" }
    } };
    await act(async () => root.render(<AppLanguageProvider locale={locale}>
      <ConversationFeedback conversation={conversation} dispatch={async () => true} />
      <MessageActions rowId="partial" conversation={conversation} dispatch={async () => true} />
    </AppLanguageProvider>));
    const expected = locale === "en" ? "The model service rejected the request." : "模型服务拒绝了请求";
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(expected);
    expect(container.querySelector('[data-ui-incomplete-reply]')?.textContent).toContain(expected);
    expect(container.textContent).not.toMatch(/private upstream|attachments/);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("immediately shows a waiting status and uses one delayed hint rather than polling", async () => {
    await render(running());
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Waiting for response");
    await act(async () => vi.advanceTimersByTimeAsync(14_999));
    expect(container.textContent).not.toContain("longer than usual");
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(container.textContent).toContain("longer than usual");
    expect(container.textContent).toContain("stop");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resets the hint on content progress or operation changes, not snapshot refreshes", async () => {
    await render(running());
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    await render({ ...running() });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(container.textContent).toContain("longer than usual");
    await render({ ...running(), transientAssistant: stream("hello") });
    expect(container.querySelector('[data-ui-conversation-progress]')).toBeNull();
    await render({ ...running(), sessionId: "session-two", operationId: "op-two" });
    expect(container.textContent).toContain("Waiting for response");
    expect(container.textContent).not.toContain("longer than usual");
  });

  it.each(["idle", "succeeded", "cancelled", "waiting"] as const)("does not invent model activity for %s", async state => {
    await render({ ...running(), state });
    expect(container.textContent).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows interrupted provider recovery even when there is no tool to review", async () => {
    await render({ ...running(), state: "recovery_required" });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("not been automatically retried");
    expect(container.querySelector('[data-ui-conversation-progress]')).toBeNull();
  });

  it("replaces pending activity with safe error feedback on failure", async () => {
    await render(running());
    await render({ ...running(), state: "failed", message: "The model service did not respond in time. Your message is saved." });
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("message is saved");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("distinguishes queueing and stopping from waiting on a model", async () => {
    await render({ ...running(), state: "queued" });
    expect(container.textContent).toContain("queued");
    await render({ ...running(), state: "cancel_requested" });
    expect(container.textContent).toContain("Stopping");
    expect(vi.getTimerCount()).toBe(0);
  });
});


it.each(["en", "zh-CN"] as const)("localizes semantic provider failure categories in both surfaces in %s", async locale => {
  const cases = [
    ["provider_timeout", "did not respond in time", "响应超时"],
    ["provider_network", "Could not connect", "无法连接"],
    ["provider_server", "returned an error", "暂时出错"],
    ["provider_rate_limit", "rate limiting", "过于频繁"],
    ["provider_access_denied", "access was denied", "拒绝访问"],
    ["provider_not_found", "was not found", "未找到模型"],
    ["provider_protocol", "invalid response", "无效响应"],
    ["provider_conflict", "cannot process", "无法处理"],
  ] as const;
  for (const [code, en, zh] of cases) {
    const conversation: ConversationViewModel = { ...running(), state: "failed", operation: {
      kind: "assistant.conversation-operation", sessionId: "session-one", operationId: "op-one", state: "failed", createdAt: 1, updatedAt: 2,
      transcript: { rows: [], totalRows: 0, truncated: false },
      capabilities: { terminal: true, cancellable: false, regeneratable: false, continuable: false, steerable: false },
      error: { code, category: "runtime", message: "DO_NOT_RENDER_SERVER_COPY" },
    } };
    await act(async () => root.render(<AppLanguageProvider locale={locale}>
      <ConversationFeedback conversation={conversation} dispatch={async () => true} />
      <MessageActions rowId="partial" conversation={conversation} dispatch={async () => true} />
    </AppLanguageProvider>));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(locale === "en" ? en : zh);
    expect(container.querySelector('[data-ui-incomplete-reply]')?.textContent).toContain(locale === "en" ? en : zh);
    expect(container.textContent).not.toContain("DO_NOT_RENDER_SERVER_COPY");
  }
});
