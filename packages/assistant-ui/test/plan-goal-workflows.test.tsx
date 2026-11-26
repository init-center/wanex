// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Action, Snapshot } from "../src/application/model.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { GoalModeControl, ImplementPlan } from "../src/ui/conversation-actions/controls.js";
import {
  GoalConfigDialog,
  buildStartGoalOptions,
  countGoalConfigOptions,
  emptyGoalConfigDraft,
} from "../src/ui/conversation-actions/goal-form.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = undefined;
  document.body.innerHTML = "";
});

function planSnapshot(): Snapshot {
  return {
    view: {
      conversationCanSubmit: true,
    },
    conversation: {
      sessionId: "ses_plan_1",
      operationId: "op_plan_1",
      operation: {
        plan: {
          ready: true,
          content: {
            title: "Initial Plan",
            summary: "Initial summary",
            steps: [
              { id: "step_1", title: "Inspect files", detail: "Check src/" },
              { id: "step_2", title: "Write tests" },
            ],
          },
        },
      },
    },
  } as unknown as Snapshot;
}

function setInputValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Plan interactive step editor & rejection", () => {
  it("edits, reorders, adds, removes steps and dispatches revise + execute", async () => {
    const dispatched: Action[] = [];
    const dispatch = vi.fn(async (action: Action) => {
      dispatched.push(action);
      return true;
    });
    const onImplemented = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <ImplementPlan
            snapshot={planSnapshot()}
            dispatch={dispatch}
            onEdit={() => {}}
            onImplemented={onImplemented}
          />
        </AppLanguageProvider>,
      );
    });

    const editStepsButton = document.querySelector<HTMLButtonElement>('[data-ui-action="edit-plan-steps"]');
    expect(editStepsButton).not.toBeNull();
    await act(async () => {
      editStepsButton!.click();
    });

    const titleInput = document.querySelector<HTMLInputElement>("[data-ui-plan-title-input]")!;
    expect(titleInput.value).toBe("Initial Plan");
    await act(async () => {
      setInputValue(titleInput, "Updated Plan");
    });

    // Reorder step 2 up to position 0
    const stepItems = () => [...document.querySelectorAll<HTMLLIElement>("[data-ui-editor-step]")];
    expect(stepItems()).toHaveLength(2);
    await act(async () => {
      stepItems()[1]!.querySelector<HTMLButtonElement>('[data-ui-plan-step-move="up"]')!.click();
    });
    expect(
      stepItems()[0]!.querySelector<HTMLInputElement>("[data-ui-plan-step-title]")!.value,
    ).toBe("Write tests");

    // Add a third step and fill it
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-action="add-plan-step"]')!.click();
    });
    expect(stepItems()).toHaveLength(3);
    await act(async () => {
      setInputValue(
        stepItems()[2]!.querySelector<HTMLInputElement>("[data-ui-plan-step-title]")!,
        "Run verification",
      );
    });

    // Remove the middle step ("Inspect files")
    await act(async () => {
      stepItems()[1]!.querySelector<HTMLButtonElement>("[data-ui-plan-step-remove]")!.click();
    });
    expect(stepItems()).toHaveLength(2);

    // Save & Implement
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>('[data-ui-action="save-and-implement-plan"]')!
        .click();
    });

    expect(dispatched.map((item) => item.type)).toEqual([
      "revise-plan-proposal",
      "execute-plan-proposal",
    ]);
    expect(dispatched[0]).toMatchObject({
      type: "revise-plan-proposal",
      input: {
        conversation: { sessionId: "ses_plan_1", operationId: "op_plan_1" },
        expectedRevision: 1,
        title: "Updated Plan",
        steps: [
          { id: "step_2", title: "Write tests" },
          { title: "Run verification" },
        ],
      },
    });
    expect(dispatched[1]).toMatchObject({
      type: "execute-plan-proposal",
      input: {
        conversation: { sessionId: "ses_plan_1", operationId: "op_plan_1" },
        expectedRevision: 1,
      },
    });
    expect(onImplemented).toHaveBeenCalledOnce();
  });

  it("dispatches explicit plan rejection", async () => {
    const dispatched: Action[] = [];
    const dispatch = vi.fn(async (action: Action) => {
      dispatched.push(action);
      return true;
    });
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <ImplementPlan snapshot={planSnapshot()} dispatch={dispatch} />
        </AppLanguageProvider>,
      );
    });

    await act(async () => {
      document
        .querySelector<HTMLButtonElement>('[data-ui-action="reject-conversation-plan"]')!
        .click();
    });

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: "decide-plan-proposal",
      input: {
        conversation: { sessionId: "ses_plan_1", operationId: "op_plan_1" },
        expectedRevision: 1,
        decision: "reject",
      },
    });
  });
});

describe("Complete Goal configuration form", () => {
  it("parses boundaries, constraints, successCriteria, and stopPolicy and submits them cleanly", async () => {
    const onStartGoal = vi.fn();
    const onConfigure = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <GoalModeControl
            disabled={false}
            configuredCount={4}
            onConfigure={onConfigure}
            onLeave={() => {}}
          />
          <GoalConfigDialog
            mode="start"
            initialDraft={emptyGoalConfigDraft()}
            onStartGoal={onStartGoal}
            onClose={() => {}}
          />
        </AppLanguageProvider>,
      );
    });

    const configureBtn = document.querySelector<HTMLButtonElement>("[data-ui-goal-configure]")!;
    expect(configureBtn.getAttribute("data-configured")).toBe("true");
    await act(async () => {
      configureBtn.click();
    });
    expect(onConfigure).toHaveBeenCalledOnce();

    await act(async () => {
      setInputValue(
        document.querySelector<HTMLTextAreaElement>('[data-ui-goal-field="objective"]')!,
        "Ship reliable pagination",
      );
      setInputValue(
        document.querySelector<HTMLTextAreaElement>('[data-ui-goal-field="successCriteria"]')!,
        "All integration tests pass\nZero regressions in existing suite",
      );
      setInputValue(
        document.querySelector<HTMLTextAreaElement>('[data-ui-goal-field="boundaries"]')!,
        "Only touch packages/assistant-ui",
      );
      setInputValue(
        document.querySelector<HTMLTextAreaElement>('[data-ui-goal-field="constraints"]')!,
        "No new runtime dependencies",
      );
      setInputValue(
        document.querySelector<HTMLInputElement>('[data-ui-goal-field="maxAttempts"]')!,
        "6",
      );
      setInputValue(
        document.querySelector<HTMLInputElement>(
          '[data-ui-goal-field="maxConsecutiveBlockedAttempts"]',
        )!,
        "2",
      );
      setInputValue(
        document.querySelector<HTMLInputElement>('[data-ui-goal-field="deadlineAt"]')!,
        "2026-12-31T23:59",
      );
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-action="submit-goal-config"]')!.click();
    });

    expect(onStartGoal).toHaveBeenCalledOnce();
    const [objective, submittedDraft] = onStartGoal.mock.calls[0]!;
    expect(objective).toBe("Ship reliable pagination");
    const options = buildStartGoalOptions(submittedDraft);
    expect(options).toEqual({
      successCriteria: ["All integration tests pass", "Zero regressions in existing suite"],
      boundaries: ["Only touch packages/assistant-ui"],
      constraints: ["No new runtime dependencies"],
      stopPolicy: {
        maxAttempts: 6,
        maxConsecutiveBlockedAttempts: 2,
        deadlineAt: Math.trunc(Date.parse("2026-12-31T23:59")),
      },
    });
    expect(countGoalConfigOptions(submittedDraft)).toBe(7);
  });
});
