// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ChildTasks } from "../src/ui/conversation/child-tasks.js";
import type { ConversationTask } from "@wanex/assistant";

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const task = (id: string, state: ConversationTask["state"] = "succeeded"): ConversationTask => ({
  id,
  name: "Review",
  state,
  text: "Actual result",
  truncated: false,
});
const render = async (tasks: readonly ConversationTask[]) =>
  act(async () =>
    root.render(
      <AppLanguageProvider locale="en">
        <ChildTasks tasks={tasks} />
      </AppLanguageProvider>,
    ),
  );
it("keeps the dynamic agent portrait with its durable identity across rename and reordered readback", async () => {
  await render([task("first"), task("second", "running")]);
  const first = document.querySelector('[data-ui-avatar-owner="first"]')!;
  const second = document.querySelector('[data-ui-avatar-owner="second"]')!;
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  const portrait = first.getAttribute("data-ui-avatar");
  expect(first.getAttribute("data-ui-avatar-motion")).toBe("static");
  expect(second.getAttribute("data-ui-avatar-motion")).toBe("working");
  await render([task("second", "waiting"), { ...task("first"), name: "Renamed review" }]);
  expect(document.querySelector('[data-ui-avatar-owner="first"]')).toBe(first);
  expect(first.getAttribute("data-ui-avatar")).toBe(portrait);
  expect(second.getAttribute("data-ui-avatar-motion")).toBe("static");
  expect(document.querySelector("[data-ui-avatar][tabindex]")).toBeNull();
  const heading = first.closest("[data-ui-disclosure-trigger]") as HTMLButtonElement;
  await act(async () => heading.click());
  expect(document.body.textContent).toContain("Actual result");
  expect(document.querySelector("[data-ui-child-task] [data-ui-status-glyph]")).not.toBeNull();
});
