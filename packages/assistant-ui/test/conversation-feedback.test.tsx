// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { idleConversation } from "../src/application/conversation/projection.js";
import type { ConversationViewModel } from "../src/application/model.js";
import { ConversationFeedback } from "../src/ui/conversation/feedback.js";
import { stream } from "./support/stream.js";

let root: Root;
let container: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  container.remove();
});
const running = (): ConversationViewModel => ({ ...idleConversation("session-one"), operationId: "op-one", state: "running", canCancel: true });
const render = async (conversation: ConversationViewModel): Promise<void> => {
  await act(async () => root.render(<ConversationFeedback conversation={conversation} dispatch={async () => true} />));
};

describe("conversation progress feedback", () => {
  it("immediately shows a waiting status and uses one delayed hint rather than polling", async () => {
    await render(running());
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Waiting for response");
    await act(async () => vi.advanceTimersByTimeAsync(14_999));
    expect(container.textContent).not.toContain("longer than usual");
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(container.textContent).toContain("longer than usual");
    expect(container.textContent).toContain("stop");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resets the hint on content progress or operation changes, not snapshot refreshes", async () => {
    await render(running());
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    await render({ ...running() });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(container.textContent).toContain("longer than usual");
    await render({ ...running(), transientAssistant: stream("hello") });
    expect(container.querySelector('[data-ui-conversation-progress]')).toBeNull();
    await render({ ...running(), sessionId: "session-two", operationId: "op-two" });
    expect(container.textContent).toContain("Waiting for response");
    expect(container.textContent).not.toContain("longer than usual");
  });

  it.each(["idle", "succeeded", "cancelled", "waiting"] as const)("does not invent model activity for %s", async state => {
    await render({ ...running(), state });
    expect(container.textContent).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows interrupted provider recovery even when there is no tool to review", async () => {
    await render({ ...running(), state: "recovery_required" });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("not been automatically retried");
    expect(container.querySelector('[data-ui-conversation-progress]')).toBeNull();
  });

  it("replaces pending activity with safe error feedback on failure", async () => {
    await render(running());
    await render({ ...running(), state: "failed", message: "The model service did not respond in time. Your message is saved." });
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("message is saved");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("distinguishes queueing and stopping from waiting on a model", async () => {
    await render({ ...running(), state: "queued" });
    expect(container.textContent).toContain("queued");
    await render({ ...running(), state: "cancel_requested" });
    expect(container.textContent).toContain("Stopping");
    expect(vi.getTimerCount()).toBe(0);
  });
});
