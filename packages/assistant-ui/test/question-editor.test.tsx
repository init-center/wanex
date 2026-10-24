// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QuestionEditor } from "../src/ui/conversation/question-editor.js";
import type { DispatchAction } from "../src/ui/shared/action.js";

let root: Root;
let node: HTMLDivElement;
const source = { sourceMessageId: "message_1", turnId: "turn_1", inputId: "input_1", jobId: "job_1", expectedLatestTurnId: "latest_1" };
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); node = document.createElement("div"); document.body.append(node); root = createRoot(node); });
afterEach(async () => { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); });

it("focuses the original text, preserves attachment presentation and cancels without submitting", async () => {
  const dispatch = vi.fn<DispatchAction>();
  const cancel = vi.fn();
  await act(async () => root.render(<QuestionEditor text="original question" source={source} sessionId="session_1" disabled={false} dispatch={dispatch} onCancel={cancel} onSent={() => {}} attachments={<span>original image</span>} />));
  const input = node.querySelector("textarea")!;
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("original question");
  expect(input.selectionStart).toBe(input.value.length);
  expect(node.textContent).toContain("original image");
  expect(node.textContent).not.toContain("automatically undone");
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(dispatch).not.toHaveBeenCalled();
});

it("shows the effects consequence only when the selected conversation includes operations", async () => {
  await act(async () => root.render(<QuestionEditor text="edit" source={source} sessionId="session_1" disabled={false} effectsPossible dispatch={vi.fn()} onCancel={() => {}} onSent={() => {}} />));
  expect(node.textContent).toContain("Actions already taken will not be automatically undone");
});

it("keeps failed edits and reuses their admission identity with the originally captured history", async () => {
  const dispatch = vi.fn<DispatchAction>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const sent = vi.fn();
  const render = (head = "latest_1") => root.render(<QuestionEditor text="changed question" source={{ ...source, expectedLatestTurnId: head }} sessionId="session_1" disabled={false} dispatch={dispatch} onCancel={() => {}} onSent={sent} />);
  await act(async () => render());
  await act(async () => node.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(node.querySelector("textarea")!.value).toBe("changed question");
  expect(node.querySelector('[role="alert"]')).not.toBeNull();
  expect(sent).not.toHaveBeenCalled();
  await act(async () => render("newer_turn"));
  await act(async () => node.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(dispatch.mock.calls[0]![0]).toEqual(dispatch.mock.calls[1]![0]);
  expect(dispatch.mock.calls[0]![0]).toMatchObject({ type: "edit-conversation", input: { sessionId: "session_1", text: "changed question", edit: { expectedLatestTurnId: "latest_1" }, idempotencyKey: expect.any(String) } });
  expect(sent).toHaveBeenCalledTimes(1);
});

it("guards IME Enter, Shift+Enter and repeated submissions while admission is pending", async () => {
  let complete!: (accepted: boolean) => void;
  const dispatch = vi.fn<DispatchAction>().mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  await act(async () => root.render(<QuestionEditor text="中文提问" source={source} sessionId="session_1" disabled={false} dispatch={dispatch} onCancel={() => {}} onSent={() => {}} />));
  const input = node.querySelector("textarea")!;
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
  });
  expect(dispatch).not.toHaveBeenCalled();
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    node.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true }));
  });
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(node.querySelectorAll("button:disabled")).toHaveLength(2);
  await act(async () => complete(false));
  expect(input.disabled).toBe(false);
});
