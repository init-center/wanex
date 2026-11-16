import { disclosureOpen, setDisclosureOpen } from "./support/disclosure.js";
// @vitest-environment happy-dom
import { act, useState, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Action, ActionResult, Snapshot } from "../src/application/model.js";
import type { MemoryRecord } from "@wanex/assistant/memories";
import { MemoryPanel, MemoryDialog } from "../src/ui/settings/memory.js";
import { UsedMemoryDisclosure } from "../src/ui/settings/used-memory.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import type { SettingsNavigationGuard } from "../src/ui/settings/assistants.js";
import type { Client } from "../src/client/contracts.js";

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const snapshot = {} as Snapshot;
const scope = { kind: "group" as const, id: "group" };
const record: MemoryRecord = {
  id: "mem_fact",
  scope,
  revision: 1,
  updatedAt: 1,
  state: "saved",
  text: "Original fact",
  source: { messageId: "source", revision: 1, excerpt: "The original evidence.", truncated: false },
};

it("keeps a conflicting memory draft, requires reviewing the saved version, and protects navigation", async () => {
  const calls: Action[] = [];
  let saved = record;
  const dispatch = async (action: Action): Promise<ActionResult> => {
    calls.push(action);
    const output =
      action.type === "read-memories"
        ? { kind: "assistant.memory-page", scope, records: [saved], history: [] }
        : action.type === "save-memory"
          ? {
              kind: "assistant.memory.conflict",
              current: { ...record, revision: 2, text: "Changed elsewhere" },
            }
          : undefined;
    return {
      ok: true,
      action: action.type,
      snapshot,
      output: { kind: "web.memory", result: output },
    } as ActionResult;
  };
  const guard: SettingsNavigationGuard = { current: undefined };
  const node = (locale: "en" | "zh-CN") => (
    <AppLanguageProvider locale={locale}>
      <MemoryPanel scope={scope} dispatch={dispatch} navigationGuard={guard} />
    </AppLanguageProvider>
  );
  await act(async () => root.render(node("en")));
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-memory-more]')!.click());
  await click("button", "Edit");
  await edit("My draft");
  await act(async () =>
    document
      .querySelector("[data-ui-memory-editor]")!
      .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })),
  );
  expect((document.querySelector("[data-ui-memory-editor] textarea") as HTMLTextAreaElement).value).toBe("My draft");
  expect(document.body.textContent).toContain("Changed elsewhere");
  const leave = vi.fn();
  await act(async () => guard.current?.(leave));
  expect(leave).not.toHaveBeenCalled();
  await click('[role="alertdialog"] button', "Keep editing");
  await act(async () => root.render(node("zh-CN")));
  expect((document.querySelector("[data-ui-memory-editor] textarea") as HTMLTextAreaElement).value).toBe("My draft");
  await click("button", "已核对当前内容");
  await act(async () =>
    document
      .querySelector("[data-ui-memory-editor]")!
      .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })),
  );
  expect(calls.filter((action) => action.type === "save-memory").at(-1)).toMatchObject({
    input: { expectedRevision: 2, text: "My draft" },
  });
});

it("does not silently truncate a message being saved and retains the exact source reference", async () => {
  const calls: Action[] = [];
  const dispatch = async (action: Action): Promise<ActionResult> => {
    calls.push(action);
    return {
      ok: true,
      action: action.type,
      snapshot,
      output: {
        kind: "web.memory",
        result: { kind: "assistant.memory-page", scope, records: [], history: [] },
      },
    } as ActionResult;
  };
  await act(async () =>
    root.render(
      <AppLanguageProvider locale="en">
        <MemoryPanel
          scope={scope}
          dispatch={dispatch}
          sourceMessageId="source-long"
          initialText={"x".repeat(2500)}
        />
      </AppLanguageProvider>,
    ),
  );
  expect((document.querySelector("[data-ui-memory-editor] textarea") as HTMLTextAreaElement).value.length).toBe(2500);
  expect((document.querySelector('[data-ui-memory-editor] button[type="submit"]') as HTMLButtonElement).disabled).toBe(
    true,
  );
  await edit("Selected durable fact");
  await act(async () =>
    document
      .querySelector("[data-ui-memory-editor]")!
      .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })),
  );
  expect(calls.at(-1)).toMatchObject({
    type: "save-memory",
    input: { scope, sourceMessageId: "source-long", text: "Selected durable fact", state: "saved" },
  });
});

