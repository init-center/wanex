// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import { GoalJourney } from "../src/ui/conversation-actions/goal.js";
import type { DispatchAction } from "../src/ui/shared/action.js";

type Goal = NonNullable<Snapshot["goal"]["goal"]>;
const goal: Goal = {
  kind: "assistant.goal", goalId: "goal", sessionId: "session", revision: 5, state: "paused", objective: "Keep the exact task",
  boundaries: [], constraints: [], successCriteria: [], stopPolicy: { maxAttempts: 3, maxConsecutiveBlockedAttempts: 2 },
  reason: { code: "execution_recovery_required", detail: "PRIVATE_AUDIT_DETAIL" }, attemptCount: 1, activeAttemptId: "attempt",
  attempts: [{ attemptId: "attempt", attemptNumber: 1, inputId: "input", turnId: "turn", jobId: "job", trigger: "initial", boundAt: 1, verifications: [] }],
  canPause: false, canResume: true, canCancel: true, createdAt: 1, updatedAt: 2,
};
const snapshot = (value?: Goal) => ({ goal: { kind: "web.goal", state: value?.state ?? "missing", ...(value ? { goal: value } : {}) } }) as Snapshot;
let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); const host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
const button = (type: string) => document.querySelector<HTMLButtonElement>(`[data-ui-goal-action="${type}"]`)!;
function deferred() { let resolve!: (value: boolean) => void; const promise = new Promise<boolean>(done => { resolve = done; }); return { promise, resolve }; }
const render = async (value: Goal | undefined, dispatch: DispatchAction, extra = {}) => act(async () => root.render(<GoalJourney snapshot={snapshot(value)} busy={false} dispatch={dispatch} {...extra}/>));

it("enters goal composition explicitly without dispatching or inventing statistics", async () => {
  const dispatch = vi.fn(async () => true), onSetGoal = vi.fn();
  await render(undefined, dispatch, { onSetGoal });
  expect(document.body.textContent).toContain("No goal set");
  await act(async () => document.querySelector<HTMLButtonElement>("button")!.click());
  expect(onSetGoal).toHaveBeenCalledOnce();
  expect(dispatch).not.toHaveBeenCalled();
  await render(goal, dispatch);
  expect(document.querySelector("[data-ui-goal-card]")?.textContent).toContain("1 attempt");
  expect(document.body.textContent).not.toContain("PRIVATE_AUDIT_DETAIL");
  expect(document.querySelector("[data-ui-goal-facts]")).toBeNull();
});

it("locks synchronous duplicate actions, retains exact revision and shows safe local failure for explicit retry", async () => {
  const pending = deferred();
  const dispatch = vi.fn<DispatchAction>().mockImplementationOnce(() => pending.promise).mockResolvedValueOnce(true);
  await render(goal, dispatch);
  await act(async () => { button("resume-goal").click(); button("resume-goal").click(); button("cancel-goal").click(); });
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "resume-goal", input: { goalId: "goal", expectedRevision: 5 } });
  expect(button("cancel-goal").disabled).toBe(true);
  await act(async () => pending.resolve(false));
  expect(document.querySelector("[role=alert]")?.textContent).toContain("Could not confirm this action");
  expect(button("resume-goal").disabled).toBe(false);
  await act(async () => button("resume-goal").click());
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(dispatch.mock.calls[1]).toEqual(dispatch.mock.calls[0]);
  expect(document.querySelector("[role=alert]")).toBeNull();
});

it("fences late failures after a newer revision while releasing the old request lock", async () => {
  const pending = deferred();
  const dispatch = vi.fn<DispatchAction>().mockImplementationOnce(() => pending.promise).mockResolvedValueOnce(true);
  await render(goal, dispatch);
  await act(async () => button("resume-goal").click());
  await render({ ...goal, revision: 6 }, dispatch);
  expect(button("resume-goal").disabled).toBe(true);
  await act(async () => pending.resolve(false));
  expect(document.querySelector("[role=alert]")).toBeNull();
  expect(button("resume-goal").disabled).toBe(false);
  await act(async () => button("cancel-goal").click());
  expect(dispatch.mock.calls[1]?.[0]).toEqual({ type: "cancel-goal", input: { goalId: "goal", expectedRevision: 6, reason: "cancelled by user" } });
});

it("does not transfer an old goal's pending outcome into another goal or expose unavailable controls", async () => {
  const pending = deferred(); const dispatch = vi.fn(() => pending.promise);
  await render(goal, dispatch);
  await act(async () => button("resume-goal").click());
  await render({ ...goal, goalId: "another", sessionId: "another-session" }, dispatch);
  await act(async () => pending.resolve(false));
  expect(document.querySelector("[role=alert]")).toBeNull();
  expect(button("resume-goal").disabled).toBe(false);
  const unavailable = { ...snapshot(goal), goal: { ...snapshot(goal).goal, state: "unavailable" as const } };
  await act(async () => root.render(<GoalJourney snapshot={unavailable} busy={false} dispatch={dispatch}/>));
  expect(document.querySelector("[data-ui-goal-action]")).toBeNull();
  expect(document.body.textContent).toContain("Could not load this goal");
  expect(dispatch).toHaveBeenCalledOnce();
});
