import type { WanexDesktopProviderRelaunchProofResult } from "./proof-contract.js";
import type { WanexDesktopProviderJourneyProofContext } from "./provider-multimodal-proof.js";

export interface WanexDesktopProviderPlanProofExpected {
  readonly modelId: string;
  readonly planRequest: string;
  readonly planQuestion: string;
  readonly planAnswer: string;
  readonly planTitle: string;
  readonly planSummary: string;
  readonly planStepId: string;
  readonly planStepTitle: string;
  readonly planResponse: string;
}

export async function runWanexDesktopProviderPlanProof(expected: WanexDesktopProviderPlanProofExpected, context: WanexDesktopProviderJourneyProofContext): Promise<WanexDesktopProviderRelaunchProofResult> {
  const sessionId = await context.waitFor(() => context.configuredProviderCount() === 2 && context.providerReady() ? selectedSessionId() : undefined, 10_000, "plan_ready");
  const trigger = document.querySelector('[data-ui-action="open-add-menu"]');
  const mode = await context.openAddMenuItem(trigger, "toggle-plan-mode");
  mode.click();
  const form = await context.waitFor(() => {
    const form = document.querySelector('[data-ui-composer]');
    const textarea = form?.querySelector('textarea[name="text"]');
    const button = form?.querySelector('button[type="submit"]');
    return form instanceof HTMLFormElement && textarea instanceof HTMLTextAreaElement && !textarea.disabled && button instanceof HTMLButtonElement && document.querySelector('[data-ui-plan-mode]') ? { form, textarea, button } : undefined;
  }, 10_000, "plan_form");
  context.setControlValue(form.textarea, expected.planRequest);
  await context.waitFor(() => !form.button.disabled, 10_000, "plan_draft");
  const submittedAt = performance.now();
  form.button.click();
  const question = await context.waitFor(() => {
    const card = document.querySelector('[data-ui-user-input]');
    const option = card?.querySelector('input[value="current"]');
    const textarea = card?.querySelector('textarea');
    const submit = card?.querySelector('button[type="submit"]');
    return card instanceof HTMLFormElement && card.textContent?.includes(expected.planQuestion) && option instanceof HTMLInputElement && textarea instanceof HTMLTextAreaElement && submit instanceof HTMLButtonElement && submit.disabled && !option.checked ? { card, option, textarea, submit } : undefined;
  }, 20_000, "plan_question", diagnostic);
  if (document.querySelector('[data-ui-action="implement-conversation-plan"]')) throw new Error("Plan was approved before clarification");
  question.option.click();
  context.setControlValue(question.textarea, expected.planAnswer);
  await context.waitFor(() => !question.submit.disabled, 10_000, "question_draft");
  const collapse = question.card.querySelector('button[aria-label="Collapse question"]');
  if (!(collapse instanceof HTMLButtonElement)) throw new Error("Question collapse unavailable");
  collapse.click();
  const reopen = await context.waitFor(() => {
    const button = document.querySelector('[data-ui-user-input-collapsed] button');
    return button instanceof HTMLButtonElement ? button : undefined;
  }, 10_000, "question_collapsed");
  reopen.click();
  const answer = await context.waitFor(() => {
    const card = document.querySelector('[data-ui-user-input]');
    const option = card?.querySelector('input[value="current"]');
    const textarea = card?.querySelector('textarea');
    const submit = card?.querySelector('button[type="submit"]');
    return option instanceof HTMLInputElement && option.checked && textarea instanceof HTMLTextAreaElement && textarea.value === expected.planAnswer && submit instanceof HTMLButtonElement && !submit.disabled ? submit : undefined;
  }, 10_000, "question_draft_preserved");
  answer.click();
  const ready = await context.waitFor(() => {
    const timeline = document.querySelector('[data-ui-conversation-timeline]');
    const button = document.querySelector('[data-ui-action="implement-conversation-plan"]');
    const text = timeline?.textContent ?? "";
    return selectedSessionId() === sessionId && timeline?.getAttribute("data-ui-conversation-state") === "succeeded" && button instanceof HTMLButtonElement && !button.disabled && text.includes(expected.planTitle) && text.includes(expected.planSummary) && text.includes(expected.planStepTitle) && !timeline.hasAttribute("data-ui-plan-execution") ? { button } : undefined;
  }, 20_000, "plan_open", diagnostic);
  ready.button.click();
  const execution = await context.waitFor(() => {
    const timeline = document.querySelector('[data-ui-conversation-timeline]');
    const proposalId = timeline?.getAttribute("data-ui-plan-proposal");
    const revision = Number(timeline?.getAttribute("data-ui-plan-revision"));
    const confirmations = document.querySelectorAll('[data-ui-plan-confirmation]');
    const userVisible = confirmations.length === 1 && confirmations[0]?.textContent === "Implement this plan" && ![...document.querySelectorAll('[data-ui-conversation-row][data-ui-role="user"]')].some(row => /Execute approved plan |plan_conversation_/.test(row.textContent ?? ""));
    const responseVisible = [...document.querySelectorAll('[data-ui-conversation-row][data-ui-role="assistant"]')].some(row => row.textContent?.includes(expected.planResponse));
    return selectedSessionId() === sessionId && proposalId && revision === 2 && timeline?.getAttribute("data-ui-plan-state") === "approved" && timeline.getAttribute("data-ui-plan-execution") === "succeeded" && timeline.getAttribute("data-ui-conversation-state") === "succeeded" && userVisible && responseVisible && !document.querySelector('[data-ui-plan-mode]') ? { revision } : undefined;
  }, 20_000, "plan_execution", diagnostic);
  const settledAt = performance.now();
  const redacted = context.redacted();
  return context.result({ ok: redacted && selectedSessionId() === sessionId,
    initialConfiguredProviderCount: 2, configuredProviderCount: 2, providerConfigured: true, providerReady: true, providerEvidenceRedacted: redacted, modelId: expected.modelId, sessionId,
    conversationSubmitted: true, userVisible: true, assistantVisible: true, responseVisible: true,
    planGenerated: true, planReadyBeforeApproval: true, planExecutionAbsentBeforeApproval: true, planApproved: true, planExecuted: true, planSessionPreserved: selectedSessionId() === sessionId, planResponseVisible: true, planProposalRevision: execution.revision,
    journeyPreparation: submittedAt - context.startedAt, conversationSettlement: settledAt - submittedAt, rendererPostSettlement: performance.now() - settledAt });

  function selectedSessionId(): string | undefined {
    return document.querySelector('[data-ui-session-select][aria-current="true"]')?.getAttribute("data-ui-session-select") || undefined;
  }
  function diagnostic(): string {
    const timeline = document.querySelector('[data-ui-conversation-timeline]');
    return [
      `state_${timeline?.getAttribute("data-ui-conversation-state") ?? "missing"}`,
      `session_${selectedSessionId() === sessionId}`,
      `plan_ready_${document.querySelector('[data-ui-action="implement-conversation-plan"]') !== null}`,
      `execution_${timeline?.getAttribute("data-ui-plan-execution") ?? "absent"}`,
    ].join(":");
  }
}
