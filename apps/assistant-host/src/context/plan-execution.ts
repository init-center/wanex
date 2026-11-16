import type { ResolveSessionTurnAgentContextRequest } from "@wanex/runtime/execution";
import type { PlanStore } from "@wanex/storage/plan";

/** A Plan origin is provenance, not authority. Check its durable approval and execution owner. */
export async function approvedPlanExecution(storage: PlanStore, request: ResolveSessionTurnAgentContextRequest): Promise<boolean> {
  return (await readApprovedPlanExecution(storage, request)) !== undefined;
}

export async function readApprovedPlanExecution(storage: PlanStore, request: ResolveSessionTurnAgentContextRequest): Promise<import("@wanex/protocol").PlanProposalRecord | undefined> {
  if (request.origin?.kind !== "plan") return undefined;
  const id = request.origin.sourceRef;
  const revision = request.origin.metadata?.planRevision;
  const proposal = typeof id === "string" ? await storage.getPlanProposal({ proposalId: id }) : null;
  if (!proposal || proposal.state !== "approved" || proposal.source.sessionId !== request.sessionId ||
      proposal.revision !== revision || request.origin.metadata?.conversationMode !== "default")
    throw new Error("Plan execution approval is unavailable or changed");
  const execution = proposal.execution;
  if (request.phase !== "admission" || execution !== undefined) {
    if (!execution || execution.turnId !== request.turnId || execution.inputId !== request.inputId ||
        (request.phase !== "admission" && execution.executionBindingDigest !== request.executionBinding.digest))
      throw new Error("Plan execution does not match its approved submission");
  }
  return proposal;
}
