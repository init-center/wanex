// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Action, ActionResult, Snapshot } from "../src/application/model.js";
import type { AssistantProfile } from "@wanex/assistant/assistants";
import { AssistantsSection, type SettingsNavigationGuard } from "../src/ui/settings/assistants.js";
import { ComposerAssistantPicker } from "../src/ui/composer/assistant-picker.js";
import { TeamCreateDialog } from "../src/ui/team/create.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";

const roots: Root[] = [];
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(async () => {
    roots.splice(0).forEach((root) => root.unmount());
  });
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const snapshot = {
  view: { settings: { profile: { endpoints: [] } } },
  team: {
    availability: { capabilities: { canCreateDiscussion: true, canCreateCoordinated: true } },
  },
} as unknown as Snapshot;
const profile = (id: string, name: string): AssistantProfile => ({
  id,
  name,
  description: "Review work",
  identity: "Check sources",
  workingRules: "Preserve evidence",
  access: "read_only",
  revision: 1,
  archived: false,
  updatedAt: 1,
});
function dispatchFor(initial: readonly AssistantProfile[]) {
  let profiles = [...initial];
  const calls: Action[] = [];
  let rejectCreate = false;
  const dispatch = async (action: Action): Promise<ActionResult> => {
    calls.push(action);
    if (action.type === "list-assistants")
      return {
        ok: true,
        action: action.type,
        snapshot,
        output: {
          kind: "web.assistant-library",
          result: { kind: "assistant.library", available: true, assistants: [...profiles] },
        },
      };
    if (action.type === "save-assistant") {
      const current = profiles.find((item) => item.id === action.input.id);
      const result =
        (current?.revision ?? null) !== action.input.expectedRevision
          ? { kind: "assistant.conflict" as const, current: current ?? null }
          : {
              kind: "assistant.saved" as const,
              assistant: {
                ...action.input.definition,
                id: action.input.id,
                archived: action.input.archived,
                revision: (current?.revision ?? 0) + 1,
                updatedAt: 2,
              },
            };
      if (result.kind === "assistant.saved")
        profiles = [
          ...profiles.filter((item) => item.id !== result.assistant.id),
          result.assistant,
        ];
      return {
        ok: true,
        action: action.type,
        snapshot,
        output: { kind: "web.assistant-library", result },
      };
    }
    if (action.type === "create-team-conversation" && rejectCreate)
      return { ok: false, action: action.type, snapshot, message: "Controlled failure" };
    return { ok: true, action: action.type, snapshot };
  };
  return {
    dispatch,
    calls,
    replace: (next: AssistantProfile) => {
      profiles = [next];
    },
    failCreate: () => {
      rejectCreate = true;
    },
  };
}

it("loads the optional composer picker on demand, excludes archived identities and preserves locale search", async () => {
  const reviewer = profile("asst_reviewer", "Reviewer");
  const backend = dispatchFor([reviewer, { ...profile("asst_old", "Old"), archived: true }]);
  const onChange = vi.fn();
  const node = (locale: "en" | "zh-CN", busy = false) => <AppLanguageProvider locale={locale}>
    <ComposerAssistantPicker selected={null} busy={busy} dispatch={backend.dispatch} onChange={onChange} />
  </AppLanguageProvider>;
  const root = await render(node("en"));
  expect(backend.calls).toHaveLength(0);
  expect(document.querySelector("[data-ui-assistant-selector]")?.textContent).toContain("General");
  await click("[data-ui-assistant-selector]");
  await vi.waitFor(() => expect(document.querySelector('[data-ui-assistant-option="asst_reviewer"]')).not.toBeNull());
  expect(document.querySelector('[data-ui-assistant-option="asst_old"]')).toBeNull();
  await input('[data-ui-assistant-popup] input', "Review");
  await act(async () => root.render(node("zh-CN")));
  expect((document.querySelector('[data-ui-assistant-popup] input') as HTMLInputElement).value).toBe("Review");
  expect(onChange).not.toHaveBeenCalled();
  await click('[data-ui-assistant-option="asst_reviewer"]');
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: "asst_reviewer", name: "Reviewer" }));
  await act(async () => root.render(node("zh-CN", true)));
  expect((document.querySelector("[data-ui-assistant-selector]") as HTMLButtonElement).disabled).toBe(true);
});

