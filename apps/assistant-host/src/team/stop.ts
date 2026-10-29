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
  for (const delivery of deliveries.filter(
    (item) =>
      request.participantId === undefined || item.targetParticipantId === request.participantId,
  )) {
    // Cancelling dispatch fences materialization. If dispatch committed first,
    // reread its child and cancel that exact Turn, never a later member task.
    if (delivery.state === "queued" && delivery.dispatchJobId !== undefined) {
      await storage.cancelJob({ jobId: delivery.dispatchJobId, reason: "User stopped team work" });
    }
    const current = (await runtime.listDeliveries({ messageId: round.sourceMessageId })).find(
      (item) => item.id === delivery.id,
    );
    if (
      current?.childTurnId !== undefined &&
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
