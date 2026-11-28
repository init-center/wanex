import { createHash } from "node:crypto";
import type { CoreStore } from "@wanex/storage";
import type { DelegationStore } from "@wanex/storage/delegation";
import type {
  ConversationTask,
  ConversationTaskDetailStep,
  ConversationTaskDetailTool,
  ConversationTaskPort,
  ConversationTaskTool,
  ConversationTaskUsage,
} from "@wanex/assistant";
import type { JsonValue, ProviderInvocationRecord, ToolExecutionRecord } from "@wanex/protocol";

const MAX_TASK_TOOLS = 16;
const MAX_PREVIEW_CHARS = 240;
const MAX_PROMPT_CHARS = 8_000;
const MAX_STEP_TEXT_CHARS = 12_000;
const MAX_TOOL_INPUT_CHARS = 600;
const MAX_TOOL_OUTPUT_CHARS = 1_200;

function record(value: unknown): value is Record<string, JsonValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function graphId(execution: {
  sessionId: string;
  turnId: string;
  toolCallId: string;
  idempotencyKey: string;
}) {
  return `dgraph_agent_${createHash("sha256")
    .update(
      JSON.stringify([
        execution.sessionId,
        execution.turnId,
        execution.toolCallId,
        execution.idempotencyKey,
      ]),
    )
    .digest("hex")}`;
}

function taskPublicId(nodeId: string): string {
  return createHash("sha256").update(nodeId).digest("hex");
}

function mapTaskState(
  turnState: string,
  settled: unknown,
): ConversationTask["state"] {
  if (record(settled) && settled.reason === "interrupted") return "interrupted";
  if (turnState === "queued") return "queued";
  if (turnState === "cancel_requested") return "stopping";
  if (turnState === "interrupted" || turnState === "recovery_required") return "interrupted";
  if (
    turnState === "running" ||
    turnState === "waiting" ||
    turnState === "succeeded" ||
    turnState === "cancelled"
  ) {
    return turnState;
  }
  return "failed";
}

function mapToolState(state: string): ConversationTaskTool["state"] {
  if (state === "succeeded") return "succeeded";
  if (state === "failed" || state === "denied" || state === "recovery_required") return "failed";
  if (state === "cancelled") return "cancelled";
  if (state === "running") return "running";
  if (state === "waiting" || state === "approval_required" || state === "approved") return "waiting";
  return "pending";
}

function clip(value: string, max: number): { readonly text: string; readonly truncated: boolean } {
  const trimmed = value.trim();
  if (trimmed.length <= max) return { text: trimmed, truncated: false };
  return { text: `${trimmed.slice(0, max - 1).trimEnd()}…`, truncated: true };
}

function formatJsonPreview(value: unknown, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  if (!raw || raw === "{}" || raw === "[]") return undefined;
  return clip(raw, max).text;
}

function extractToolOutputPreview(execution: ToolExecutionRecord): string | undefined {
  const content = execution.content;
  if (content === undefined || content.length === 0) return undefined;
  const parts: string[] = [];
  for (const part of content) {
    if (part.type === "text" && part.text.trim().length > 0) parts.push(part.text.trim());
    else if (part.type === "json") {
      const formatted = formatJsonPreview(part.value, MAX_TOOL_OUTPUT_CHARS);
      if (formatted) parts.push(formatted);
    }
  }
  if (parts.length === 0) return undefined;
  return clip(parts.join("\n"), MAX_TOOL_OUTPUT_CHARS).text;
}

function extractToolSummary(execution: ToolExecutionRecord): string | undefined {
  const summary = execution.activity?.result?.summary ?? execution.activity?.call?.summary;
  if (typeof summary === "string" && summary.trim().length > 0) {
    return clip(summary, 120).text;
  }
  return undefined;
}