it("starts from a saved assistant through the existing dirty draft guard", async () => {
  const reviewer = profile("asst_reviewer", "Reviewer");
  const backend = dispatchFor([reviewer]);
  const start = vi.fn();
  await render(<AppLanguageProvider locale="en"><AssistantsSection snapshot={snapshot} dispatch={backend.dispatch} navigationGuard={{ current: undefined }} onStartConversation={start} /></AppLanguageProvider>);
  await vi.waitFor(() => expect(document.querySelector("[data-ui-assistant-open]")).not.toBeNull());
  await click("[data-ui-assistant-open]");
  await input('input[name="assistantName"]', "Unsaved name");
  await click('[data-ui-action="assistant-start-conversation"]');
  expect(start).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
});

it("preserves an assistant draft across locale changes, protects navigation and retains conflict evidence", async () => {
  const writer = profile("asst_writer", "Writer");
  const backend = dispatchFor([writer]);
  const guard: SettingsNavigationGuard = { current: undefined };
  const root = await render(
    <AppLanguageProvider locale="en">
      <AssistantsSection snapshot={snapshot} dispatch={backend.dispatch} navigationGuard={guard} />
    </AppLanguageProvider>,
  );
  await vi.waitFor(() => expect(document.querySelector("[data-ui-assistant-open]")).not.toBeNull());
  await click("[data-ui-assistant-open]");
  await input('input[name="assistantName"]', "Draft writer");
  const leave = vi.fn();
  await act(async () => guard.current?.(leave));
  expect(leave).not.toHaveBeenCalled();
  await click('[role="alertdialog"] button');
  await act(async () =>
    root.render(
      <AppLanguageProvider locale="zh-CN">
        <AssistantsSection
          snapshot={snapshot}
          dispatch={backend.dispatch}
          navigationGuard={guard}
        />
      </AppLanguageProvider>,
    ),
  );
  expect((document.querySelector('input[name="assistantName"]') as HTMLInputElement).value).toBe(
    "Draft writer",
  );
  backend.replace({ ...writer, revision: 2, name: "External writer" });
  await submit("[data-ui-assistant-settings] form");
  expect(document.body.textContent).toContain("草稿已保留");
  expect((document.querySelector('input[name="assistantName"]') as HTMLInputElement).value).toBe(
    "Draft writer",
  );
  expect(backend.calls.filter((action) => action.type === "save-assistant")).toHaveLength(1);
});

it("creates a new assistant with stable identity, explicit save and a separate capability preference", async () => {
  const backend = dispatchFor([]);
  const guard: SettingsNavigationGuard = { current: undefined };
  await render(
    <AssistantsSection snapshot={snapshot} dispatch={backend.dispatch} navigationGuard={guard} />,
  );
  await vi.waitFor(() =>
    expect(
      (document.querySelector('[data-ui-action="new-assistant"]') as HTMLButtonElement)?.disabled,
    ).toBe(false),
  );
  await click('[data-ui-action="new-assistant"]');
  await click("#assistant-tab-capabilities");
  expect(document.querySelector('[data-ui-assistant-tool="workspaceRead"]')).not.toBeNull();
  const delegation = document.querySelector<HTMLInputElement>(
    '[data-ui-assistant-tool="delegation"]',
  );
  expect(delegation?.checked).toBe(true);
  await click('[data-ui-assistant-tool="delegation"]');
  expect(delegation?.checked).toBe(false);
  await input('input[name="assistantName"]', "Researcher");
  expect(backend.calls.some((action) => action.type === "save-assistant")).toBe(false);
  await submit("[data-ui-assistant-settings] form");
  const save = backend.calls.find((action) => action.type === "save-assistant");
  expect(save).toMatchObject({
    type: "save-assistant",
    input: {
      id: expect.stringMatching(/^asst_/),
      expectedRevision: null,
      definition: { name: "Researcher", identity: "", workingRules: "", access: "workspace" },
    },
  });
  expect(
    save?.type === "save-assistant" ? save.input.definition.toolPreferences : undefined,
  ).toMatchObject({
    delegation: false,
    workspaceRead: true,
  });
  await input('input[name="assistantName"]', "Researcher updated");
  await submit("[data-ui-assistant-settings] form");
  const saves = backend.calls.filter((action) => action.type === "save-assistant");
  expect(saves).toHaveLength(2);
  expect(saves[1]).toMatchObject({
    input: { id: save?.type === "save-assistant" ? save.input.id : "missing", expectedRevision: 1 },
  });
});

