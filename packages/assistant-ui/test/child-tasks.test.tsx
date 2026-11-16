import { disclosureOpen, setDisclosureOpen } from "./support/disclosure.js";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { ChildTasks } from "../src/ui/conversation/child-tasks.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";

it("keeps results collapsed and reader-owned across status and locale changes, rendering results safely", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const tasks = [
    {
      id: "one",
      name: "审阅",
      state: "succeeded" as const,
      text: "Evidence <script>alert(1)</script>",
      truncated: false,
    },
    { id: "two", name: "核对", state: "running" as const, text: "", truncated: false },
  ];
  const render = (locale: "en" | "zh-CN") => (
    <AppLanguageProvider locale={locale}>
      <ChildTasks tasks={tasks} />
    </AppLanguageProvider>
  );
  try {
    await act(async () => root.render(render("en")));
    expect(host.querySelectorAll("[data-ui-child-task]")).toHaveLength(2);
    const details = host.querySelector("[data-ui-disclosure]")!;
    expect(disclosureOpen(details)).toBe(false);
    expect(host.querySelector("script")).toBeNull();
    setDisclosureOpen(details, true);
    await act(async () => root.render(render("zh-CN")));
    expect(host.querySelector("[data-ui-disclosure]")).toBe(details);
    expect(disclosureOpen(details)).toBe(true);
    expect(host.textContent).toContain("处理中");
    expect(host.textContent).toContain("已完成");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
