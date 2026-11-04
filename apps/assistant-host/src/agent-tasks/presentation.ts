import { createHash } from "node:crypto";
import type { CoreStore } from "@wanex/storage";
import type { DelegationStore } from "@wanex/storage/delegation";
import type { ConversationTask, ConversationTaskPort } from "@wanex/assistant";
import type { JsonValue } from "@wanex/protocol";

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
export function createConversationTasks(
  storage: CoreStore,
  graphs: DelegationStore,
): ConversationTaskPort {
  return {
    async read(reference) {
      const executions = (await storage.listToolExecutions({ ...reference, limit: 1000 })).filter(
        (execution) => execution.toolName === "agent_delegate",
      );
      const rows: ConversationTask[] = [];
      for (const execution of executions) {
        const id = graphId(execution);
        const graph = await graphs.getDelegationGraph({ graphId: id });
        const metadata = graph?.metadata;
        if (
          !record(metadata) ||
          metadata.kind !== "agent_tasks" ||
          metadata.parentSessionId !== reference.sessionId ||
          metadata.parentTurnId !== reference.turnId ||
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
          const state: ConversationTask["state"] =
            record(settled) && settled.reason === "interrupted"
              ? "interrupted"
              : turn.state === "queued"
                ? "queued"
                : turn.state === "cancel_requested"
                  ? "stopping"
                  : turn.state === "interrupted" || turn.state === "recovery_required"
                    ? "interrupted"
                    : turn.state === "running" ||
                        turn.state === "waiting" ||
                        turn.state === "succeeded" ||
                        turn.state === "cancelled"
                      ? turn.state
                      : "failed";
          const text = record(settled) && typeof settled.text === "string" ? settled.text : "";
          rows.push({
            id: createHash("sha256").update(node.id).digest("hex"),
            name: plan.name,
            state,
            text,
            truncated: record(settled) && settled.truncated === true,
          });
        }
      }
      if (rows.length > 6) throw new Error("Child task presentation exceeds its Turn limit");
      return rows;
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
  };
}
