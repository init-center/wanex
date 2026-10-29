// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { AssistantsSection } from "../src/ui/settings/assistants.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import type { Action, ActionResult, Snapshot } from "../src/application/model.js";
vi.mock("../src/ui/primitives/select.js", () => ({
  Select: ({ label, value, onValueChange, options, disabled }: any) => (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onValueChange(e.target.value)}
    >
      {options.map((o: any) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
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
const endpoint = (id: string, reasoning?: unknown) => ({
  id,
  protocol: { id: "openai-chat-completions" },
  model: {
    id,
    operations: ["conversation"],
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: [],
    ...(reasoning ? { reasoning } : {}),
  },
});
const snapshot = {
  view: {
    settings: {
      profile: {
        endpoints: [
          endpoint("model-a", { kind: "effort", options: [{ id: "high", label: "High" }] }),
          endpoint("model-b"),
        ],
      },
    },
  },
  team: { page: { messages: [] } },
} as unknown as Snapshot;
for (const target of ["default", "model-b"])
  it(`clears the old reasoning option when changing model to ${target}`, async () => {
    const profile = {
      id: "asst_a",
      name: "Audit",
      description: "",
      identity: "",
      workingRules: "",
      access: "workspace",
      modelEndpointId: "model-a",
      reasoningOptionId: "high",
      revision: 1,
      archived: false,
      updatedAt: 1,
    };
    const calls: Action[] = [];
    const dispatch = async (action: Action): Promise<ActionResult> => {
      calls.push(action);
      return {
        ok: true,
        action: action.type,
        snapshot,
        ...(action.type === "list-assistants"
          ? {
              output: {
                kind: "web.assistant-library",
                result: { kind: "assistant.library", available: true, assistants: [profile] },
              },
            }
          : {}),
      } as ActionResult;
    };
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <AssistantsSection
            snapshot={snapshot}
            dispatch={dispatch}
            navigationGuard={{ current: undefined }}
          />
        </AppLanguageProvider>,
      ),
    );
    await act(async () =>
      document.querySelector<HTMLButtonElement>("[data-ui-assistant-open]")!.click(),
    );
    const select = document.querySelector<HTMLSelectElement>('select[aria-label="Default model"]')!;
    expect(select).not.toBeNull();
    await act(async () => {
      select.value = target;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () =>
      document
        .querySelector("form")!
        .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })),
    );
    const save = calls.find((a) => a.type === "save-assistant");
    expect(
      save?.type === "save-assistant" ? save.input.definition.reasoningOptionId : undefined,
    ).toBeUndefined();
  });
