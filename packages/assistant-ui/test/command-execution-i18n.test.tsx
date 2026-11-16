// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { ExecutionReferenceReadResult, SurfaceClient } from "@wanex/assistant/surface";
import type { Snapshot } from "../src/application/model.js";
import { idleExecutionActivity, projectExecutionActivityFromResult, refreshExecutionActivity } from "../src/application/execution/projection.js";
import { projectCommandInput } from "../src/application/commands/input/projection.js";
import { createAppI18n } from "../src/i18n/instance.js";
import { CommandPalette } from "../src/ui/commands/palette.js";

const roots: Root[] = [];
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(async () => { while (roots.length) roots.pop()!.unmount(); });
  vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren();
});

const states = [
  ["pending", "submitted", "执行已提交"], ["ready", "submitted", "执行已提交"],
  ["running", "running", "正在执行"], ["waiting", "waiting", "执行等待中"],
  ["retry_scheduled", "retrying", "执行重试中"], ["succeeded", "succeeded", "执行成功"],
  ["failed", "failed", "执行失败"], ["cancelled", "cancelled", "执行已取消"],
] as const;

it.each(states)("stamps execution %s as %s with exact original English and Chinese copy", (schedulerState, state, chinese) => {
  const source: ExecutionReferenceReadResult = {
    kind: "found", reference: { kind: "job", id: "raw-job" }, activity: {
      kind: "wanex-app.execution.job", jobKind: "plugin.action", state: schedulerState, attempt: 1, maxAttempts: 3,
      scheduledAt: 10, createdAt: 9, updatedAt: 11,
    },
  };
  const copy = structuredClone(source);
  const activity = projectExecutionActivityFromResult(source, 12);
  expect(activity.messageCode).toBe(state);
  expect(activity.message).toBe("Execution " + state);
  expect(activity.state).toBe(state);
  expect(activity.schedulerState).toBe(schedulerState);
  expect(activity.reference).toEqual(source.reference);
  expect(activity.refreshedAt).toBe(12);
  expect(createAppI18n("en").t(`execution.${state}`, { ns: "commands" })).toBe(activity.message);
  expect(createAppI18n("zh-CN").t(`execution.${state}`, { ns: "commands" })).toBe(chinese);
  expect(source).toEqual(copy);
});

it("stamps empty, missing and unsupported branches without changing their English diagnostics", () => {
  const english = createAppI18n("en");
  expect(idleExecutionActivity()).toEqual({ kind: "web.execution-activity", state: "empty", message: "No durable execution tracked", messageCode: "empty" });
  for (const kind of ["missing", "unsupported"] as const) {
    const activity = projectExecutionActivityFromResult({ kind, reference: { kind: "job", id: "raw-job" } }, 12);
    expect(activity.messageCode).toBe(kind);
    expect(activity.message).toBe(kind === "missing" ? "Execution reference was not found" : "Execution reference is not supported");
    expect(english.t(kind === "missing" ? "execution.missing" : "execution.unsupported", { ns: "commands" })).toBe(activity.message);
  }
});

it("clears stale first-party codes on unavailable reads and retains the exact raw diagnostic", async () => {
  const previous = runningActivity();
  const diagnostic = "Execution running is provider data, not a first-party notice /tmp/raw";
  const readExecutionReference = vi.fn(async () => ({ ok: false, error: { message: diagnostic } } as Awaited<ReturnType<SurfaceClient["readExecutionReference"]>>));
  const client = { readExecutionReference } as unknown as SurfaceClient;
  const now = vi.fn(() => 99);
  const result = await refreshExecutionActivity({ client, previous, now });
  expect(result.state).toBe("unavailable");
  expect(result.message).toBe(diagnostic);
  expect(result).not.toHaveProperty("messageCode");
  expect(result.reference).toEqual(previous.reference);
  expect(result.refreshedAt).toBe(99);
  expect(readExecutionReference).toHaveBeenCalledExactlyOnceWith(previous.reference);
  expect(now).toHaveBeenCalledTimes(1);
  expect(previous.messageCode).toBe("running");
});