function projectTaskTools(executions: readonly ToolExecutionRecord[]): readonly ConversationTaskTool[] {
  return executions.slice(-MAX_TASK_TOOLS).map((execution) => {
    const summary = extractToolSummary(execution);
    return {
      id: createHash("sha256").update(execution.id).digest("hex").slice(0, 16),
      name: execution.toolName,
      state: mapToolState(execution.state),
      ...(summary === undefined ? {} : { summary }),
    };
  });
}

function extractQueryOutcome(settled: unknown): ConversationTask["queryOutcome"] {
  const outcome = record(settled) ? settled.queryOutcome : undefined;
  return outcome === "found" ||
    outcome === "not_found" ||
    outcome === "timeout" ||
    outcome === "partial" ||
    outcome === "unavailable"
    ? outcome
    : undefined;
}

function extractAccess(plan: Record<string, JsonValue>): "read_only" | "isolated" | "isolated_workspace" | undefined {
  return plan.access === "read_only" ||
    plan.access === "isolated" ||
    plan.access === "isolated_workspace"
    ? plan.access
    : undefined;
}

function aggregateTaskStats(invocations: readonly ProviderInvocationRecord[]): {
  readonly stepCount?: number;
  readonly usage?: ConversationTaskUsage;
} {
  let inputTokens = 0;
  let outputTokens = 0;
  let hasUsage = false;
  for (const inv of invocations) {
    const u = inv.responseCheckpoint?.usage;
    if (!u) continue;
    if (typeof u.inputTokens === "number" && Number.isFinite(u.inputTokens) && u.inputTokens > 0) {
      inputTokens += Math.round(u.inputTokens);
      hasUsage = true;
    }
    if (typeof u.outputTokens === "number" && Number.isFinite(u.outputTokens) && u.outputTokens > 0) {
      outputTokens += Math.round(u.outputTokens);
      hasUsage = true;
    }
  }
  return {
    ...(invocations.length > 0 ? { stepCount: invocations.length } : {}),
    ...(hasUsage
      ? {
          usage: {
            inputTokens,
            outputTokens,
            totalTokens: inputTokens + outputTokens,
          },
        }
      : {}),
  };
}

interface OwnedChildNode {
  readonly nodeId: string;
  readonly plan: {
    readonly id: string;
    readonly name: string;
    readonly session_id: string;
    readonly input_id: string;
    readonly turn_id: string;
    readonly job_id: string;
    readonly access?: "read_only" | "isolated" | "isolated_workspace";
  };
  readonly settled: unknown;
  readonly turn: NonNullable<Awaited<ReturnType<CoreStore["getSessionTurn"]>>>;
}

async function findOwnedChildNode(
  storage: CoreStore,
  graphs: DelegationStore,
  parentSessionId: string,
  taskId: string,
): Promise<OwnedChildNode | undefined> {
  const executions = (await storage.listToolExecutions({ sessionId: parentSessionId, limit: 200 })).filter(
    (execution) => execution.toolName === "agent_delegate",
  );
  for (let index = executions.length - 1; index >= 0; index -= 1) {
    const execution = executions[index]!;
    const id = graphId(execution);
    const graph = await graphs.getDelegationGraph({ graphId: id });
    const metadata = graph?.metadata;
    if (
      !record(metadata) ||
      metadata.kind !== "agent_tasks" ||
      metadata.parentSessionId !== parentSessionId ||
      metadata.toolExecutionId !== execution.id
    ) {
      continue;
    }
    const nodes = await graphs.listDelegationGraphNodes({ graphId: id });
    for (const node of nodes) {
      if (taskPublicId(node.id) !== taskId) continue;
      const plan = node.payload;
      if (
        !record(plan) ||
        plan.id !== node.id ||
        typeof plan.name !== "string" ||
        typeof plan.turn_id !== "string" ||
        typeof plan.session_id !== "string" ||
        typeof plan.input_id !== "string" ||
        typeof plan.job_id !== "string"
      ) {
        return undefined;
      }
      const turn = await storage.getSessionTurn(plan.turn_id);
      if (
        !turn ||
        turn.sessionId !== plan.session_id ||
        turn.primaryInputId !== plan.input_id ||
        turn.jobId !== plan.job_id ||
        turn.jobId !== node.schedulerJobId
      ) {
        return undefined;
      }
      const access = extractAccess(plan);
      return {
        nodeId: node.id,
        plan: {
          id: plan.id,
          name: plan.name,
          session_id: plan.session_id,
          input_id: plan.input_id,
          turn_id: plan.turn_id,
          job_id: plan.job_id,
          ...(access === undefined ? {} : { access }),
        },
        settled: record(node.metadata) ? node.metadata.result : undefined,
        turn,
      };
    }
  }
  return undefined;
}

