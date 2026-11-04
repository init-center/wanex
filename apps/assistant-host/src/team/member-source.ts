import type { CoreStore } from "@wanex/storage";
import type { TeamStore } from "@wanex/storage/team";
import type { ResolveSessionTurnAgentContextRequest } from "@wanex/runtime/execution";
import type { TeamParticipantRecord } from "@wanex/protocol";

/** Validate persisted materialization, never a model-supplied Team ID. */
export async function assertMemberExecutionSource(
  storage: CoreStore,
  teams: TeamStore,
  member: TeamParticipantRecord,
  request: ResolveSessionTurnAgentContextRequest,
): Promise<void> {
  if (request.phase !== "execution") return;
  const [turn, queue] = await Promise.all([
    storage.getSessionTurn(request.turnId),
    storage.readSessionTurnQueue({ sessionId: request.sessionId, lookupTurnId: request.turnId }),
  ]);
  const input = queue.lookup?.input;
  const metadata = input?.origin?.metadata;
  const deliveryId = metadata?.teamDeliveryId ?? metadata?.sourceTeamDeliveryId;
  if (
    !turn ||
    turn.sessionId !== request.sessionId ||
    turn.primaryInputId !== request.inputId ||
    !input ||
    input.id !== request.inputId ||
    input.principalId !== member.principalId ||
    !same(input.origin, request.origin) ||
    typeof deliveryId !== "string"
  )
    throw unavailable();
  const source = await teams.getTeamDeliveryMaterializationContext(deliveryId);
  if (!source || source.conversation.id !== member.conversationId) throw unavailable();
  const active = !["succeeded", "failed", "cancelled", "interrupted", "recovery_required"].includes(
    turn.state,
  );
  const round = await teams.getTeamDiscussionRound(source.delivery.discussionRoundId);
  if (
    active &&
    (source.conversation.state !== "open" ||
      round?.state !== "open" ||
      source.delivery.state !== "dispatched")
  )
    throw unavailable();
  if (metadata?.teamDeliveryId !== undefined) {
    const plan = source.childPlan;
    if (
      plan.sessionId !== request.sessionId ||
      plan.turnId !== turn.id ||
      plan.inputId !== input.id ||
      plan.jobId !== turn.jobId ||
      source.participant.id !== member.id ||
      !same(input.origin, plan.origin)
    )
      throw unavailable();
  } else {
    if (
      typeof metadata?.teamDelegationOperationId !== "string" ||
      typeof metadata.teamDelegationTaskId !== "string"
    )
      throw unavailable();
    const operation = await teams.getTeamDelegationOperation({
      operationId: metadata.teamDelegationOperationId,
    });
    const task = (
      await teams.listTeamDelegationTasks({ operationId: metadata.teamDelegationOperationId })
    ).find((task) => task.id === metadata.teamDelegationTaskId);
    if (
      !operation ||
      !task ||
      (active && (operation.state !== "running" || source.participant.state !== "active")) ||
      source.conversation.mode !== "orchestrated" ||
      source.conversation.leadParticipantId !== operation.leadParticipantId ||
      source.participant.id !== operation.leadParticipantId ||
      source.participant.agentSessionId !== operation.parentSessionId ||
      source.delivery.childInputId !== operation.parentInputId ||
      source.delivery.childTurnId !== operation.parentTurnId ||
      source.delivery.childTurnJobId !== operation.parentSessionJobId ||
      operation.conversationId !== member.conversationId ||
      operation.sourceDeliveryId !== deliveryId ||
      operation.sourceDiscussionRoundId !== round?.id ||
      operation.sourceRoutingDecisionId !== source.delivery.routingDecisionId ||
      task.targetParticipantId !== member.id ||
      task.targetSessionId !== request.sessionId ||
      task.childTurnId !== turn.id ||
      task.childInputId !== input.id ||
      task.childJobId !== turn.jobId ||
      task.materializedAt === undefined ||
      task.executionBindingDigest !== turn.executionBinding.digest ||
      !same(input.origin, {
        kind: "agent",
        sourceRef: deliveryId,
        parentRef: operation.id,
        metadata: {
          teamConversationId: member.conversationId,
          teamDelegationOperationId: operation.id,
          teamDelegationTaskId: task.id,
          sourceTeamDeliveryId: deliveryId,
          targetParticipantId: member.id,
          leadParticipantId: operation.leadParticipantId,
        },
      })
    )
      throw unavailable();
  }
}
function unavailable() {
  return new Error("Member execution does not match its materialized source");
}
function same(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}
function canonical(value: unknown): string | undefined {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
