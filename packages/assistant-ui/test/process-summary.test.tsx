// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ProcessSummary } from "../src/ui/conversation/process-summary.js";

let node: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); node = document.createElement("div"); document.body.append(node); root = createRoot(node); });
afterEach(async () => { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); });

it.each(["en", "zh-CN"] as const)("uses the same localized completion for every prior activity in %s", async locale => {
  for (const activityKind of ["model", "tools", "waiting"] as const) {
    await act(async () => root.render(<AppLanguageProvider locale={locale}>
      <ProcessSummary hasAnswer state="succeeded" createdAt={1000} finishedAt={25000} activityKind={activityKind} hasDetails><p>Recorded process</p></ProcessSummary>
    </AppLanguageProvider>));
    const button = node.querySelector("button")!;
    expect(button.textContent).toBe(locale === "en" ? "Completed · Total time 24s" : "已完成 · 用时 24秒");
    expect(button.getAttribute("aria-label")).toBe(button.textContent);
    expect(button.querySelector('[data-ui-process-indicator]')).toBeNull();
    expect(button.querySelector('[data-ui-status-glyph="done"]')).not.toBeNull();
    expect(button.querySelectorAll("svg")).toHaveLength(2);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(node.querySelector('[role="timer"]')).toBeNull();
  }
});

it.each([
  ["failed", "Unfinished"], ["rejected", "Unfinished"], ["cancelled", "Stopped"], ["interrupted", "Stopped"],
  ["recovery_required", "Recovery required"], ["unknown", "Response details"],
])("keeps %s distinct from success and never uses a previous activity icon", async (state, label) => {
  await act(async () => root.render(<ProcessSummary hasAnswer state={state} activityKind="tools" hasDetails><p>Recorded process</p></ProcessSummary>));
  const button = node.querySelector("button")!;
  expect(button.textContent).toBe(label);
  expect(button.querySelector('[data-ui-process-indicator]')).toBeNull();
  expect(button.querySelector(`[data-ui-status-glyph="${state === "failed" || state === "rejected" || state === "recovery_required" ? "failed" : state === "unknown" ? "pending" : "stopped"}"]`)).not.toBeNull();
  expect(button.getAttribute("aria-expanded")).toBe("false");
});

it("shows completion without invented timing or an empty disclosure", async () => {
  for (const finishedAt of [undefined, 999, NaN]) {
    await act(async () => root.render(<AppLanguageProvider locale="zh-CN"><ProcessSummary hasAnswer state="succeeded" createdAt={1000} {...(finishedAt === undefined ? {} : { finishedAt })} hasDetails={false}>{null}</ProcessSummary></AppLanguageProvider>));
    expect(node.textContent).toBe("已完成");
    expect(node.querySelector("button, [role=timer]")).toBeNull();
    expect(node.querySelector('[data-ui-status-glyph="done"]')).not.toBeNull();
  }
});

it("keeps the same focused disclosure, controlled content and reader choice across settlement and locale changes", async () => {
  const render = async (state: string, locale: "en" | "zh-CN") => act(async () => root.render(<AppLanguageProvider locale={locale}>
    <ProcessSummary hasAnswer state={state} createdAt={1000} {...(state === "running" ? {} : { finishedAt: 25000 })} activityKind="tools" hasDetails><p>Recorded process</p></ProcessSummary>
  </AppLanguageProvider>));
  await render("running", "en");
  const button = node.querySelector("button")!, content = document.getElementById(button.getAttribute("aria-controls")!)!;
  button.focus(); await act(async () => { button.click(); button.click(); });
  await render("succeeded", "en");
  expect(node.querySelector("button")).toBe(button); expect(document.activeElement).toBe(button);
  expect(content.hidden).toBe(false); expect(button.getAttribute("aria-expanded")).toBe("true");
  await act(async () => button.click());
  await render("succeeded", "zh-CN");
  expect(node.querySelector("button")).toBe(button); expect(document.activeElement).toBe(button);
  expect(content.hidden).toBe(true); expect(button.getAttribute("aria-expanded")).toBe("false");
});

it("shows live or unanswered details immediately and folds settled replies with an answer", async () => {
  const render = (state: string, hasAnswer = false, hasDetails = true) => act(async () => root.render(
    <ProcessSummary state={state} hasAnswer={hasAnswer} hasDetails><p>Recorded process</p></ProcessSummary>,
  ));
  await render("running");
  const button = node.querySelector("button")!;
  expect(button.getAttribute("aria-expanded")).toBe("true");
  await render("running", true);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  await render("succeeded");
  expect(button.getAttribute("aria-expanded")).toBe("true");
  await render("succeeded", true);
  expect(button.getAttribute("aria-expanded")).toBe("false");
  for (const state of ["failed", "rejected", "cancelled", "interrupted", "recovery_required"]) {
    await render(state, true);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await render(state, false);
    expect(button.getAttribute("aria-expanded")).toBe("true");
  }
});

it.each(["pointerdown", "touchstart", "wheel", "focusin"])("keeps content visible after reader %s and settlement", async event => {
  const render = (state: string) => act(async () => root.render(
    <ProcessSummary state={state} hasAnswer hasDetails><p tabIndex={0}>Read this process</p></ProcessSummary>,
  ));
  await render("running");
  await act(async () => {
    const content = node.querySelector("p")!;
    if (event === "focusin") content.focus();
    else if (event === "wheel") content.dispatchEvent(new WheelEvent(event, { bubbles: true, deltaY: -1 }));
    else content.dispatchEvent(new Event(event, { bubbles: true }));
  });
  await render("succeeded");
  expect(node.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
});

it("protects selected text even when the selection starts outside the process", async () => {
  const render = (state: string) => act(async () => root.render(
    <ProcessSummary state={state} hasAnswer hasDetails><p>Selected process text</p></ProcessSummary>,
  ));
  await render("running");
  const range = document.createRange(); range.selectNodeContents(node.querySelector("p")!);
  const selection = document.getSelection()!;
  await act(async () => { selection.addRange(range); document.dispatchEvent(new Event("selectionchange")); });
  await render("succeeded");
  expect(node.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
  selection.removeAllRanges();
});

it("preserves a running response when the timeline reader leaves the bottom without opening historical responses", async () => {
  const render = (state: string, preserveReading: boolean, key = "current") => act(async () => root.render(
    <ProcessSummary key={key} state={state} hasAnswer hasDetails preserveReading={preserveReading}><p>Process</p></ProcessSummary>,
  ));
  await render("running", false);
  await render("succeeded", true);
  expect(node.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
  await render("succeeded", false);
  expect(node.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
  await act(async () => node.querySelector("button")!.click());
  await render("running", true);
  expect(node.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
  await render("succeeded", true, "history");
  expect(node.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
});

it("keeps suspended delegation live, visible and timed until completion", async () => {
  await act(async () => root.render(<ProcessSummary state="waiting" activityKind="waiting" activityLabel="Waiting for members" createdAt={Date.now() - 2000} hasAnswer={false} hasDetails><p>Delegated review</p></ProcessSummary>));
  expect(node.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
  expect(node.querySelector('[data-ui-process-indicator="waiting"]')).not.toBeNull();
  expect(node.querySelector('[role="status"]')?.textContent).toBe("Waiting for members");
  expect(node.querySelector('[role="timer"]')).not.toBeNull();
});
