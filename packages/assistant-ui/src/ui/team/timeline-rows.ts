import type { TeamDeliveryReadModel, TeamMessageReadModel } from "@wanex/assistant/surface";
import type { TeamViewModel } from "../../application/team/model.js";

type MemberWork = NonNullable<TeamViewModel["work"]>[number];

interface TeamTimelineRow {
  readonly key: string;
  readonly message?: TeamMessageReadModel | undefined;
  readonly work?: MemberWork | undefined;
  readonly delivery?: TeamDeliveryReadModel | undefined;
}

/** A delivery keeps its place as its private stream becomes a public group reply. */
export function teamTimelineRows(
  messages: readonly TeamMessageReadModel[],
  deliveries: readonly TeamDeliveryReadModel[],
  work: readonly MemberWork[],
): TeamTimelineRow[] {
  const byId = new Map(messages.map(message => [message.messageId, message]));
  const replies = new Set<string>();
  const slots = new Map<string, TeamTimelineRow[]>();
  function append(source: string, row: TeamTimelineRow) {
    const group = slots.get(source);
    if (group) group.push(row);
    else slots.set(source, [row]);
    if (row.message) replies.add(row.message.messageId);
  }

  const used = new Set<MemberWork>();
  for (const delivery of deliveries) {
    const source = byId.get(delivery.sourceMessageId);
    if (!source) continue;
    const member = work.find(item => item.sourceMessageId === delivery.sourceMessageId &&
      item.participantId === delivery.participantId &&
      (!delivery.replyMessageId || item.replyMessageId === delivery.replyMessageId ||
        byId.get(delivery.replyMessageId)?.authorSnapshot?.turnId === item.turnId) &&
      (!delivery.interruptedExecution || item.turnId === delivery.interruptedExecution.turnId));
    const reply = byId.get(delivery.replyMessageId ?? member?.replyMessageId ?? "");
    const pending = source.discussionStyle === "independent" &&
      (delivery.status === "waiting" || delivery.status === "responding");
    if (!member && !reply && !delivery.interruptedExecution && !pending) continue;
    if (member) used.add(member);
    append(delivery.sourceMessageId, { key: delivery.deliveryId, message: reply, work: member, delivery });
  }
  // Some pages contain member work before delivery details, or start mid-round.
  for (const member of work) {
    if (used.has(member) || !byId.has(member.sourceMessageId)) continue;
    const reply = byId.get(member.replyMessageId ?? "");
    if (reply && replies.has(reply.messageId)) continue;
    append(member.sourceMessageId, { key: member.turnId, work: member, message: reply });
  }
  return messages.flatMap(message => replies.has(message.messageId) ? [] : [
    { key: message.messageId, message },
    ...(slots.get(message.messageId) ?? []),
  ]);
}