it("discards a delayed memory disclosure response after switching connection", async () => {
  let resolve!: (result: ActionResult) => void;
  const first: Client = {
    readSnapshot: async () => snapshot,
    dispatchAction: () =>
      new Promise((done) => {
        resolve = done;
      }),
  };
  const second: Client = {
    readSnapshot: async () => snapshot,
    dispatchAction: async (action) => ({
      ok: true,
      action: action.type,
      snapshot,
      output: {
        kind: "web.memory",
        result: {
          kind: "assistant.memory-use",
          available: true,
          records: [{ ...record, text: "Second connection" }],
        },
      },
    }),
  };
  const node = (client: Client) => (
    <AppLanguageProvider locale="en">
      <UsedMemoryDisclosure sessionId="member" turnId="turn" client={client} />
    </AppLanguageProvider>
  );
  await act(async () => root.render(node(first)));
  await act(async () => {
    const details = document.querySelector("[data-ui-disclosure]")!;
    setDisclosureOpen(details, true);

  });
  await act(async () => root.render(node(second)));
  await act(async () =>
    resolve({
      ok: true,
      action: "read-used-memory",
      snapshot,
      output: {
        kind: "web.memory",
        result: {
          kind: "assistant.memory-use",
          available: true,
          records: [{ ...record, text: "Foreign secret" }],
        },
      },
    }),
  );
  expect(document.body.textContent).not.toContain("Foreign secret");
});
async function click(selector: string, text: string) {
  await act(async () => {
    const button = [...document.querySelectorAll<HTMLElement>(selector)].find(
      (item) => item.textContent === text,
    );
    if (!button) throw new Error(`Missing ${text}`);
    button.click();
  });
}
async function edit(value: string) {
  await act(async () => {
    const input = document.querySelector("[data-ui-memory-editor] textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("closes and reopens controlled memory dialogs and restores their invoking control", async () => {
  const dispatch = async (action: Action): Promise<ActionResult> => ({
    ok: true,
    action: action.type,
    snapshot,
    output: {
      kind: "web.memory",
      result: { kind: "assistant.memory-page", scope, records: [], history: [] },
    },
  });
  function Harness() {
    const [open, setOpen] = useState(false);
    const trigger = useRef<HTMLButtonElement>(null);
    return (
      <AppLanguageProvider locale="en">
        <button ref={trigger} onClick={() => setOpen(true)}>
          Open group memory
        </button>
        <MemoryDialog
          open={open}
          scope={scope}
          dispatch={dispatch}
          returnFocus={trigger}
          onClose={() => setOpen(false)}
        />
      </AppLanguageProvider>
    );
  }
  await act(async () => root.render(<Harness />));
  for (let index = 0; index < 2; index++) {
    await click("button", "Open group memory");
    expect(document.querySelector("[data-ui-memory-scope]")).not.toBeNull();
    await act(async () =>
      document.querySelector<HTMLButtonElement>('button[aria-label="Close memory"]')!.click(),
    );
    expect(document.querySelector("[data-ui-memory-scope]")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Open group memory");
  }
});

const memoryResult = (action: Action, result: unknown): ActionResult => ({
  ok: true, action: action.type, snapshot, output: { kind: "web.memory", result },
}) as ActionResult;
const memoryPage = (records: readonly MemoryRecord[] = [record]) => ({ kind: "assistant.memory-page", scope, records, history: [] });
async function submit(selector: string) {
  await act(async () => document.querySelector(selector)!.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })));
}
async function fillAdd(value: string) {
  await act(async () => {
    const input = document.querySelector<HTMLTextAreaElement>('[data-ui-memory-add] textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("retains the exact multiline add draft and identity on failure and locks repeat submissions", async () => {
  const calls: Action[] = [];
  let release!: (value: ActionResult) => void;
  const dispatch = async (action: Action): Promise<ActionResult> => {
    calls.push(action);
    if (action.type === "read-memories") return memoryResult(action, memoryPage());
    return new Promise(resolve => { release = resolve; });
  };
  const guard: SettingsNavigationGuard = { current: undefined };
  await act(async () => root.render(<AppLanguageProvider locale="en"><MemoryPanel scope={scope} dispatch={dispatch} navigationGuard={guard}/></AppLanguageProvider>));
  await fillAdd("First line\nSecond line");
  const leave = vi.fn(); await act(async () => guard.current?.(leave));
  expect(leave).not.toHaveBeenCalled(); await click('[role="alertdialog"] button', "Keep editing");
  await submit('[data-ui-memory-add]'); await submit('[data-ui-memory-add]');
  const first = calls.find(action => action.type === "save-memory")!;
  expect(calls.filter(action => action.type === "save-memory")).toHaveLength(1);
  await act(async () => release({ ok: false, action: first.type, snapshot, message: "private-upstream-diagnostic" }));
  expect(document.querySelector<HTMLTextAreaElement>('[data-ui-memory-add] textarea')!.value).toBe("First line\nSecond line");
  expect(document.body.textContent).not.toContain("private-upstream-diagnostic");
  await submit('[data-ui-memory-add]');
  expect(calls.at(-1)).toEqual(first);
  if (first.type !== "save-memory") throw new Error("Expected memory save");
  await act(async () => release(memoryResult(first, { kind: "assistant.memory.saved", record: { ...record, id: first.input.id, text: first.input.text } })));
  expect(document.querySelector<HTMLTextAreaElement>('[data-ui-memory-add] textarea')!.value).toBe("");
  expect(document.querySelector('[data-ui-memory-records]')!.textContent).toContain("First line\nSecond line");
});

it("keeps forget failures inside the confirmation and retries the same revision", async () => {
  const calls: Action[] = [];
  let succeed = false;
  const dispatch = async (action: Action): Promise<ActionResult> => {
    calls.push(action);
    if (action.type === "read-memories") return memoryResult(action, memoryPage());
    return succeed ? memoryResult(action, { kind: "assistant.memory.saved", record: { ...record, revision: 2, text: "", state: "forgotten" } }) : { ok: false, action: action.type, snapshot, message: "secret-error" };
  };
  await act(async () => root.render(<AppLanguageProvider locale="en"><MemoryPanel scope={scope} dispatch={dispatch}/></AppLanguageProvider>));
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-memory-forget]')!.click());
  expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain("Original fact");
  expect(document.activeElement?.textContent).toBe("Cancel");
  await click('[role="alertdialog"] button', "Forget");
  expect(document.querySelector('[role="alertdialog"] [role="alert"]')!.textContent).toContain("could not be saved");
  expect(document.body.textContent).not.toContain("secret-error");
  succeed = true; await click('[role="alertdialog"] button', "Forget");
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(calls.filter(action => action.type === "save-memory")).toEqual([0, 1].map(() => ({ type: "save-memory", input: { scope, id: record.id, expectedRevision: 1, text: "", state: "forgotten" } })));
});

it("discards a closed history result and rejects a history from a different scope", async () => {
  let release!: (value: ActionResult) => void;
  const calls: Action[] = [];
  const dispatch = async (action: Action): Promise<ActionResult> => {
    calls.push(action);
    if (action.type === "read-memories" && !action.input.recordId) return memoryResult(action, memoryPage());
    return new Promise(resolve => { release = resolve; });
  };
  await act(async () => root.render(<AppLanguageProvider locale="en"><MemoryPanel scope={scope} dispatch={dispatch}/></AppLanguageProvider>));
  const openHistory = async () => {
    await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-memory-more]')!.click());
    await click('button', "Revision history");
  };
  await openHistory();
  expect(document.querySelector('[role="dialog"] [role="status"]')!.textContent).toBe("Loading memory…");
  expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close memory"]')!.click());
  await act(async () => release(memoryResult(calls.at(-1)!, { ...memoryPage(), history: [{ ...record, text: "Delayed private result" }] })));
  expect(document.body.textContent).not.toContain("Delayed private result");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await openHistory();
  await act(async () => release(memoryResult(calls.at(-1)!, { ...memoryPage(), scope: { kind: "group", id: "foreign" }, records: [], history: [{ ...record, scope: { kind: "group", id: "foreign" }, text: "Foreign secret" }] })));
  expect(document.body.textContent).not.toContain("Foreign secret");
  expect(document.querySelector('[role="dialog"] [role="alert"]')!.textContent).toContain("could not be loaded");
});

