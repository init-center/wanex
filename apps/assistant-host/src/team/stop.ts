import type { CoreStore } from "@wanex/storage";
import type { TeamConversationRuntime } from "@wanex/team/conversation";
import type { StopTeamRoundRequest } from "@wanex/assistant/team";

export async function stopTeamRound(
  storage: CoreStore,
  runtime: TeamConversationRuntime,
  request: StopTeamRoundRequest,
): Promise<void> {
  const round = await runtime.getDiscussionRound(request.roundId);
  if (round?.conversationId !== request.conversationId)
    throw new Error("round does not belong to team");
  const deliveries = await runtime.listDeliveries({ messageId: round.sourceMessageId });
  if (
    request.participantId !== undefined &&
    !deliveries.some((item) => item.targetParticipantId === request.participantId)
  )
    throw new Error("member is outside this round");
  const selected = deliveries.filter(item =>
    request.participantId === undefined || item.targetParticipantId === request.participantId,
  );
  // A cancelled predecessor can release an ordinary sequential successor. Fence
  // the queued jobs from last to first before stopping the in-flight member.
  const source = await runtime.getMessage(round.sourceMessageId);
  const positions = new Map(source?.targets.flatMap((target, index) =>
    target.kind === "participant" ? [[target.participantId, index] as const] : [],
  ));
  const queued = selected.filter(delivery => delivery.state === "queued")
    .sort((left, right) => (positions.get(right.targetParticipantId) ?? 0) -
      (positions.get(left.targetParticipantId) ?? 0));
  for (const delivery of queued) {
    await storage.cancelJob({ jobId: delivery.dispatchJobId, reason: "User stopped team work" });
  }
  const selectedIds = new Set(selected.map(delivery => delivery.id));
  const currentDeliveries = await runtime.listDeliveries({ messageId: round.sourceMessageId });
  for (const current of currentDeliveries.filter(delivery => selectedIds.has(delivery.id))) {
    if (
      current.childTurnId !== undefined &&
      current.childInputId !== undefined &&
      current.childTurnJobId !== undefined
    ) {
      await storage.requestSessionTurnCancel({
        sessionId: current.targetSessionId,
        turnId: current.childTurnId,
        inputId: current.childInputId,
        jobId: current.childTurnJobId,
        reason: "User stopped team work",
      });
    }
  }
}
