import type {
  JsonValue,
  PlanProposalRecord,
  SessionMessageRecord,
  SessionTurnRecord,
  ToolExecutionRecord,
} from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";
import type { PlanStore } from "@wanex/storage/plan";
import {
  createToolRuntimeBinding,
  jsonToolResultContent,
  toolResultContentDigest,
  type ToolDefinition,
  type ToolRuntimeBinding,
} from "@wanex/runtime/tools";

export type PlanStepState = "pending" | "running" | "completed";
export interface PlanStepUpdate {
  readonly id: string;
  readonly state: PlanStepState;
}
export const PLAN_PROGRESS_TOOL = "report_plan_progress";
const IMPLEMENTATION = "wanex.app.plan-progress";

function progressBinding(proposal: PlanProposalRecord): ToolRuntimeBinding {
  return createToolRuntimeBinding({
    implementationId: IMPLEMENTATION,
    implementationRevision: "1",
    configuration: {
      proposalId: proposal.id,
      revision: proposal.revision,
      steps: proposal.steps.map((step) => step.id),
    },
  });
}
function updates(input: unknown, proposal: PlanProposalRecord): readonly PlanStepUpdate[] {
  if (
    !record(input) ||
    Object.keys(input).some((key) => key !== "steps") ||
    !Array.isArray(input.steps) ||
    !input.steps.length ||
    input.steps.length > proposal.steps.length
  )
    throw new Error("Report known plan steps only");
  const ids = new Set<string>();
  return input.steps.map((step) => {
    if (
      !record(step) ||
      Object.keys(step).some((key) => !["id", "state"].includes(key)) ||
      typeof step.id !== "string" ||
      ids.has(step.id) ||
      !proposal.steps.some((known) => known.id === step.id) ||
      typeof step.state !== "string" ||
      !["pending", "running", "completed"].includes(step.state)
    )
      throw new Error("Invalid plan step progress");
    ids.add(step.id);
    return { id: step.id, state: step.state as PlanStepState };
  });
}
function output(proposal: PlanProposalRecord, steps: readonly PlanStepUpdate[]): JsonValue {
  return {
    kind: "wanex.plan-progress",
    proposalId: proposal.id,
    revision: proposal.revision,
    steps: steps.map((step) => ({ ...step })),
  };
}

/** No secondary state store: the confirmed Tool result is the progress record. */
export function createPlanProgressTool(options: {
  readonly storage: Pick<CoreStore, "getSessionTurn"> & Pick<PlanStore, "getPlanProposal">;
  readonly proposal: PlanProposalRecord;
  readonly sessionId: string;
  readonly inputId: string;
  readonly turnId: string;
}): ToolDefinition {
  const proposal = options.proposal;
  return {
    name: PLAN_PROGRESS_TOOL,
    description:
      "Report progress for the approved plan's fixed step IDs. Mark a step running when you start it and completed only after doing its work; report pending to explicitly correct a previous report. This records your progress, not independent verification. Do not change the plan or claim unfinished steps are completed. Available IDs: " +
      proposal.steps.map((step) => step.id).join(", "),
    risk: "read_only",
    idempotent: true,
    concurrency: "exclusive",
    resultMode: "immediate",
    runtimeBinding: progressBinding(proposal),
    annotations: {
      title: "Plan progress",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["steps"],
      properties: {
        steps: {
          type: "array",
          minItems: 1,
          maxItems: proposal.steps.length,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "state"],
            properties: {
              id: { type: "string", enum: proposal.steps.map((step) => step.id) },
              state: { type: "string", enum: ["pending", "running", "completed"] },
            },
          },
        },
      },
    },
    presentCall() {
      return { action: "inspect", summary: "Update plan progress" };
    },
    async invoke(invocation) {
      if (
        invocation.sessionId !== options.sessionId ||
        invocation.inputId !== options.inputId ||
        invocation.turnId !== options.turnId
      )
        throw new Error("Plan progress execution changed");
      const [current, turn] = await Promise.all([
        options.storage.getPlanProposal({ proposalId: proposal.id }),
        options.storage.getSessionTurn(options.turnId),
      ]);
      if (
        !current ||
        !turn ||
        turn.state !== "running" ||
        turn.currentAttemptId !== invocation.attemptId ||
        !matchesPlanExecution(current, turn) ||
        current.revision !== proposal.revision ||
        current.execution?.inputId !== options.inputId ||
        !same(progressBinding(current), progressBinding(proposal))
      )
        throw new Error("Approved plan execution changed");
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: jsonToolResultContent(output(proposal, updates(invocation.input, proposal))),
      };
    },
  };
}