it("keeps a late previous scope read from replacing the new scope", async () => {
  const nextScope = { kind: "project" as const, id: "project_new" };
  let release!: (value: ActionResult) => void;
  const dispatch = async (action: Action): Promise<ActionResult> => {
    if (action.type === "read-memories" && action.input.scope.id === scope.id)
      return new Promise(resolve => { release = resolve; });
    return memoryResult(action, { ...memoryPage([{ ...record, scope: nextScope, text: "Current project knowledge" }]), scope: nextScope });
  };
  const render = (selected: typeof scope | typeof nextScope) => <AppLanguageProvider locale="en"><MemoryPanel scope={selected} dispatch={dispatch}/></AppLanguageProvider>;
  await act(async () => root.render(render(scope)));
  await act(async () => root.render(render(nextScope)));
  await act(async () => release(memoryResult({ type: "read-memories", input: { scope } }, memoryPage([{ ...record, text: "Stale private scope" }]))));
  expect(document.body.textContent).toContain("Current project knowledge");
  expect(document.body.textContent).not.toContain("Stale private scope");
  expect(document.querySelector('[data-ui-memory-scope]')?.getAttribute('data-ui-memory-scope')).toBe("project");
});

it("requires explicit comparison before replacing a changed memory, preserving edited suggestions", async () => {
  const target = { ...record, revision: 2, text: "Current saved fact" };
  const candidate: MemoryRecord = { ...record, id: "mem_suggestion", state: "candidate", text: "Suggested fact", replaces: { id: record.id, revision: 1 } };
  const calls: Action[] = [];
  const dispatch = async (action: Action): Promise<ActionResult> => {
    calls.push(action); return memoryResult(action, memoryPage([target, candidate]));
  };
  await act(async () => root.render(<AppLanguageProvider locale="en"><MemoryPanel scope={scope} dispatch={dispatch}/></AppLanguageProvider>));
  await click('button', "Pending"); await click('button', "Confirm");
  await edit("Edited suggestion");
  expect(document.querySelector<HTMLButtonElement>('[data-ui-memory-editor] button[type="submit"]')!.disabled).toBe(true);
  await submit('[data-ui-memory-editor]');
  expect(calls.filter(action => action.type === "decide-memory")).toHaveLength(0);
  await click('button', "I have reviewed the current content");
  expect(document.querySelector<HTMLTextAreaElement>('[data-ui-memory-editor] textarea')!.value).toBe("Edited suggestion");
  await submit('[data-ui-memory-editor]');
  expect(calls.at(-1)).toMatchObject({ type: "decide-memory", input: { id: candidate.id, expectedRevision: 1, decision: "replace", replacement: { id: target.id, revision: 2 }, text: "Edited suggestion" } });
});