it("localizes runnable review and exact tracked execution without replay and keeps contribution content raw", async () => {
  const dispatch = vi.fn(async () => true);
  const initial = snapshot();
  const mounted = await mount(initial, dispatch);
  await act(async () => required<HTMLButtonElement>('[data-ui-command="raw.command"]').click());
  const review = { ...initial, view: { ...initial.view, commandPreview: {
    kind: "web.command-preview", state: "runnable", message: "Command is runnable", commandId: "raw.command", updatedAt: 1,
  } } } as Snapshot;
  await mounted.render(review);
  expect(required('[data-ui-command-preview="runnable"] small').textContent).toBe("Command is runnable");
  await mounted.switchLanguage("zh-CN");
  expect(required('[data-ui-command-preview="runnable"] small').textContent).toBe("命令可执行");
  expect(dispatch).toHaveBeenCalledTimes(1);
  await act(async () => required<HTMLButtonElement>('[data-ui-command-preview] button').click());
  const running = { ...review, view: { ...review.view,
    commandExecution: { kind: "web.command-execution", state: "submitted", message: "Raw contribution summary", commandId: "raw.command", updatedAt: 1, references: [{ kind: "job", id: "raw-job" }] },
    executionActivity: runningActivity(),
  } } as Snapshot;
  await mounted.render(running);
  expect(required('[data-ui-command-execution="running"] small').textContent).toBe("正在执行");
  await mounted.switchLanguage("en");
  expect(required('[data-ui-command-execution="running"] small').textContent).toBe("Execution running");
  const { messageCode: _messageCode, ...rawActivity } = runningActivity();
  await mounted.render({ ...running, view: { ...running.view, executionActivity: { ...rawActivity, state: "unavailable", message: "Raw unavailable diagnostic" } } });
  await mounted.switchLanguage("zh-CN");
  expect(required('[data-ui-command-execution="unavailable"] small').textContent).toBe("Raw unavailable diagnostic");
  const settled = { ...running, view: { ...running.view, commandExecution: { ...running.view.commandExecution, state: "completed" as const, message: "Raw contribution summary", references: [] } } };
  await mounted.render(settled);
  expect(required('[data-ui-command-execution="completed"] small').textContent).toBe("Raw contribution summary");
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(dispatch.mock.calls[0]).toEqual([{ type: "preview-command", input: { commandId: "raw.command" } }]);
  expect(dispatch.mock.calls[1]).toEqual([{ type: "execute-command", input: { commandId: "raw.command" } }]);
});

it("renders generated form validation in Chinese without dispatching or changing schema drafts", async () => {
  const input = projectCommandInput({ type: "object", additionalProperties: false, properties: {
    rows: { type: "array", title: "Raw List", items: { type: "string" }, minItems: 2, maxItems: 3, uniqueItems: true, default: ["same", "same"] },
  }, required: ["rows"] });
  const initial = snapshot(input);
  const dispatch = vi.fn(async () => true);
  const mounted = await mount(initial, dispatch);
  await act(async () => required<HTMLButtonElement>('[data-ui-command="raw.command"]').click());
  const form = required<HTMLFormElement>('[data-ui-command-input]');
  const draft = required<HTMLInputElement>('[data-ui-command-field="/rows"] input');
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const errors = required('[data-ui-command-input-errors]');
  expect(errors.textContent).toBe("Raw List must contain unique items");
  draft.focus();
  await mounted.switchLanguage("zh-CN");
  expect(required('[data-ui-command-input]')).toBe(form);
  expect(required('[data-ui-command-input-errors]')).toBe(errors);
  expect(errors.textContent).toBe("Raw List中的项目不能重复");
  expect(document.activeElement).toBe(draft);
  expect(draft.value).toBe("same");
  expect(dispatch).not.toHaveBeenCalled();
});

function runningActivity() {
  return projectExecutionActivityFromResult({ kind: "found", reference: { kind: "job", id: "raw-job" }, activity: {
    kind: "wanex-app.execution.job", jobKind: "plugin.action", state: "running", attempt: 1, maxAttempts: 3,
    scheduledAt: 10, createdAt: 9, updatedAt: 11,
  } }, 12);
}

