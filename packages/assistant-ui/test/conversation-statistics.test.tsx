// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { ConversationStatistics } from "../src/ui/conversation/statistics.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";

let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); const host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("hides absent statistics and never fabricates tokens, cache percentage or TTFT", async () => {
  await act(async () => root.render(<ConversationStatistics statistics={undefined} />));
  expect(document.querySelector("button")).toBeNull();
  await act(async () => root.render(<ConversationStatistics statistics={{ scope: "session", turns: 2, steps: 4, providerInvocations: 3, reportedInvocations: 2 }} />));
  expect(document.body.textContent).toContain("2 runs 4 steps");
  expect(document.body.textContent).not.toMatch(/0 tok|%|TTFT/);
  const trigger = document.querySelector<HTMLButtonElement>("button")!;
  await act(async () => trigger.click());
  expect(document.querySelector('[data-ui-statistics-details]')?.textContent).not.toContain("calls reported usage");
  expect(document.querySelector('[data-ui-statistics-details]')?.textContent).toContain("Session statistics");
  expect(document.querySelector('[data-ui-statistics-details]')?.textContent).toContain("Runs2Steps4");
});

it("keeps a passive footer slot through delayed, missing and restored usage", async () => {
  const dispatchAction = vi.fn();
  const client = { dispatchAction, readSnapshot: vi.fn() };
  const render = (statistics: Parameters<typeof ConversationStatistics>[0]["statistics"]) => act(async () =>
    root.render(<ConversationStatistics client={client} statistics={statistics} reserveSpace />));
  await render(undefined);
  const slot = document.querySelector("[data-ui-statistics-slot]");
  expect(slot).not.toBeNull();
  expect(slot?.textContent).toBe("");
  expect(slot?.querySelector("button, [tabindex], [role=status], [aria-live]")).toBeNull();
  expect(dispatchAction).not.toHaveBeenCalled();
  await render({ scope: "session", turns: 1, steps: 2, providerInvocations: 1, reportedInvocations: 1, totalTokens: 1200 });
  expect(document.querySelector("[data-ui-statistics-slot]")).toBe(slot);
  expect(document.querySelector("[data-ui-conversation-statistics]")).not.toBeNull();
  await render(undefined);
  expect(document.querySelector("[data-ui-statistics-slot]")).toBe(slot);
  expect(slot?.textContent).toBe("");
  expect(slot?.querySelector("button")).toBeNull();
});

it("does not query compression for a hidden statistics owner and starts tracking when usage appears", async () => {
  const snapshot = {} as import("../src/application/model.js").Snapshot;
  const dispatchAction = vi.fn(async (action: import("../src/application/model.js").Action) => ({
    ok: true as const, action: action.type, snapshot,
    output: { kind: "web.context-compaction" as const, result: { kind: "assistant.context-compaction" as const, sessionId: "session", state: "idle" as const, canCompact: false } },
  }));
  const client = { dispatchAction, readSnapshot: vi.fn() };
  const empty = { scope: "session" as const, turns: 0, steps: 0, providerInvocations: 0, reportedInvocations: 0 };
  await act(async () => root.render(<ConversationStatistics client={client} sessionId="session" statistics={undefined} />));
  await act(async () => root.render(<ConversationStatistics client={client} sessionId="session" statistics={empty} />));
  expect(dispatchAction).not.toHaveBeenCalled();
  await act(async () => root.render(<ConversationStatistics client={client} sessionId="session" statistics={{ ...empty, providerInvocations: 1 }} />));
  expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({ type: "read-context-compaction", input: { sessionId: "session" } });
});

it.each(["en", "zh-CN"] as const)("keeps cumulative figures without a coverage subtitle in either %s popover", async locale => {
  await act(async () => root.render(<AppLanguageProvider locale={locale}><ConversationStatistics statistics={{
    scope: "session", turns: 2, steps: 4, providerInvocations: 3, reportedInvocations: 2,
    totalTokens: 1200, inputTokens: 1000, outputTokens: 200, durationMs: 1500,
  }} /></AppLanguageProvider>));
  for (const kind of ["performance", "usage"]) {
    const trigger = document.querySelector<HTMLButtonElement>(`[data-ui-statistics-trigger="${kind}"]`)!;
    await act(async () => trigger.click());
    const content = document.querySelector('[data-ui-statistics-details]')?.textContent;
    expect(content).not.toMatch(/calls reported usage|次调用已报告用量|2 \/ 3/);
    if (kind === "performance") expect(content).toContain(locale === "en" ? "Cumulative model request time1.5 s" : "模型请求累计用时1.5 秒");
    else {
      expect(content).toContain(locale === "en" ? "Total1,200 tok" : "累计用量1,200 tok");
      expect(content).toContain("1,000 tok");
      expect(content).toContain("200 tok");
      expect(content).not.toMatch(/Cache|缓存|Reasoning|思考/);
    }
  }
});

