// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ImplementPlan } from "../src/ui/conversation-actions/controls.js";

let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); root = createRoot(document.body.appendChild(document.createElement("div"))); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
function snapshot(sessionId = "session", operationId = "proposal", canSubmit = true): Snapshot {
  return { conversation: { sessionId, operationId, operation: { plan: { ready: true } } }, view: { conversationCanSubmit: canSubmit } } as unknown as Snapshot;
}
function button(action: "edit" | "implement"): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>(`[data-ui-action="${action}-conversation-plan"]`)!;
}

it.each(["session", "operation"])("ignores a late execution result after the %s owner changes", async owner => {
  let finish!: (result: boolean) => void;
  const dispatch = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const implemented = vi.fn(), edit = vi.fn();
  async function render(value: Snapshot) {
    await act(async () => root.render(<AppLanguageProvider locale="en"><ImplementPlan snapshot={value} dispatch={dispatch} onEdit={edit} onImplemented={implemented} /></AppLanguageProvider>));
  }
  await render(snapshot());
  await act(async () => { button("implement").click(); button("implement").click(); button("edit").click(); });
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(edit).not.toHaveBeenCalled();
  expect(button("edit").disabled).toBe(true);
  await render(owner === "session" ? snapshot("other") : snapshot("session", "other"));
  expect(button("edit").disabled).toBe(false);
  await act(async () => finish(true));
  expect(implemented).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await act(async () => button("edit").click());
  expect(edit).toHaveBeenCalledTimes(1);
});

it.each(["read-only", "navigating"])("disables both plan actions when %s", async state => {
  const dispatch = vi.fn(async () => true), edit = vi.fn();
  await act(async () => root.render(<AppLanguageProvider locale="en"><ImplementPlan snapshot={snapshot("session", "proposal", state !== "read-only")} dispatch={dispatch} onEdit={edit} disabled={state === "navigating"} /></AppLanguageProvider>));
  expect(button("edit").disabled).toBe(true);
  expect(button("implement").disabled).toBe(true);
  await act(async () => { button("edit").click(); button("implement").click(); });
  expect(dispatch).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
});
