import { createHash } from "node:crypto";
import type { ToolExecutionRecord } from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";
import type { DelegationStore } from "@wanex/storage/delegation";

/** Resolve trusted child evidence, never proposal IDs from model-written text. */
export async function isolatedChildExecutions(
  storage: CoreStore,
  graphs: DelegationStore,
  parent: ToolExecutionRecord,
): Promise<readonly ToolExecutionRecord[]> {
  const session = await storage.getSession(parent.sessionId);
  if (!session || (session.scope !== undefined && session.scope.kind !== "team") || parent.toolName !== "agent_delegate") return [];
  const graphId = `dgraph_agent_${createHash("sha256").update(JSON.stringify([
    parent.sessionId, parent.turnId, parent.toolCallId, parent.idempotencyKey,
  ])).digest("hex")}`;
  const graph = await graphs.getDelegationGraph({ graphId });
  const metadata = graph?.metadata;
  if (!record(metadata) || metadata.kind !== "agent_tasks" ||
      metadata.parentSessionId !== parent.sessionId || metadata.parentTurnId !== parent.turnId ||
      metadata.toolExecutionId !== parent.id || metadata.sourceMessageId !== parent.sourceMessageId ||
      metadata.toolCallId !== parent.toolCallId) return [];
  const nodes = await graphs.listDelegationGraphNodes({ graphId });
  if (nodes.length > 2) throw new Error("Invalid isolated task graph");
  const result: ToolExecutionRecord[] = [];
  for (const node of nodes) {
    const plan = node.payload;
    if (!record(plan) || plan.access !== "isolated") continue;
    if (plan.id !== node.id || typeof plan.session_id !== "string" ||
        typeof plan.turn_id !== "string" || typeof plan.input_id !== "string" ||
        !record(plan.execution_binding)) throw new Error("Invalid isolated task identity");
    const [child, turn] = await Promise.all([
      storage.getSession(plan.session_id), storage.getSessionTurn(plan.turn_id),
    ]);
    if (child?.scope?.kind !== "agent_task" || child.scope.id !== graphId ||
        !turn || turn.sessionId !== child.id || turn.primaryInputId !== plan.input_id ||
        turn.jobId !== node.schedulerJobId || turn.jobId !== plan.job_id ||
        turn.executionBinding.digest !== plan.execution_binding.digest)
      throw new Error("Isolated task does not match its durable plan");
    for (const execution of await storage.listToolExecutions({ sessionId: child.id, turnId: turn.id, limit: 64 })) {
      if (execution.principalId !== parent.principalId ||
          !record(execution.descriptor) || execution.descriptor.effectScope !== "isolated") continue;
      result.push(execution);
    }
  }
  return result;
}

function record(value: unknown): value is Record<string, import("@wanex/protocol").JsonValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Native TaskRun proposals from persistent children, bound to the parent call. */
export async function isolatedChildWorkspaceRuns(storage: CoreStore, graphs: DelegationStore,
  workspaces: import("@wanex/storage/workspace").WorkspaceStore, parent: ToolExecutionRecord) {
  const session = await storage.getSession(parent.sessionId);
  if (!session || (session.scope !== undefined && session.scope.kind !== "team") || parent.toolName !== "agent_delegate") return [];
  const graphId = `dgraph_agent_${createHash("sha256").update(JSON.stringify([parent.sessionId, parent.turnId, parent.toolCallId, parent.idempotencyKey])).digest("hex")}`;
  const graph = await graphs.getDelegationGraph({ graphId }), metadata = graph?.metadata;
  if (!record(metadata) || metadata.kind !== "agent_tasks" || metadata.parentSessionId !== parent.sessionId || metadata.parentTurnId !== parent.turnId || metadata.toolExecutionId !== parent.id || metadata.sourceMessageId !== parent.sourceMessageId || metadata.toolCallId !== parent.toolCallId) return [];
  const nodes = await graphs.listDelegationGraphNodes({ graphId });
  if (nodes.length > 2) throw new Error("Invalid child workspace graph");
  const runs: import("@wanex/protocol").WorkspaceTaskRunSnapshot[] = [];
  for (const node of nodes) {
    const plan = node.payload;
    if (!record(plan) || plan.access !== "isolated_workspace") continue;
    const workspace = plan.workspace;
    if (!record(workspace) || typeof workspace.task_id !== "string" || !record(workspace.root_identity) || typeof plan.turn_id !== "string" || typeof plan.session_id !== "string" || !record(plan.execution_binding)) throw new Error("Invalid child workspace plan");
    const [child, turn, run] = await Promise.all([storage.getSession(plan.session_id), storage.getSessionTurn(plan.turn_id), workspaces.getWorkspaceTaskRun({ runId: workspace.task_id })]);
    if (!run) continue;
    const root = run.run.rootIdentity, frozen = workspace.root_identity;
    if (child?.scope?.kind !== "agent_task" || child.scope.id !== graphId || !turn || turn.sessionId !== child.id || turn.primaryInputId !== plan.input_id || turn.jobId !== plan.job_id || turn.jobId !== node.schedulerJobId || turn.executionBinding.digest !== plan.execution_binding.digest ||
      plan.id !== node.id || run.run.jobId !== turn.jobId || run.run.agentId !== child.id || run.run.workspaceId !== workspace.workspace_id || run.run.principalId !== parent.principalId || run.run.strategy !== "git_worktree" || run.run.access !== "writable" || run.run.state !== "released" ||
      root.hostId !== frozen.host_id || root.generationKey !== frozen.generation_key || root.rootId !== frozen.root_id || root.device !== frozen.device || root.inode !== frozen.inode) continue;
    runs.push(run);
  }
  return runs;
}