it("invalidates open parameter drafts when their scope or input definition changes", async () => {
  const input = projectCommandInput({ type: "object", additionalProperties: false, properties: { value: { type: "string", default: "original" } }, required: ["value"] });
  const initial = snapshot(input);
  const dispatch = vi.fn(async () => true);
  const mounted = await mount(initial, dispatch);
  await act(async () => required<HTMLButtonElement>('[data-ui-command="raw.command"]').click());
  const draft = required<HTMLInputElement>('[data-ui-command-input] input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(draft, "private draft");
    draft.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const other = { ...initial, conversation: { ...initial.conversation, sessionId: "another-session" } };
  await mounted.render(other);
  expect(document.querySelector('[data-ui-command-input]')).toBeNull();
  await act(async () => required<HTMLButtonElement>('[data-ui-command="raw.command"]').click());
  expect(required<HTMLInputElement>('[data-ui-command-input] input').value).toBe("original");
  await mounted.render(snapshot(projectCommandInput({ type: "object", additionalProperties: false, properties: { value: { type: "string", default: "new definition" } }, required: ["value"] })));
  expect(document.querySelector('[data-ui-command-input]')).toBeNull();
  await act(async () => required<HTMLButtonElement>('[data-ui-command="raw.command"]').click());
  expect(required<HTMLInputElement>('[data-ui-command-input] input').value).toBe("new definition");
  expect(dispatch).not.toHaveBeenCalled();
});

it("admits one preview/execute at a time and exposes safe failures for explicit retry", async () => {
  let finish: (accepted: boolean) => void = () => {};
  const dispatch = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const initial = snapshot();
  const mounted = await mount(initial, dispatch);
  const option = required<HTMLButtonElement>('[data-ui-command="raw.command"]');
  await act(async () => { option.click(); option.click(); });
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(required('[data-ui-command-pending]').textContent).toBe("Reviewing command");
  await act(async () => finish(false));
  expect(required('[data-ui-command-error]').textContent).toBe("The command could not be reviewed. Try again.");
  expect(dispatch).toHaveBeenCalledTimes(1);
  await act(async () => required<HTMLButtonElement>('[data-ui-command="raw.command"]').click());
  const review = { ...initial, view: { ...initial.view, commandPreview: {
    kind: "web.command-preview", state: "runnable", message: "Command is runnable", commandId: "raw.command", updatedAt: 1,
  } } } as Snapshot;
  await mounted.render(review);
  await act(async () => finish(true));
  const execute = required<HTMLButtonElement>('[data-ui-command-preview] button');
  await act(async () => { execute.click(); execute.click(); });
  expect(dispatch).toHaveBeenCalledTimes(3);
  await act(async () => finish(false));
  expect(required('[data-ui-command-error]').textContent).toBe("The command could not be submitted. Review its status before trying again.");
  expect(required('[data-ui-command-preview]')).toBeTruthy();
  expect(dispatch).toHaveBeenCalledTimes(3);
});

it("fences late previews on close/reopen, scope change and unmount without replay", async () => {
  let finish: (accepted: boolean) => void = () => {};
  const dispatch = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const initial = snapshot(), mounted = await mount(initial, dispatch);
  await act(async () => required<HTMLButtonElement>('[data-ui-command="raw.command"]').click());
  await mounted.render(initial, false);
  await mounted.render(initial, true);
  await act(async () => finish(true));
  expect(document.querySelector('[data-ui-command-preview]')).toBeNull();
  expect(required('[data-ui-command-search]')).toBeTruthy();
  await act(async () => required<HTMLButtonElement>('[data-ui-command="raw.command"]').click());
  await mounted.render({ ...initial, conversation: { ...initial.conversation, sessionId: "new-scope" } });
  await act(async () => finish(true));
  expect(document.querySelector('[data-ui-command-preview]')).toBeNull();
  await act(async () => required<HTMLButtonElement>('[data-ui-command="raw.command"]').click());
  await act(async () => roots.pop()!.unmount());
  await act(async () => finish(true));
  expect(dispatch).toHaveBeenCalledTimes(3);
  expect(document.querySelector('[data-ui-command-palette]')).toBeNull();
});

it("ignores IME navigation and dismissal, while ordinary Escape closes", async () => {
  const dispatch = vi.fn(async () => true), mounted = await mount(snapshot(), dispatch);
  const search = required<HTMLInputElement>('[data-ui-command-search]');
  for (const key of ["Enter", "Escape", "ArrowDown"]) {
    await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, isComposing: true })));
  }
  expect(dispatch).not.toHaveBeenCalled();
  expect(mounted.close).not.toHaveBeenCalled();
  await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(mounted.close).toHaveBeenCalledTimes(1);
});

it("keeps rejected dispatch diagnostics private and restores editable input on preview failure", async () => {
  const initial = snapshot(projectCommandInput({ type: "object", additionalProperties: false, properties: { value: { type: "string", default: "private draft" } }, required: ["value"] }));
  const dispatch = vi.fn(async () => { throw new Error("secret upstream trace"); });
  await mount(initial, dispatch);
  await act(async () => required<HTMLButtonElement>('[data-ui-command="raw.command"]').click());
  await act(async () => required<HTMLFormElement>('[data-ui-command-input]').dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(required<HTMLInputElement>('[data-ui-command-input] input').value).toBe("private draft");
  expect(required('[data-ui-command-error]')).toBeTruthy();
  expect(document.body.textContent).not.toContain("secret upstream trace");
  expect(dispatch).toHaveBeenCalledTimes(1);
});

function snapshot(input: Snapshot["view"]["commandPalette"]["rows"][number]["input"] = { mode: "none" }): Snapshot {
  return { team: { conversations: [] }, conversation: { sessionId: "session-command" }, view: { recentSessions: [],
    commandPalette: { kind: "web.command-palette", state: "ready", message: "raw", diagnostics: [], rows: [{
      id: "raw.command", name: "raw", title: "Raw title", sourceKind: "plugin", sourceId: "raw.plugin", trust: "trusted", handlerRef: "raw.handler", input,
    }] },
    commandPreview: { state: "empty", updatedAt: 0 }, commandExecution: { state: "empty", updatedAt: 0, references: [] },
    executionActivity: idleExecutionActivity(),
  } } as unknown as Snapshot;
}

function required<T extends Element = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (found === null) throw new Error("Missing element: " + selector);
  return found;
}

async function mount(initial: Snapshot, dispatch: (action: unknown) => Promise<boolean>) {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container); roots.push(root);
  const i18n = createAppI18n("en");
  const close = vi.fn();
  const render = async (current: Snapshot, open = true) => { await act(async () => root.render(<I18nextProvider i18n={i18n}><CommandPalette snapshot={current} open={open} busy={false} dispatch={dispatch} returnFocusRef={{ current: null }} onClose={close} /></I18nextProvider>)); };
  await render(initial);
  return { render, close, switchLanguage: async (language: "en" | "zh-CN") => { await act(async () => { await i18n.changeLanguage(language); }); } };
}