it("keeps explicit zero usage and shows current context composition without explanatory noise", async () => {
  await act(async () => root.render(<ConversationStatistics statistics={{ scope: "session", turns: 1, steps: 1, providerInvocations: 1, reportedInvocations: 1, inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheInputTokens: 0, durationMs: 1000, toolDurationMs: 200, ttftDurationMs: 150, ttftSteps: 1, decodeDurationMs: 850, decodeTokens: 850, cacheReadTokens: 0,
    contextUsage: { systemPromptTokens: 100, toolDefinitionTokens: 200, conversationTokens: 300, inputTokens: 600, contextWindowTokens: 1000 } }} />));
  const usage = document.querySelector<HTMLButtonElement>('[data-ui-statistics-trigger="usage"]')!;
  await act(async () => usage.click());
  const content = document.querySelector('[data-ui-statistics-details]')?.textContent;
  expect(content).toContain("Input0 tok"); expect(content).toContain("Output0 tok");
  expect(content).not.toContain("%");
  const performance = document.querySelector<HTMLButtonElement>('[data-ui-statistics-trigger="performance"]')!;
  await act(async () => performance.click());
  const performanceDetails = document.querySelector('[data-ui-statistics-details]')?.textContent;
  expect(performanceDetails).toContain("Tool time0.2 s");
  expect(performanceDetails).toContain("Average time to first token0.2 s");
  expect(performanceDetails).toContain("Average output rate1,000 tok/s");
  const context = document.querySelector<HTMLButtonElement>('[data-ui-statistics-trigger="context"]')!;
  expect(context.querySelector("[data-ui-context-moon]")?.getAttribute("data-ui-context-moon")).toBe("60");
  expect(context.querySelector('[data-ui-context-moon] [data-ui-moon="usage"]')?.getAttribute("data-phase")).toBe("0.6");
  await act(async () => context.click());
  const contextDetails = document.querySelector('[data-ui-statistics-details]')?.textContent;
  expect(document.querySelector('[data-ui-statistics-details] h2')?.getAttribute("aria-label")).toBe("Context used 60%");
  expect(document.querySelector('[data-ui-statistics-details] button')).toBeNull();
  expect(contextDetails).not.toContain("How context is estimated");
  expect(contextDetails).toContain("~600 / 1K");
  expect(context.textContent).not.toMatch(/~|约/);
  expect(contextDetails).toContain("System prompt~100 tok");
  expect(contextDetails).toContain("Tool definitions~200 tok");
  expect(contextDetails).toContain("Messages~300 tok");
  const segments = document.querySelectorAll<HTMLElement>("[data-ui-context-segment]");
  expect(segments).toHaveLength(3);
  const segmentWidth = Array.from(segments)
    .reduce((sum, segment) => sum + Number.parseFloat(segment.style.width), 0);
  expect(segmentWidth).toBeCloseTo(60);
  expect(document.querySelectorAll("[data-ui-context-part]")).toHaveLength(3);
  expect(document.querySelectorAll("[data-ui-context-part] progress")).toHaveLength(0);
  expect(document.querySelectorAll("[data-ui-context-swatch]")).toHaveLength(3);
  expect(document.body.textContent).not.toContain("billing total");
  expect(document.body.textContent).not.toContain("includes waiting");
});

it("preserves an open context reader across updates, resets capacity and retains exact zero segments", async () => {
  const render = async (messages: number, capacity = 1000) => {
    await act(async () => root.render(<ConversationStatistics statistics={{
      scope: "session", turns: 2, steps: 3, providerInvocations: 3, reportedInvocations: 3,
      contextUsage: { systemPromptTokens: 0, toolDefinitionTokens: 0, conversationTokens: messages,
        inputTokens: messages, contextWindowTokens: capacity },
    }} />));
  };
  await render(600);
  const trigger = document.querySelector<HTMLButtonElement>('[data-ui-statistics-trigger="context"]')!;
  await act(async () => trigger.click());
  const popup = document.querySelector('[data-ui-statistics-details]');
  const ring = trigger.querySelector('[data-ui-context-moon]');
  const messages = document.querySelector('[data-ui-context-segment="messages"]');
  await render(100);
  expect(document.querySelector('[data-ui-statistics-details]')).toBe(popup);
  expect(trigger.querySelector('[data-ui-context-moon]')).toBe(ring);
  expect(document.querySelector('[data-ui-context-segment="messages"]')).toBe(messages);
  expect(popup?.querySelector("h2")?.getAttribute("aria-label")).toBe("Context used 10%");
  await render(100, 2000);
  expect(document.querySelector('[data-ui-statistics-details]')).toBe(popup);
  expect(trigger.querySelector('[data-ui-context-moon]')).not.toBe(ring);
  expect(popup?.querySelector("h2")?.getAttribute("aria-label")).toBe("Context used 5%");
  await render(0, 2000);
  expect(popup?.querySelector("h2")?.getAttribute("aria-label")).toBe("Context used 0%");
  expect(Array.from(document.querySelectorAll<HTMLElement>('[data-ui-context-segment]'), node => node.style.width)).toEqual(["0%", "0%", "0%"]);
});

