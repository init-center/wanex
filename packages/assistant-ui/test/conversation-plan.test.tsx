// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { ConversationOperationReadModel } from "@wanex/assistant";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ConversationPlan } from "../src/ui/conversation/plan.js";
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
const plan = {
  ready: false,
  progressComplete: true,
  executionState: "running",
  content: {
    title: "Composer",
    summary: "# Composer",
    steps: [
      { id: "one", title: "Read", detail: "Keep **drafts**", state: "completed" },
      { id: "two", title: "Verify", state: "running" },
    ],
  },
} satisfies NonNullable<ConversationOperationReadModel["plan"]>;
it("retains step nodes, safe Markdown and actual partial progress when execution ends", async () => {
  async function render(value: NonNullable<ConversationOperationReadModel["plan"]>) {
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ConversationPlan plan={value} />
        </AppLanguageProvider>,
      ),
    );
  }
  await render(plan);
  const first = document.querySelector('[data-ui-plan-step="one"]');
  expect(document.querySelector("strong")?.textContent).toBe("drafts");
  expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("1");
  expect(document.querySelector('[data-ui-status-glyph="working"]')).not.toBeNull();
  await render({ ...plan, executionState: "succeeded" });
  expect(document.querySelector('[data-ui-plan-step="one"]')).toBe(first);
  expect(document.querySelector('[data-ui-status-glyph="working"]')).toBeNull();
  expect(document.querySelector('[data-ui-plan-state="ended"]')).not.toBeNull();
  expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("1");
  await render({ ...plan, executionState: "cancelled", progressComplete: false });
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
  expect(document.querySelector('[data-ui-plan-state="stopped"]')).not.toBeNull();
});
