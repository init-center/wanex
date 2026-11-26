import type {
  PlanProposalRecord,
  SessionInputRecord,
  SessionMessageRecord,
  SessionTurnRecord,
  ToolExecutionRecord,
} from "@wanex/protocol";
import type { AppStore } from "../../storage.js";
import type { WanexAppConversationPlan } from "../../types-conversation-operation.js";
import type { WanexAppSessionTranscriptRow } from "../../types-read-model.js";
import { conversationPlanId, proposedPlanText } from "./conversation.js";
import { conversationPlanContent } from "./conversation-content.js";
import { matchesPlanExecution, PLAN_PROGRESS_TOOL, projectPlanStepProgress } from "./progress.js";

function content(proposal: Pick<PlanProposalRecord, "title" | "summary" | "steps">) {
  return {
    title: proposal.title,
    summary: proposal.summary,
    steps: proposal.steps.map((step) => ({
      id: step.id,
      title: step.title,
      ...(step.detail === undefined ? {} : { detail: step.detail }),
    })),
  };
}
export function previewConversationPlan(text: string): WanexAppConversationPlan {
  return { ready: true, content: content(conversationPlanContent(text)) };
}

export async function readCapturedConversationPlan(
  storage: AppStore,
  sessionId: string,
  turnId: string,
): Promise<WanexAppConversationPlan | undefined> {
  const proposal = await storage.getPlanProposal({
    proposalId: conversationPlanId(sessionId, turnId),
  });
  if (proposal === null) return undefined;
  if (proposal.source.sessionId !== sessionId || proposal.source.headTurnId !== turnId) {
    return undefined;
  }
  if (proposal.execution) {
    const execution = await storage.getSessionTurn(proposal.execution.turnId);
    if (execution && matchesPlanExecution(proposal, execution)) {
      return await executedPlan(storage, proposal, execution);
    }
  }
  return {
    ready: proposal.state === "open",
    ...(proposal.source.headMessageId === undefined
      ? {}
      : { sourceMessageId: `message:${proposal.source.headMessageId}` }),
    content: content(proposal),
  };
}

export async function readExecutionPlan(
  storage: AppStore,
  input: SessionInputRecord,
  turn: SessionTurnRecord,
  executions?: readonly ToolExecutionRecord[],
): Promise<WanexAppConversationPlan | undefined> {
  if (
    input.sessionId !== turn.sessionId ||
    input.id !== turn.primaryInputId ||
    input.origin?.kind !== "plan" ||
    !input.origin.sourceRef
  )
    return undefined;
  const proposal = await storage.getPlanProposal({ proposalId: input.origin.sourceRef });
  if (
    !proposal ||
    input.origin.metadata?.planRevision !== proposal.revision ||
    !matchesPlanExecution(proposal, turn)
  )
    return undefined;
  return executedPlan(storage, proposal, turn, executions);
}
async function executedPlan(
  storage: AppStore,
  proposal: PlanProposalRecord,
  turn: SessionTurnRecord,
  supplied?: readonly ToolExecutionRecord[],
): Promise<WanexAppConversationPlan> {
  const executions =
    supplied ?? (await storage.listToolExecutions({ turnId: turn.id, limit: 1000 }));
  const messages = executions.some((tool) => tool.toolName === PLAN_PROGRESS_TOOL)
    ? await storage.listSessionMessages({
        sessionId: turn.sessionId,
        turnIds: [turn.id],
        limit: 1000,
      })
    : [];
  const complete = executions.length < 1000 && messages.length < 1000;
  const progress = complete
    ? new Map(
        projectPlanStepProgress(proposal, turn, executions, messages).map((step) => [
          step.id,
          step.state,
        ]),
      )
    : undefined;
  return {
    ready: false,
    ...(proposal.source.headMessageId === undefined
      ? {}
      : { sourceMessageId: `message:${proposal.source.headMessageId}` }),
    executionState: turn.state,
    progressComplete: complete,
    content: {
      ...content(proposal),
      steps: content(proposal).steps.map((step) => ({
        ...step,
        ...(progress === undefined ? {} : { state: progress.get(step.id)! }),
      })),
    },
  };
}

/** Only plan messages in the already bounded visible window cause point reads.
 * Reading never captures a proposal, invokes a Provider or changes its revision. */
export async function readTranscriptPlans(
  storage: AppStore,
  rows: readonly WanexAppSessionTranscriptRow[],
  messages: readonly SessionMessageRecord[],
  inputs: readonly SessionInputRecord[],
  turns: readonly SessionTurnRecord[],
): Promise<readonly WanexAppSessionTranscriptRow[]> {
  const plans = new Map<string, WanexAppConversationPlan>();
  for (const message of messages) {
    if (message.role !== "assistant" || message.status !== "completed") continue;
    const text = proposedPlanText(message.content);
    if (text === undefined) continue;
    const turn = turns.find(
      (candidate) =>
        candidate.id === message.turnId &&
        candidate.sessionId === message.sessionId &&
        candidate.state === "succeeded",
    );
    if (!turn) continue;
    let input = inputs.find((candidate) => candidate.id === turn.primaryInputId);
    if (!input)
      input = (
        await storage.readSessionTurnQueue({ sessionId: message.sessionId, lookupTurnId: turn.id })
      ).lookup?.input;
    if (
      input?.origin?.metadata?.conversationMode !== "plan" ||
      input.sessionId !== message.sessionId
    )
      continue;
    const proposal = await storage.getPlanProposal({
      proposalId: conversationPlanId(message.sessionId, turn.id),
    });
    if (
      proposal &&
      (proposal.source.headMessageId !== message.id ||
        proposal.source.sessionId !== message.sessionId ||
        proposal.source.headTurnId !== turn.id)
    )
      continue;
    let plan: WanexAppConversationPlan = {
      ready: false,
      content: content(proposal ?? conversationPlanContent(text)),
    };
    if (proposal?.execution) {
      const execution = await storage.getSessionTurn(proposal.execution.turnId);
      if (execution && matchesPlanExecution(proposal, execution))
        plan = await executedPlan(storage, proposal, execution);
    }
    plans.set(message.id, plan);
  }
  return rows.map((row) => {
    const plan = plans.get(row.recordId);
    return plan === undefined ? row : { ...row, plan };
  });
}
