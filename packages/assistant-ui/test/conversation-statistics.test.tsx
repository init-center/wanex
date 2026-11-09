// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { ConversationStatistics } from "../src/ui/conversation/statistics.js";

let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); const host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("hides absent statistics and never fabricates tokens, cache percentage or TTFT", async () => {
  await act(async () => root.render(<ConversationStatistics statistics={undefined} />));
  expect(document.querySelector("button")).toBeNull();
  await act(async () => root.render(<ConversationStatistics statistics={{ scope: "session", turns: 2, steps: 4, providerInvocations: 3, reportedInvocations: 2 }} />));
  expect(document.body.textContent).toContain("2 turns 4 steps");
  expect(document.body.textContent).not.toMatch(/0 tok|%|TTFT/);
  const trigger = document.querySelector<HTMLButtonElement>("button")!;
  await act(async () => trigger.click());
  expect(document.querySelector('[data-ui-statistics-details]')?.textContent).toContain("2 / 3 calls reported usage");
  expect(document.querySelector('[data-ui-statistics-details]')?.textContent).toContain("Session statistics");
});

it("keeps explicit zero usage and shows current context composition without explanatory noise", async () => {
  await act(async () => root.render(<ConversationStatistics statistics={{ scope: "session", turns: 1, steps: 1, providerInvocations: 1, reportedInvocations: 1, inputTokens: 0, outputTokens: 0, durationMs: 1000, toolDurationMs: 200, ttftDurationMs: 150, ttftSteps: 1, decodeDurationMs: 850, decodeTokens: 850, cacheReadTokens: 0,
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
  expect(context.querySelector("[data-ui-context-ring]")?.getAttribute("data-ui-context-ring")).toBe("60");
  expect(context.querySelectorAll("[data-ui-context-ring] circle")).toHaveLength(2);
  await act(async () => context.click());
  const contextDetails = document.querySelector('[data-ui-statistics-details]')?.textContent;
  expect(contextDetails).toContain("Context used 60%");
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
  const ring = trigger.querySelector('[data-ui-context-ring]');
  const messages = document.querySelector('[data-ui-context-segment="messages"]');
  await render(100);
  expect(document.querySelector('[data-ui-statistics-details]')).toBe(popup);
  expect(trigger.querySelector('[data-ui-context-ring]')).toBe(ring);
  expect(document.querySelector('[data-ui-context-segment="messages"]')).toBe(messages);
  expect(popup?.textContent).toContain("Context used 10%");
  await render(100, 2000);
  expect(document.querySelector('[data-ui-statistics-details]')).toBe(popup);
  expect(trigger.querySelector('[data-ui-context-ring]')).not.toBe(ring);
  expect(popup?.textContent).toContain("Context used 5%");
  await render(0, 2000);
  expect(popup?.textContent).toContain("Context used 0%");
  expect(Array.from(document.querySelectorAll<HTMLElement>('[data-ui-context-segment]'), node => node.style.width)).toEqual(["0%", "0%", "0%"]);
});
