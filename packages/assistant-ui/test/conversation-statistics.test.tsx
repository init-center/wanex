// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConversationStatistics } from "../src/ui/conversation/statistics.js";

let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); const host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("hides absent statistics and never fabricates tokens, cache percentage or TTFT", async () => {
  await act(async () => root.render(<ConversationStatistics statistics={undefined} />));
  expect(document.querySelector("button")).toBeNull();
  await act(async () => root.render(<ConversationStatistics statistics={{ scope: "turn", providerInvocations: 3, reportedInvocations: 2 }} />));
  expect(document.body.textContent).toContain("3 model calls");
  expect(document.body.textContent).not.toMatch(/0 tok|%|TTFT/);
  const trigger = document.querySelector<HTMLButtonElement>("button")!;
  await act(async () => trigger.click());
  expect(document.querySelector('[data-ui-statistics-details]')?.textContent).toContain("2 / 3 calls reported usage");
  expect(document.querySelector('[data-ui-statistics-details]')?.textContent).toContain("This turn");
});

it("keeps explicit zero usage and reports timing as including request waiting time", async () => {
  await act(async () => root.render(<ConversationStatistics statistics={{ scope: "turn", providerInvocations: 1, reportedInvocations: 1, inputTokens: 0, outputTokens: 0, durationMs: 1000, cacheReadTokens: 0 }} />));
  const usage = document.querySelector<HTMLButtonElement>('[data-ui-statistics-trigger="usage"]')!;
  await act(async () => usage.click());
  const content = document.querySelector('[data-ui-statistics-details]')?.textContent;
  expect(content).toContain("Input0 tok"); expect(content).toContain("Output0 tok");
  expect(content).not.toContain("%");
  const performance = document.querySelector<HTMLButtonElement>('[data-ui-statistics-trigger="performance"]')!;
  await act(async () => performance.click());
  expect(document.querySelector('[data-ui-statistics-details]')?.textContent).toContain("includes waiting");
});