it("returns from inline assistant creation with the group draft and selection intact, and reuses a failed admission", async () => {
  const backend = dispatchFor([profile("asst_review", "Reviewer")]);
  const created = vi.fn();
  await render(
    <TeamCreateDialog
      snapshot={snapshot}
      dispatch={backend.dispatch}
      onClose={() => {}}
      onCreated={created}
    />,
  );
  await vi.waitFor(() => expect(document.querySelector('input[type="checkbox"]')).not.toBeNull());
  await input("[data-ui-team-create-dialog] form>label input", "Design review");
  await click('input[type="checkbox"]');
  await click('[data-ui-action="new-group-assistant"]');
  await vi.waitFor(() =>
    expect(document.querySelector('input[name="assistantName"]')).not.toBeNull(),
  );
  await input('input[name="assistantName"]', "Writer");
  await submit("[data-ui-assistant-settings] form");
  await vi.waitFor(() =>
    expect(document.querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(2),
  );
  expect(
    (document.querySelector("[data-ui-team-create-dialog] form>label input") as HTMLInputElement)
      .value,
  ).toBe("Design review");
  backend.failCreate();
  await submit("[data-ui-team-create-dialog] form");
  await submit("[data-ui-team-create-dialog] form");
  const requests = backend.calls.filter((action) => action.type === "create-team-conversation");
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[0]).toMatchObject({
    input: {
      title: "Design review",
      mode: "discussion",
      members: [{ assistantId: "asst_review", expectedRevision: 1 }, { expectedRevision: 1 }],
    },
  });
  expect(created).not.toHaveBeenCalled();
});

it("offers inline assistant creation without rendering an empty member list", async () => {
  const backend = dispatchFor([]);
  await render(
    <TeamCreateDialog
      snapshot={snapshot}
      dispatch={backend.dispatch}
      onClose={() => {}}
      onCreated={() => {}}
    />,
  );
  await vi.waitFor(() =>
    expect(
      document.querySelector<HTMLButtonElement>('[data-ui-action="new-group-assistant"]')?.disabled,
    ).toBe(false),
  );
  expect(document.querySelector("[data-ui-team-member-picker]")).toBeNull();
  expect(document.body.textContent).toContain("No assistants yet.");
  await click('[data-ui-action="new-group-assistant"]');
  expect(document.querySelector('input[name="assistantName"]')).not.toBeNull();
});

it("previews avatars in a local draft, cancels without changes and commits only with the outer save", async () => {
  const backend = dispatchFor([{ ...profile("asst_writer", "Writer"), avatarId: "pearl" }]);
  const guard: SettingsNavigationGuard = { current: undefined };
  const editor = (
    <AssistantsSection snapshot={snapshot} dispatch={backend.dispatch} navigationGuard={guard} />
  );
  const root = await render(<AppLanguageProvider locale="en">{editor}</AppLanguageProvider>);
  await click("[data-ui-assistant-open]");
  await input('input[name="assistantName"]', "My writer");
  await click("[data-ui-avatar-edit]");
  expect(document.querySelectorAll('[data-ui-avatar-picker] [role="radio"]')).toHaveLength(8);
  await click('[data-ui-avatar-choice="leonardo"]');
  expect(
    document
      .querySelector("[data-ui-avatar-edit] [data-ui-avatar]")
      ?.getAttribute("data-ui-avatar"),
  ).toBe("pearl");
  await click("[data-ui-avatar-picker] header button");
  await click("[data-ui-avatar-edit]");
  expect(
    document.querySelector('[data-ui-avatar-choice="pearl"]')?.getAttribute("aria-checked"),
  ).toBe("true");
  await click('[data-ui-avatar-choice="leonardo"]');
  await act(async () =>
    root.render(<AppLanguageProvider locale="zh-CN">{editor}</AppLanguageProvider>),
  );
  expect(
    document.querySelector('[data-ui-avatar-choice="leonardo"]')?.getAttribute("aria-checked"),
  ).toBe("true");
  expect(document.querySelector("[data-ui-avatar-picker]")?.textContent).toContain("选择头像");
  await click("[data-ui-avatar-apply]");
  expect(
    document
      .querySelector("[data-ui-avatar-edit] [data-ui-avatar]")
      ?.getAttribute("data-ui-avatar"),
  ).toBe("leonardo");
  expect(backend.calls.filter((action) => action.type === "save-assistant")).toHaveLength(0);
  await submit("[data-ui-assistant-settings] form");
  expect(backend.calls.find((action) => action.type === "save-assistant")).toMatchObject({
    input: { definition: { name: "My writer", avatarId: "leonardo" } },
  });
  await click("[data-ui-avatar-edit]");
  await click('[data-ui-avatar-choice="ada"]');
  await click("[data-ui-avatar-apply]");
  const leave = vi.fn();
  await act(async () => guard.current?.(leave));
  expect(leave).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
});

