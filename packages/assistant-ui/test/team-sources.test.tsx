// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { TeamSourcesDialog } from "../src/ui/team/sources.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import type { Action, ActionResult, Snapshot } from "../src/application/model.js";
const snapshot = { team: { page: { messages: [], participants: [] } } } as unknown as Snapshot;
const project = { id: `prj_${"a".repeat(64)}`, name: "Project A", displayPath: "/project/a" };
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function response(action: Action, linked = true): ActionResult {
  return {
    ok: true,
    action: action.type,
    snapshot,
    output:
      action.type === "read-projects"
        ? {
            kind: "web.projects",
            result: {
              kind: "assistant.projects",
              canPick: true,
              projects: [project],
              link: { revision: 1, project: linked ? project : null },
            },
          }
        : action.type === "read-memories"
          ? {
              kind: "web.memory",
              result: {
                kind: "assistant.memory-page",
                scope: action.input.scope,
                records: [],
                history: [],
              },
            }
          : undefined,
  } as ActionResult;
}
async function render(
  dispatch: (action: Action) => Promise<ActionResult>,
  conversationId = "team_a",
) {
  await act(async () =>
    root.render(
      <AppLanguageProvider locale="en">
        <TeamSourcesDialog
          open
          snapshot={snapshot}
          conversationId={conversationId}
          dispatch={dispatch}
          onClose={() => {}}
        />
      </AppLanguageProvider>,
    ),
  );
}
function button(text: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (el) => el.textContent === text,
  );
  if (!found) throw new Error(`Missing ${text}`);
  return found;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
async function draft() {
  await click("Conclusions");
  await click("Add memory");
  const area = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      area,
      "Unsaved decision",
    );
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
it("guards tab changes and close, retaining the draft until explicit discard", async () => {
  const close = vi.fn();
  const dispatch = async (action: Action) => response(action);
  function Host() {
    const [open, setOpen] = useState(true);
    return (
      <AppLanguageProvider locale="en">
        <TeamSourcesDialog
          open={open}
          snapshot={snapshot}
          conversationId="team_a"
          dispatch={dispatch}
          onClose={() => {
            close();
            setOpen(false);
          }}
        />
      </AppLanguageProvider>
    );
  }
  await act(async () => root.render(<Host />));
  await draft();
  await click("Sources");
  expect(document.body.textContent).toContain("Discard this memory draft?");
  expect(document.querySelector("textarea")!.value).toBe("Unsaved decision");
  await click("Keep editing");
  await act(async () =>
    document.querySelector<HTMLButtonElement>('button[aria-label="Close memory"]')!.click(),
  );
  expect(close).not.toHaveBeenCalled();
  await click("Keep editing");
  await click("Sources");
  await click("Discard changes");
  expect(document.querySelector("textarea")).toBeNull();
  await act(async () =>
    document.querySelector<HTMLButtonElement>('button[aria-label="Close memory"]')!.click(),
  );
  expect(close).toHaveBeenCalledOnce();
});
it("keeps saving scoped memory mounted and prevents closing or switching during mutation", async () => {
  let complete!: (result: ActionResult) => void;
  let pending: Action | undefined;
  const close = vi.fn();
  const dispatch = async (action: Action) =>
    action.type === "save-memory"
      ? new Promise<ActionResult>((resolve) => {
          complete = resolve;
          pending = action;
        })
      : response(action);
  await act(async () =>
    root.render(
      <AppLanguageProvider locale="en">
        <TeamSourcesDialog
          open
          snapshot={snapshot}
          conversationId="team_a"
          dispatch={dispatch}
          onClose={close}
        />
      </AppLanguageProvider>,
    ),
  );
  await draft();
  await act(async () =>
    document
      .querySelector("form")!
      .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })),
  );
  expect(button("Sources").disabled).toBe(true);
  expect(
    document.querySelector<HTMLButtonElement>('button[aria-label="Close memory"]')!.disabled,
  ).toBe(true);
  await act(async () =>
    document
      .querySelector('[role="alertdialog"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
  );
  expect(close).not.toHaveBeenCalled();
  await act(async () => complete({ ok: false, action: pending!.type, snapshot } as ActionResult));
  expect(document.querySelector("textarea")!.value).toBe("Unsaved decision");
});
it("does not let a late project query from another group restore a stale association", async () => {
  let old!: (result: ActionResult) => void;
  let oldAction!: Action;
  const dispatch = async (action: Action) =>
    action.type === "read-projects" && action.input.conversationId === "team_a"
      ? new Promise<ActionResult>((resolve) => {
          old = resolve;
          oldAction = action;
        })
      : response(action, false);
  await render(dispatch);
  await render(dispatch, "team_b");
  await act(async () => old(response(oldAction)));
  expect(button("Project knowledge").disabled).toBe(true);
  expect(document.body.textContent).not.toContain("/project/a");
});
it("rechecks the project on reopen and respects an unlinked result", async () => {
  let linked = true;
  const dispatch = async (action: Action) => response(action, linked);
  await render(dispatch);
  expect(button("Project knowledge").disabled).toBe(false);
  await act(async () => root.render(<div />));
  linked = false;
  await render(dispatch);
  expect(button("Project knowledge").disabled).toBe(true);
});
it("retries failed project reads without an unhandled rejection", async () => {
  let fail = true;
  const dispatch = async (action: Action) => {
    if (fail) throw new Error("offline");
    return response(action);
  };
  await render(dispatch);
  expect(document.body.textContent).toContain("The linked project could not be loaded.");
  fail = false;
  await click("Retry");
  expect(button("Project knowledge").disabled).toBe(false);
});
it("moves tab focus with arrows and activates manually with associated panels", async () => {
  await render(async (action) => response(action));
  const source = button("Sources"),
    conclusions = button("Conclusions");
  await act(async () => {
    source.focus();
    source.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  });
  expect(document.activeElement).toBe(conclusions);
  expect(source.getAttribute("aria-selected")).toBe("true");
  await click("Conclusions");
  const panel = document.querySelector('[role="tabpanel"]:not([hidden])')!;
  expect(panel.getAttribute("aria-labelledby")).toBe(conclusions.id);
  expect(conclusions.getAttribute("aria-controls")).toBe(panel.id);
  expect(document.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1);
});
it("shows the captured author name, participant name or localized kind instead of internal IDs", async () => {
  const sourceSnapshot = {
    team: {
      page: {
        participants: [{ participantId: "internal_user", kind: "user", displayName: "You" }],
        messages: [
          {
            messageId: "one",
            authorParticipantId: "internal_user",
            content: [{ type: "text", text: "Question" }],
          },
          {
            messageId: "two",
            authorParticipantId: "internal_agent",
            authorSnapshot: { name: "Saved reviewer" },
            content: [{ type: "text", text: "Answer" }],
          },
          {
            messageId: "three",
            authorParticipantId: "internal_missing",
            content: [{ type: "text", text: "Notice" }],
          },
        ],
      },
    },
  } as unknown as Snapshot;
  await act(async () =>
    root.render(
      <AppLanguageProvider locale="en">
        <TeamSourcesDialog
          open
          snapshot={sourceSnapshot}
          conversationId="team_a"
          dispatch={async (action) => response(action)}
          onClose={() => {}}
        />
      </AppLanguageProvider>,
    ),
  );
  expect([...document.querySelectorAll("article strong")].map((el) => el.textContent)).toEqual([
    "You",
    "Saved reviewer",
    "System",
  ]);
  expect(document.body.textContent).not.toContain("internal_");
});
