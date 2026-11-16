import type { WanexDesktopProviderRelaunchProofResult } from "./proof-contract.js";
import type { WanexDesktopProviderJourneyProofContext } from "./provider-multimodal-proof.js";

export interface WanexDesktopProviderGoalProofExpected {
  readonly modelId: string;
  readonly goalObjective: string;
  readonly goalCriterion: string;
  readonly goalFirstResponse: string;
  readonly goalFinalResponse: string;
}

export async function runWanexDesktopProviderGoalProof(
  expected: WanexDesktopProviderGoalProofExpected,
  context: WanexDesktopProviderJourneyProofContext,
): Promise<WanexDesktopProviderRelaunchProofResult> {
  const ready = await context.waitFor(
    () => {
      const sessionId = selectedSessionId();
      const workflows = document.querySelector('[data-ui-action="open-add-menu"]');
      if (
        context.configuredProviderCount() !== 2 ||
        !context.providerReady() ||
        sessionId === undefined ||
        !(workflows instanceof HTMLButtonElement) ||
        workflows.disabled
      ) {
        return undefined;
      }
      return { sessionId, workflows };
    },
    10_000,
    "goal_ready",
  );

  const item = await context.openAddMenuItem(ready.workflows, "open-goal");
  item.click();
  const form = await context.waitFor(
    () => {
      const form = document.querySelector("[data-ui-composer]");
      const textarea = form?.querySelector('textarea[name="text"]');
      const button = form?.querySelector('button[type="submit"]');
      return form instanceof HTMLFormElement &&
        textarea instanceof HTMLTextAreaElement &&
        !textarea.disabled &&
        button instanceof HTMLButtonElement &&
        document.querySelector("[data-ui-goal-mode]")
        ? { textarea, button }
        : undefined;
    },
    10_000,
    "goal_composer",
  );
  if (document.querySelector("[data-ui-goal-form]"))
    throw new Error("Goal still uses a configuration form");
  context.setControlValue(form.textarea, expected.goalObjective);
  await context.waitFor(() => !form.button.disabled, 10_000, "goal_draft");
  const submittedAt = performance.now();
  form.button.click();
  const details = await context.waitFor(
    () => {
      const button = document.querySelector("[data-ui-goal-progress] button");
      return button instanceof HTMLButtonElement && selectedSessionId() === ready.sessionId
        ? button
        : undefined;
    },
    10_000,
    "goal_progress",
    goalDiagnostic,
  );
  details.click();
  const started = await context.waitFor(
    () => {
      const goal = document.querySelector("[data-ui-goal][data-ui-goal-revision]");
      const goalId = goal?.getAttribute("data-ui-goal") ?? "";
      const history = goal?.querySelector("[data-ui-goal-history]");
      return goal instanceof HTMLElement &&
        goalId.length > 0 &&
        history instanceof HTMLElement && history.querySelector("h3") !== null
        ? { goalId, history }
        : undefined;
    },
    10_000,
    "goal_details",
    goalDiagnostic,
  );
  if (started.history.hidden) throw new Error("Goal execution timeline should be visible");

  const terminal = await context.waitFor(
    () => {
      const goal = document.querySelector(
        `[data-ui-goal="${started.goalId}"][data-ui-goal-revision]`,
      );
      if (
        !(goal instanceof HTMLElement) ||
        goal.getAttribute("data-ui-goal-state") !== "succeeded"
      ) {
        return undefined;
      }
      const displayedAttempts = [...goal.querySelectorAll("[data-ui-goal-attempt]")];
      // History presents newest first; verify each attempt's chronological outcome.
      if (displayedAttempts.map(attempt => attempt.getAttribute("data-ui-goal-attempt")).join(",") !== "2,1") return undefined;
      const attempts = displayedAttempts.sort((a, b) =>
        Number(a.getAttribute("data-ui-goal-attempt")) - Number(b.getAttribute("data-ui-goal-attempt")));
      const attemptNumbers = attempts.map((attempt) =>
        Number(attempt.getAttribute("data-ui-goal-attempt")),
      );
      const verificationResults = attempts.map(
        (attempt) =>
          attempt
            .querySelector("[data-ui-goal-verification]")
            ?.getAttribute("data-ui-verification-result") ?? "",
      );
      const automaticContinuation = attemptNumbers.join(",") === "1,2";
      const noInternalProgressRatio = !/\b\d+\/\d+\b/.test(goal.textContent ?? "");
      const finalResponseVisible = [
        ...document.querySelectorAll('[data-ui-conversation-row][data-ui-role="assistant"]'),
      ].some((row) => row.textContent?.includes(expected.goalFinalResponse));
      const originalQuestions =
        [...document.querySelectorAll('[data-ui-conversation-row][data-ui-role="user"]')].filter(
          (row) => row.textContent?.includes(expected.goalObjective),
        ).length;
      const continuation = document.querySelectorAll('[data-ui-goal-continuation]');
      // Automatic input is a neutral note, never another copy of the user's question.
      const userVisible = originalQuestions === 1 && continuation.length === 1 &&
        continuation[0]?.getAttribute("role") === "note" &&
        !continuation[0].querySelector('[data-ui-edit-question]') &&
        !document.querySelector('[data-ui-conversation-timeline]')?.textContent?.includes("WANEX_GOAL_ATTEMPT_V1");
      const assistantRows = [
        ...document.querySelectorAll('[data-ui-conversation-row][data-ui-role="assistant"]'),
      ];
      const assistantVisible =
        assistantRows.some((row) => row.textContent?.includes(expected.goalFirstResponse)) &&
        finalResponseVisible;
      return attemptNumbers.join(",") === "1,2" &&
        verificationResults.join(",") === "failed,passed" &&
        automaticContinuation &&
        noInternalProgressRatio &&
        userVisible &&
        assistantVisible &&
        finalResponseVisible &&
        selectedSessionId() === ready.sessionId
        ? {
            attemptCount: attempts.length,
            automaticContinuation,
            assistantVisible,
            finalResponseVisible,
            userVisible,
            verificationResults,
          }
        : undefined;
    },
    30_000,
    "goal_terminal",
    goalDiagnostic,
  );

  const settledAt = performance.now();
  const redacted = context.redacted();
  return context.result({
    ok:
      redacted &&
      terminal.automaticContinuation &&
      terminal.finalResponseVisible &&
      selectedSessionId() === ready.sessionId,
    initialConfiguredProviderCount: 2,
    configuredProviderCount: 2,
    providerConfigured: true,
    providerReady: true,
    providerEvidenceRedacted: redacted,
    modelId: expected.modelId,
    sessionId: ready.sessionId,
    conversationSubmitted: true,
    userVisible: terminal.userVisible,
    assistantVisible: terminal.assistantVisible,
    responseVisible: true,
    goalStarted: true,
    goalAutonomousContinuation: terminal.automaticContinuation,
    goalSucceeded: true,
    goalSessionPreserved: selectedSessionId() === ready.sessionId,
    goalFinalResponseVisible: terminal.finalResponseVisible,
    goalAttemptCount: terminal.attemptCount,
    goalVerificationResults: terminal.verificationResults,
    journeyPreparation: submittedAt - context.startedAt,
    conversationSettlement: settledAt - submittedAt,
    rendererPostSettlement: performance.now() - settledAt,
  });

  function selectedSessionId(): string | undefined {
    const value =
      document
        .querySelector('[data-ui-session-select][aria-current="true"]')
        ?.getAttribute("data-ui-session-select") ?? "";
    return value.length === 0 ? undefined : value;
  }

  function goalDiagnostic(): string {
    if (selectedSessionId() !== ready.sessionId) return "goal_session_changed";
    const section = document.querySelector("[data-ui-goal]");
    const state = section?.getAttribute("data-ui-goal-state") ?? "missing";
    const attempts = [...(section?.querySelectorAll("[data-ui-goal-attempt]") ?? [])];
    const numbers = attempts.map(attempt => Number(attempt.getAttribute("data-ui-goal-attempt")));
    const verification = attempts.map(attempt => attempt.querySelector("[data-ui-goal-verification]")?.getAttribute("data-ui-verification-result") ?? "missing");
    const users = [...document.querySelectorAll('[data-ui-conversation-row][data-ui-role="user"]')].filter(row => row.textContent?.includes(expected.goalObjective)).length;
    const assistants = [...document.querySelectorAll('[data-ui-conversation-row][data-ui-role="assistant"]')];
    const first = assistants.some(row => row.textContent?.includes(expected.goalFirstResponse));
    const final = assistants.some(row => row.textContent?.includes(expected.goalFinalResponse));
    return `goal_${state}:attempts_${String(attempts.length)}:order_${numbers.join(",")}:verification_${verification.join(",")}:users_${users}:continuations_${document.querySelectorAll('[data-ui-goal-continuation]').length}:first_${first}:final_${final}:ratio_${/\b\d+\/\d+\b/.test(section?.textContent ?? "")}`;
  }
}