export function createConversationTasks(
  storage: CoreStore,
  graphs: DelegationStore,
): ConversationTaskPort {
  async function projectTurnTasks(
    sessionId: string,
    turnId: string,
    executions: readonly ToolExecutionRecord[],
  ): Promise<readonly ConversationTask[]> {
    const rows: ConversationTask[] = [];
    for (const execution of executions) {
      const id = graphId(execution);
      const graph = await graphs.getDelegationGraph({ graphId: id });
      const metadata = graph?.metadata;
      if (
        !record(metadata) ||
        metadata.kind !== "agent_tasks" ||
        metadata.parentSessionId !== sessionId ||
        metadata.parentTurnId !== turnId ||
        metadata.toolExecutionId !== execution.id
      )
        continue;
      const nodes = [...(await graphs.listDelegationGraphNodes({ graphId: id }))].sort((a, b) => {
        const ordinal = (value: typeof a) =>
          record(value.metadata) && typeof value.metadata.ordinal === "number"
            ? value.metadata.ordinal
            : 0;
        return ordinal(a) - ordinal(b);
      });
      for (const node of nodes) {
        const plan = node.payload;
        if (
          !record(plan) ||
          plan.id !== node.id ||
          typeof plan.name !== "string" ||
          typeof plan.turn_id !== "string" ||
          typeof plan.session_id !== "string"
        )
          throw new Error("Invalid child task presentation plan");
        const turn = await storage.getSessionTurn(plan.turn_id);
        if (!turn || turn.sessionId !== plan.session_id || turn.jobId !== node.schedulerJobId)
          throw new Error("Invalid child task presentation identity");
        const settled = record(node.metadata) ? node.metadata.result : undefined;
        const state = mapTaskState(turn.state, settled);
        const text = record(settled) && typeof settled.text === "string" ? settled.text : "";
        const queryOutcome = extractQueryOutcome(settled);
        const access = extractAccess(plan);
        const canCancel = state === "queued" || state === "running" || state === "waiting";
        const [childExecutions, invocations] = await Promise.all([
          storage.listToolExecutions({
            sessionId: plan.session_id,
            turnId: plan.turn_id,
            limit: 32,
          }),
          storage.listProviderInvocations({ turnId: plan.turn_id }),
        ]);
        const tools = projectTaskTools(childExecutions);
        const stats = aggregateTaskStats(invocations);
        let preview: string | undefined;
        if (!text && (state === "running" || state === "waiting" || state === "stopping")) {
          const recentMessages = await storage.listSessionMessages({
            sessionId: plan.session_id,
            limit: 12,
          });
          for (let i = recentMessages.length - 1; i >= 0; i -= 1) {
            const message = recentMessages[i]!;
            if (message.role !== "assistant") continue;
            const rawText = message.content
              .filter((part) => part.type === "text")
              .map((part) => part.text)
              .join("\n")
              .trim();
            if (rawText.length > 0) {
              preview = clip(rawText, MAX_PREVIEW_CHARS).text;
              break;
            }
          }
        }
        rows.push({
          id: taskPublicId(node.id),
          name: plan.name,
          state,
          ...(access === undefined ? {} : { access }),
          ...(queryOutcome === undefined ? {} : { queryOutcome }),
          text,
          truncated: record(settled) && settled.truncated === true,
          ...(preview === undefined ? {} : { preview }),
          createdAt: turn.createdAt,
          ...(turn.finishedAt === undefined ? {} : { finishedAt: turn.finishedAt }),
          ...(stats.stepCount === undefined ? {} : { stepCount: stats.stepCount }),
          ...(stats.usage === undefined ? {} : { usage: stats.usage }),
          ...(canCancel ? { canCancel: true } : {}),
          ...(tools.length > 0 ? { tools } : {}),
        });
      }
    }
    if (rows.length > 6) throw new Error("Child task presentation exceeds its Turn limit");
    return rows;
  }

  return {
    async read(reference) {
      const executions = (await storage.listToolExecutions({ ...reference, limit: 1000 })).filter(
        (execution) => execution.toolName === "agent_delegate",
      );
      return await projectTurnTasks(reference.sessionId, reference.turnId, executions);
    },
    async readMany(request) {
      const results = new Map<string, readonly ConversationTask[]>();
      if (request.turnIds.length === 0) return results;
      const turnIdSet = new Set(request.turnIds);
      const executions = (
        await storage.listToolExecutions({ sessionId: request.sessionId, limit: 1000 })
      ).filter(
        (execution) => execution.toolName === "agent_delegate" && turnIdSet.has(execution.turnId),
      );
      if (executions.length === 0) return results;
      const byTurn = new Map<string, ToolExecutionRecord[]>();
      for (const execution of executions) {
        const list = byTurn.get(execution.turnId);
        if (list) list.push(execution);
        else byTurn.set(execution.turnId, [execution]);
      }
      await Promise.all(
        [...byTurn.entries()].map(async ([turnId, turnExecutions]) => {
          const rows = await projectTurnTasks(request.sessionId, turnId, turnExecutions);
          if (rows.length > 0) results.set(turnId, rows);
        }),
      );
      return results;
    },
    async parent(reference) {
      const session = await storage.getSession(reference.sessionId);
      if (session?.scope?.kind !== "agent_task") return undefined;
      const graphId = session.scope.id;
      const graph = await graphs.getDelegationGraph({ graphId });
      const m = graph?.metadata;
      if (
        !record(m) ||
        m.kind !== "agent_tasks" ||
        typeof m.parentSessionId !== "string" ||
        typeof m.parentTurnId !== "string" ||
        typeof m.parentInputId !== "string" ||
        typeof m.parentJobId !== "string"
      )
        return undefined;
      const node = (await graphs.listDelegationGraphNodes({ graphId })).find(
        (node) =>
          record(node.payload) &&
          node.payload.session_id === reference.sessionId &&
          node.payload.input_id === reference.inputId &&
          node.payload.turn_id === reference.turnId &&
          node.payload.job_id === reference.jobId,
      );
      if (!node) return undefined;
      const parent = await storage.getSessionTurn(m.parentTurnId);
      if (
        !parent ||
        parent.sessionId !== m.parentSessionId ||
        parent.primaryInputId !== m.parentInputId ||
        parent.jobId !== m.parentJobId
      )
        return undefined;
      return {
        sessionId: m.parentSessionId,
        turnId: m.parentTurnId,
        inputId: m.parentInputId,
        jobId: m.parentJobId,
      };
    },
    async readDetail(request) {
      const owned = await findOwnedChildNode(storage, graphs, request.sessionId, request.taskId);
      if (owned === undefined) {
        return { kind: "assistant.child-task.missing", taskId: request.taskId };
      }
      const { plan, settled, turn } = owned;
      const state = mapTaskState(turn.state, settled);
      const queryOutcome = extractQueryOutcome(settled);
      const canCancel = state === "queued" || state === "running" || state === "waiting";
      const [messages, executions, invocations] = await Promise.all([
        storage.listSessionMessages({ sessionId: plan.session_id, limit: 120 }),
        storage.listToolExecutions({ sessionId: plan.session_id, turnId: plan.turn_id, limit: 64 }),
        storage.listProviderInvocations({ turnId: plan.turn_id }),
      ]);
      const stats = aggregateTaskStats(invocations);
      const executionsByCallId = new Map<string, ToolExecutionRecord>();
      for (const execution of executions) {
        executionsByCallId.set(execution.toolCallId, execution);
      }

      let prompt = "";
      let truncated = false;
      const steps: ConversationTaskDetailStep[] = [];
      for (const message of messages) {
        if (message.role === "user" && !prompt) {
          const rawPrompt = message.content
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join("\n\n");
          const clipped = clip(rawPrompt, MAX_PROMPT_CHARS);
          prompt = clipped.text;
          if (clipped.truncated) truncated = true;
          continue;
        }
        if (message.role !== "assistant") continue;
        const reasoningParts: string[] = [];
        const textParts: string[] = [];
        const stepTools: ConversationTaskDetailTool[] = [];
        for (const part of message.content) {
          if (part.type === "reasoning" && typeof part.text === "string" && part.text.trim().length > 0) {
            reasoningParts.push(part.text.trim());
          } else if (part.type === "text" && part.text.trim().length > 0) {
            textParts.push(part.text.trim());
          } else if (part.type === "tool_call") {
            const execution = executionsByCallId.get(part.toolCallId);
            const summary = execution ? extractToolSummary(execution) : undefined;
            const inputPreview = formatJsonPreview(part.input, MAX_TOOL_INPUT_CHARS);
            const outputPreview = execution ? extractToolOutputPreview(execution) : undefined;
            stepTools.push({
              id: createHash("sha256").update(part.toolCallId).digest("hex").slice(0, 16),
              name: part.toolName,
              state: execution ? mapToolState(execution.state) : "pending",
              ...(summary === undefined ? {} : { summary }),
              ...(inputPreview === undefined ? {} : { inputPreview }),
              ...(outputPreview === undefined ? {} : { outputPreview }),
            });
          }
        }
        if (reasoningParts.length === 0 && textParts.length === 0 && stepTools.length === 0) {
          continue;
        }
        const reasoningClip = reasoningParts.length > 0 ? clip(reasoningParts.join("\n\n"), MAX_STEP_TEXT_CHARS) : undefined;
        const textClip = textParts.length > 0 ? clip(textParts.join("\n\n"), MAX_STEP_TEXT_CHARS) : undefined;
        if (reasoningClip?.truncated || textClip?.truncated) truncated = true;
        steps.push({
          id: createHash("sha256").update(message.id).digest("hex").slice(0, 16),
          role: "assistant",
          createdAt: message.createdAt,
          ...(reasoningClip ? { reasoning: reasoningClip.text } : {}),
          ...(textClip ? { text: textClip.text } : {}),
          ...(stepTools.length > 0 ? { tools: stepTools } : {}),
        });
      }
      if (record(settled) && settled.truncated === true) truncated = true;
      return {
        kind: "assistant.child-task.detail",
        id: request.taskId,
        name: plan.name,
        state,
        ...(queryOutcome === undefined ? {} : { queryOutcome }),
        ...(plan.access === undefined ? {} : { access: plan.access }),
        createdAt: turn.createdAt,
        ...(turn.finishedAt === undefined ? {} : { finishedAt: turn.finishedAt }),
        ...(stats.stepCount === undefined ? {} : { stepCount: stats.stepCount }),
        ...(stats.usage === undefined ? {} : { usage: stats.usage }),
        canCancel,
        prompt,
        steps,
        truncated,
      };
    },
    async resolveCancelTarget(request) {
      const owned = await findOwnedChildNode(storage, graphs, request.sessionId, request.taskId);
      if (owned === undefined) return undefined;
      return {
        sessionId: owned.plan.session_id,
        turnId: owned.plan.turn_id,
        inputId: owned.plan.input_id,
        jobId: owned.plan.job_id,
      };
    },
  };
}
