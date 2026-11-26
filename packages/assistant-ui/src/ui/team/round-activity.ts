import type { TeamDeliveryReadModel, TeamMessageReadModel, TeamRoundReadModel } from "@wanex/assistant/surface";
import type { Snapshot } from "../../application/model.js";

type MemberWork = Snapshot["team"]["work"];

export function deliveryNeedsRecovery(delivery: TeamDeliveryReadModel, work: MemberWork): boolean {
  return delivery.status === "responding" && (work?.some((member) =>
    member.participantId === delivery.participantId &&
    member.sourceMessageId === delivery.sourceMessageId &&
    member.conversation.state === "recovery_required"
  ) ?? false);
}

export function roundNeedsRecovery(
  round: TeamRoundReadModel,
  deliveries: readonly TeamDeliveryReadModel[],
  work: MemberWork,
  messages?: readonly TeamMessageReadModel[],
): boolean {
  if (round.status !== "running") return false;
  const pending = deliveries.filter((delivery) =>
    delivery.roundId === round.roundId &&
    (delivery.status === "waiting" || delivery.status === "responding")
  );
  const style = messages?.find(message => message.messageId === round.sourceMessageId)?.discussionStyle;
  const active = style === "sequential" || style === "ordered"
    ? pending.filter(delivery => delivery.status === "responding")
    : pending;
  return active.length > 0 && active.every(delivery => deliveryNeedsRecovery(delivery, work));
}
