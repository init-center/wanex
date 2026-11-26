// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Action, ActionResult, Snapshot } from "../src/application/model.js";
import { TeamContext } from "../src/ui/team/context.js";

let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); const host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
function snapshot(id = "group", coordinator = "one"): Snapshot {
  return { team: { state: "ready", conversationId: id, page: {
    conversation: { conversationId: id, title: "Group", mode: "coordinated", coordinatorParticipantId: coordinator },
    assistants: [], participants: ["one", "two"].map(participantId => ({ participantId, displayName: participantId, kind: "agent", state: "active", role: "Assistant role" })),
  } } } as unknown as Snapshot;
}
const read = async (action: Action): Promise<ActionResult> => ({ ok: true, action: action.type, snapshot: snapshot(), output: action.type === "read-memories" ? { kind: "web.memory", result: { kind: "assistant.memory-page", scope: { kind: "group", id: action.input.scope.id }, records: [], history: [], settings: { revision: null, recall: true, suggestions: true, useUserMemory: false } } } : {
  kind: "web.group-folders", result: { kind: "assistant.group-folders", canPick: false, folders: [], link: { revision: null, folder: null } },
} });
const choose = () => document.querySelector<HTMLButtonElement>('[data-ui-assign-coordinator="two"]')!;

it("keeps the role separate from the coordinator badge and exposes only supported mode actions", async () => {
  await act(async () => root.render(<TeamContext embedded snapshot={snapshot()} dispatch={vi.fn()} dispatchResult={read} pendingActionTypes={new Set()} onClose={vi.fn()}/>));
  expect(document.querySelector("h2")).toBeNull();
  expect(document.querySelector('[data-ui-team-coordinator] small')?.textContent).toBe("Assistant role");
  expect(document.querySelector('[data-ui-team-coordinator]')?.textContent).toContain("Coordinator");
  expect(choose()).not.toBeNull();
  expect(document.querySelector('[data-ui-team-mode] button')).toBeNull();
  expect(document.querySelector('[data-ui-add-team-member]')?.closest("footer")).not.toBeNull();
});

it("locks duplicate coordinator requests and ignores a rejected request from an earlier group", async () => {
  let finish!: (accepted: boolean) => void;
  const dispatch = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const render = (state: Snapshot) => act(async () => root.render(<TeamContext embedded snapshot={state} dispatch={dispatch} dispatchResult={read} pendingActionTypes={new Set()} onClose={vi.fn()}/>));
  await render(snapshot());
  await act(async () => { choose().click(); choose().click(); });
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "set-team-coordinator", input: { conversationId: "group", expectedCoordinatorParticipantId: "one", coordinatorParticipantId: "two" } });
  expect(choose().disabled).toBe(true);
  await render(snapshot("new-group"));
  await act(async () => finish(false));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(choose().disabled).toBe(false);
});

it("fences a late failure after the canonical coordinator changed and permits only an explicit retry", async () => {
  let reject!: (error: Error) => void;
  const dispatch = vi.fn(() => new Promise<boolean>((_, fail) => { reject = fail; }));
  const render = (coordinator: string) => act(async () => root.render(<TeamContext embedded snapshot={snapshot("group", coordinator)} dispatch={dispatch} dispatchResult={read} pendingActionTypes={new Set()} onClose={vi.fn()}/>));
  await render("one"); await act(async () => choose().click());
  await render("external"); await act(async () => reject(new Error("PRIVATE_FAILURE")));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(choose().disabled).toBe(false);
  expect(dispatch).toHaveBeenCalledOnce();
  await act(async () => choose().click());
  await act(async () => reject(new Error("PRIVATE_FAILURE")));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm this action");
  expect(document.body.textContent).not.toContain("PRIVATE_FAILURE");
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(dispatch.mock.calls[1]).toEqual([{ type: "set-team-coordinator", input: { conversationId: "group", expectedCoordinatorParticipantId: "external", coordinatorParticipantId: "two" } }]);
});