it("never rounds a partial cache hit to 100% or marks reported usage approximate", async () => {
  await act(async () => root.render(<ConversationStatistics statistics={{ scope: "session", turns: 1, steps: 1, providerInvocations: 1, reportedInvocations: 1,
    inputTokens: 100000, outputTokens: 20, totalTokens: 100020, cacheReadTokens: 99999, cacheInputTokens: 100000 }} />));
  const usage = document.querySelector<HTMLButtonElement>('[data-ui-statistics-trigger="usage"]')!;
  expect(usage.textContent).toContain("99.999%");
  await act(async () => usage.click());
  expect(document.querySelector('[data-ui-statistics-details]')?.textContent).toContain("100,020 tok");
  expect(document.querySelector('[data-ui-statistics-details]')?.textContent).not.toContain("~");
});

it("keeps compression progress and completion refresh alive via SSE while its popover is closed", async () => {
  vi.useFakeTimers();
  let result: import("@wanex/assistant").ContextCompactionResult = {kind:"assistant.context-compaction",sessionId:"session",state:"running",canCompact:false,operationId:"job",attempt:2};
  const snapshot = {} as import("../src/application/model.js").Snapshot;
  const onSnapshot = vi.fn();
  const listeners = new Set<(event: import("../src/client/contracts.js").ClientEvent) => void>();
  const dispatchAction = vi.fn(async (action: import("../src/application/model.js").Action) => action.type === "refresh-conversation"
    ? {ok:true as const,action:action.type,snapshot} : {ok:true as const,action:action.type,snapshot,output:{kind:"web.context-compaction" as const,result}});
  const client: import("../src/client/contracts.js").Client = {
    dispatchAction,
    readSnapshot: vi.fn(),
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  try {
    await act(async () => root.render(<ConversationStatistics client={client} sessionId="session" onSnapshot={onSnapshot} statistics={{scope:"session",turns:3,steps:3,providerInvocations:3,reportedInvocations:3,contextUsage:{inputTokens:300,systemPromptTokens:0,toolDefinitionTokens:0,conversationTokens:300,contextWindowTokens:1000}}}/>));
    const trigger = document.querySelector<HTMLButtonElement>('[data-ui-statistics-trigger="context"]')!;
    expect(trigger.textContent).toContain("Retrying compression");
    expect(trigger.querySelector('[data-ui-moon="working"]')).not.toBeNull();
    expect(document.querySelector("[data-ui-compact-context]")).toBeNull();
    const beforeAdvance = dispatchAction.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(dispatchAction).toHaveBeenCalledTimes(beforeAdvance);
    result = {...result,state:"succeeded"};
    await act(async () => {
      for (const listener of listeners) listener({ kind: "snapshot-invalidated" });
      await Promise.resolve();
    });
    expect(onSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot);
    expect(trigger.textContent).toContain("Context 30%");
    expect(trigger.querySelector('[data-ui-moon="usage"]')).not.toBeNull();
    expect(document.querySelector("[data-ui-compact-context]")).toBeNull();
  } finally {vi.useRealTimers();}
});

it("retains active and completed compression identity while optional statistics are reloading", async () => {
  vi.useFakeTimers();
  let result: import("@wanex/assistant").ContextCompactionResult = { kind: "assistant.context-compaction", sessionId: "session", state: "running", canCompact: false, operationId: "job" };
  const snapshot = {} as import("../src/application/model.js").Snapshot;
  const onSnapshot = vi.fn();
  const dispatchAction = vi.fn(async (action: import("../src/application/model.js").Action) => action.type === "refresh-conversation"
    ? { ok: true as const, action: action.type, snapshot } : { ok: true as const, action: action.type, snapshot, output: { kind: "web.context-compaction" as const, result } });
  const client = { dispatchAction, readSnapshot: vi.fn() };
  const statistics = { scope: "session" as const, turns: 3, steps: 3, providerInvocations: 3, reportedInvocations: 3 };
  const render = (visible: boolean, sessionId = "session") => act(async () => root.render(<ConversationStatistics client={client} sessionId={sessionId} onSnapshot={onSnapshot} statistics={visible ? statistics : undefined} />));
  try {
    await render(true);
    await render(false);
    const requests = dispatchAction.mock.calls.length;
    result = { ...result, state: "succeeded" };
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(dispatchAction).toHaveBeenCalledTimes(requests);
    expect(document.querySelector("[data-ui-conversation-statistics]")).toBeNull();
    await render(true);
    expect(onSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot);
    await render(false);
    await render(true);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    // A real session switch forgets the previous owner, even with a reused job ID.
    result = { ...result, sessionId: "other" };
    await render(true, "other");
    expect(onSnapshot).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