it("keeps mode visible, filters members without losing selection, and names the inline return destination", async () => {
  const backend = dispatchFor(
    Array.from({ length: 8 }, (_, i) => profile(`asst_${i}`, `Researcher ${i}`)),
  );
  await render(
    <TeamCreateDialog
      snapshot={snapshot}
      dispatch={backend.dispatch}
      onClose={() => {}}
      onCreated={() => {}}
    />,
  );
  await vi.waitFor(() =>
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(8),
  );
  expect(document.querySelector("[data-ui-team-mode]")?.closest("details")).toBeNull();
  await click('input[type="checkbox"]');
  await input('input[type="search"]', "Researcher 7");
  expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
  await click('input[type="checkbox"]');
  expect(document.querySelector("[data-ui-member-count]")?.textContent).toContain("2 / 8");
  await input('input[type="search"]', "");
  expect(document.querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(2);
  await click('[data-ui-action="new-group-assistant"]');
  expect(document.querySelector("[data-ui-assistant-settings]")?.textContent).toContain(
    "Back to group",
  );
});

it("defaults to the available mode and rejects an unsupported mode", async () => {
  const backend = dispatchFor([profile("asst_a", "A"), profile("asst_b", "B")]);
  const onlyCoordinated = {
    ...snapshot,
    team: {
      ...snapshot.team,
      availability: {
        ...snapshot.team.availability!,
        capabilities: { ...snapshot.team.availability!.capabilities, canCreateDiscussion: false },
      },
    },
  };
  await render(
    <TeamCreateDialog
      snapshot={onlyCoordinated}
      dispatch={backend.dispatch}
      onClose={() => {}}
      onCreated={() => {}}
    />,
  );
  await vi.waitFor(() =>
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(2),
  );
  const modes = document.querySelectorAll<HTMLButtonElement>("[data-ui-team-mode] button");
  expect(modes[0]!.disabled).toBe(true);
  expect(modes[1]!.getAttribute("aria-pressed")).toBe("true");
  await input("[data-ui-team-create-dialog] form>label input", "Review");
  for (const checkbox of document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
    await act(async () => checkbox.click());
  await submit("[data-ui-team-create-dialog] form");
  expect(backend.calls.find((action) => action.type === "create-team-conversation")).toMatchObject({
    input: { mode: "coordinated" },
  });
});

it("undoes only the imported working rules and drops undo after manual edits", async () => {
  const backend = dispatchFor([profile("asst_writer", "Writer")]);
  await render(
    <AssistantsSection
      snapshot={snapshot}
      dispatch={backend.dispatch}
      navigationGuard={{ current: undefined }}
    />,
  );
  await vi.waitFor(() => expect(document.querySelector("[data-ui-assistant-open]")).not.toBeNull());
  await click("[data-ui-assistant-open]");
  async function importText(text: string) {
    const file = new File([text], "AGENTS.md", { type: "text/markdown" });
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => new TextEncoder().encode(text).buffer,
    });
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(fileInput, "files", { configurable: true, value: [file] });
    await act(async () => fileInput.dispatchEvent(new Event("change", { bubbles: true })));
  }
  await importText("Imported instructions");
  expect(document.querySelector<HTMLTextAreaElement>("#assistant-rules")?.value).toBe(
    "Imported instructions",
  );
  const undo = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent === "Undo",
  )!;
  await act(async () => undo.click());
  expect(document.querySelector<HTMLTextAreaElement>("#assistant-rules")?.value).toBe(
    "Preserve evidence",
  );
  expect(backend.calls.filter((action) => action.type === "save-assistant")).toHaveLength(0);
  await importText("Second import");
  await act(async () => {
    const field = document.querySelector<HTMLTextAreaElement>("#assistant-rules")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      field,
      "My newer edit",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect([...document.querySelectorAll("button")].some((node) => node.textContent === "Undo")).toBe(
    false,
  );
  expect(document.querySelector<HTMLTextAreaElement>("#assistant-rules")?.value).toBe(
    "My newer edit",
  );
});

async function render(node: ReactNode): Promise<Root> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => root.render(node));
  return root;
}
async function click(selector: string): Promise<void> {
  await act(async () => {
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`Missing ${selector}`);
    element.click();
  });
}
async function input(selector: string, value: string): Promise<void> {
  await act(async () => {
    const element = document.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit(selector: string): Promise<void> {
  await act(async () => {
    document
      .querySelector(selector)!
      .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
  });
}
