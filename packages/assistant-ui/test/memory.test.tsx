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
  await click("button", "Edit");
  await edit("My draft");
  await act(async () =>
    document
      .querySelector("form")!
      .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })),
  );
  expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe("My draft");
  expect(document.body.textContent).toContain("Changed elsewhere");
  const leave = vi.fn();
  await act(async () => guard.current?.(leave));
  expect(leave).not.toHaveBeenCalled();
  await click('[role="alertdialog"] button', "Keep editing");
  await act(async () => root.render(node("zh-CN")));
  expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe("My draft");
  await click("button", "已核对当前内容");
  await act(async () =>
    document
      .querySelector("form")!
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
  expect((document.querySelector("textarea") as HTMLTextAreaElement).value.length).toBe(2500);
  expect((document.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(
    true,
  );
  await edit("Selected durable fact");
  await act(async () =>
    document
      .querySelector("form")!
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
    const details = document.querySelector("details")!;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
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
    const input = document.querySelector("textarea")!;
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