export function matchesPlanExecution(
  proposal: PlanProposalRecord,
  turn: SessionTurnRecord,
): boolean {
  return (
    proposal.state === "approved" &&
    proposal.source.sessionId === turn.sessionId &&
    proposal.execution?.turnId === turn.id &&
    proposal.execution.inputId === turn.primaryInputId &&
    proposal.execution.jobId === turn.jobId &&
    proposal.execution.executionBindingDigest === turn.executionBinding.digest
  );
}

/** Only confirmed, execution-bound results with exact immutable source calls count.
 * Sequence and call position, rather than wall-clock timestamps, order reports. */
export function projectPlanStepProgress(
  proposal: PlanProposalRecord,
  turn: SessionTurnRecord,
  executions: readonly ToolExecutionRecord[],
  messages: readonly SessionMessageRecord[],
): readonly PlanStepUpdate[] {
  const states = new Map<string, PlanStepState>(proposal.steps.map((step) => [step.id, "pending"]));
  if (!matchesPlanExecution(proposal, turn))
    return [...states].map(([id, state]) => ({ id, state }));
  const ordered = messages
    .filter(
      (message) =>
        message.sessionId === turn.sessionId &&
        message.turnId === turn.id &&
        message.role === "assistant",
    )
    .sort((a, b) => a.sequence - b.sequence);
  const binding = progressBinding(proposal);
  const admitted = turn.executionBinding.toolSnapshot as unknown as {
    tools?: { descriptor?: { name?: string }; runtimeBinding?: unknown }[];
  };
  if (
    !admitted?.tools?.some(
      (tool) => tool.descriptor?.name === PLAN_PROGRESS_TOOL && same(tool.runtimeBinding, binding),
    )
  )
    return [...states].map(([id, state]) => ({ id, state }));
  for (const message of ordered)
    for (const part of message.content) {
      if (part.type !== "tool_call" || part.toolName !== PLAN_PROGRESS_TOOL) continue;
      const matches = executions.filter(
        (execution) =>
          execution.sessionId === turn.sessionId &&
          execution.turnId === turn.id &&
          execution.inputId === turn.primaryInputId &&
          execution.sourceMessageId === message.id &&
          execution.toolCallId === part.toolCallId,
      );
      if (matches.length !== 1) continue;
      const execution = matches[0]!;
      const evidence = record(execution.descriptor) ? execution.descriptor : {};
      const descriptor = evidence;
      if (
        execution.toolName !== PLAN_PROGRESS_TOOL ||
        descriptor.name !== PLAN_PROGRESS_TOOL ||
        !same(evidence.runtimeBinding, binding) ||
        execution.state !== "succeeded" ||
        execution.isError !== false ||
        !execution.content ||
        !same(execution.input, part.input)
      )
        continue;
      try {
        const next = updates(execution.input, proposal);
        if (
          toolResultContentDigest(execution.content) !== execution.contentDigest ||
          !same(execution.content, jsonToolResultContent(output(proposal, next)))
        )
          continue;
        for (const step of next) states.set(step.id, step.state);
      } catch {
        /* Invalid or incomplete evidence cannot advance a card. */
      }
    }
  return [...states].map(([id, state]) => ({ id, state }));
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function same(left: unknown, right: unknown): boolean {
  return canonical(left) === canonical(right);
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (record(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "undefined";
}
