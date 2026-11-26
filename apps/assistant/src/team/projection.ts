import { readTeamMentions } from "./mentions.js";
import type {
  MessagePart,
  TeamConversationPage,
  TeamConversationRecord,
  TeamDeliveryRecord,
  TeamDiscussionRoundRecord,
  TeamMessageRecord,
  TeamParticipantRecord,
} from "@wanex/protocol";
import type {
  TeamConversationPageReadModel,
  TeamConversationSummary,
  TeamDeliveryReadModel,
  TeamDeliveryStatus,
  TeamMessageContentPart,
  TeamMessageReadModel,
  TeamMessageStatus,
  TeamParticipantReadModel,
  TeamRoundReadModel,
  TeamRoundStatus,
} from "./model.js";

export interface TeamConversationSummarySource {
  readonly conversation: TeamConversationRecord;
  readonly participants: readonly TeamParticipantRecord[];
  readonly rounds: readonly TeamDiscussionRoundRecord[];
}

export function projectTeamConversationSummary(
  source: TeamConversationSummarySource,
): TeamConversationSummary {
  if (source.conversation.mode !== "peer" && source.conversation.mode !== "orchestrated") {
    throw new Error(`unsupported Assistant Team conversation mode: ${source.conversation.mode}`);
  }
  if (source.conversation.mode === "peer" && source.conversation.leadParticipantId !== undefined) {
    throw new Error("discussion Team conversation cannot have a coordinator");
  }
  if (
    source.conversation.leadParticipantId !== undefined &&
    !source.participants.some(
      (participant) =>
        participant.id === source.conversation.leadParticipantId &&
        participant.kind === "agent" &&
        participant.state === "active",
    )
  ) {
    throw new Error("coordinated Team coordinator must be an active agent");
  }
  return {
    conversationId: source.conversation.id,
    title: source.conversation.title ?? "Untitled group",
    mode: source.conversation.mode === "peer" ? "discussion" : "coordinated",
    state: source.conversation.state,
    ...(source.conversation.leadParticipantId === undefined
      ? {}
      : { coordinatorParticipantId: source.conversation.leadParticipantId }),
    participantCount: source.participants.filter((participant) => participant.state !== "left")
      .length,
    activeAgentCount: source.participants.filter(
      (participant) => participant.kind === "agent" && participant.state === "active",
    ).length,
    activeRound: source.rounds.some((round) => round.state === "open"),
    createdAt: source.conversation.createdAt,
    updatedAt: source.conversation.updatedAt,
  };
}

export function projectTeamConversationPage(
  page: TeamConversationPage,
  nextCursor?: string,
): TeamConversationPageReadModel {
  return {
    kind: "assistant.team-conversation-page",
    assistants: [],
    work: [],
    conversation: projectTeamConversationSummary({
      conversation: page.conversation,
      participants: page.participants,
      rounds: page.rounds,
    }),
    participants: page.participants.map(projectParticipant),
    messages: page.messages.map(projectMessage),
    rounds: page.rounds.map(projectRound),
    deliveries: orderedPageDeliveries(page).map(projectDelivery),
    observedAt: page.observedAt,
    ...(nextCursor === undefined ? {} : { nextCursor }),
  };
}

/** Deliveries created together have hash IDs. Their storage order is not speaking order. */
function orderedPageDeliveries(page: TeamConversationPage): TeamDeliveryRecord[] {
  const bySource = new Map<string, TeamDeliveryRecord[]>();
  for (const delivery of page.deliveries) {
    const group = bySource.get(delivery.messageId);
    if (group) group.push(delivery);
    else bySource.set(delivery.messageId, [delivery]);
  }
  for (const message of page.messages) {
    const group = bySource.get(message.id);
    if (!group || group.length < 2) continue;
    const order = new Map(message.targets.flatMap((target, index) =>
      target.kind === "participant" ? [[target.participantId, index] as const] : [],
    ));
    group.sort((a, b) => (order.get(a.targetParticipantId) ?? order.size) - (order.get(b.targetParticipantId) ?? order.size));
  }
  return [...bySource.values()].flat();
}

export function projectParticipant(participant: TeamParticipantRecord): TeamParticipantReadModel {
  return {
    participantId: participant.id,
    ...(participant.metadata !== null &&
    typeof participant.metadata === "object" &&
    !Array.isArray(participant.metadata) &&
    typeof (participant.metadata as Record<string, unknown>).assistantId === "string" &&
    typeof (participant.metadata as Record<string, unknown>).assistantRevision === "number"
      ? {
          assistant: {
            id: (participant.metadata as Record<string, unknown>).assistantId as string,
            revision: (participant.metadata as Record<string, unknown>).assistantRevision as number,
          },
        }
      : {}),
    kind: participant.kind,
    state: participant.state,
    displayName: participant.displayName ?? defaultParticipantName(participant),
    ...(participant.role === undefined ? {} : { role: participant.role }),
    createdAt: participant.createdAt,
    updatedAt: participant.updatedAt,
  };
}

export function projectMessage(message: TeamMessageRecord): TeamMessageReadModel {
  const mentions = message.content.length === 1 && message.content[0]?.type === "text"
    ? readTeamMentions(message.content[0].text, message.metadata) : [];
  const metadata = message.metadata as Record<string, unknown> | undefined;
  const continuationId = metadata?.continuesDeliveryId;
  const style = metadata?.discussionStyle;
  return {
    ...(message.parentMessageId && typeof continuationId === "string" && continuationId
      ? { continuesDeliveryId: continuationId }
      : {}),
    ...(style === "sequential" || style === "independent" || style === "ordered" ? { discussionStyle: style } : {}),
    messageId: message.id,
    authorParticipantId: message.authorParticipantId,
    ...(message.parentMessageId === undefined ? {} : { parentMessageId: message.parentMessageId }),
    ...(message.discussionRoundId === undefined ? {} : { roundId: message.discussionRoundId }),
    kind: message.kind,
    status: projectMessageStatus(message.state),
    content: message.content.map(part => {
      const projected = projectContentPart(part);
      return projected.type === "text" && mentions.length > 0 ? { ...projected, mentions } : projected;
    }),
    revision: message.revision,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
  };
}

export function projectRound(round: TeamDiscussionRoundRecord): TeamRoundReadModel {
  const result = round.result;
  return {
    roundId: round.id,
    sourceMessageId: round.sourceMessageId,
    status: projectRoundStatus(round),
    expected: result?.expected ?? round.expectedDeliveryCount,
    replied: result?.responded ?? 0,
    passed: result?.passed ?? 0,
    failed: result?.failed ?? 0,
    cancelled: result?.cancelled ?? 0,
    createdAt: round.createdAt,
    updatedAt: round.updatedAt,
    ...(round.closedAt === undefined ? {} : { finishedAt: round.closedAt }),
  };
}

export function projectDelivery(delivery: TeamDeliveryRecord): TeamDeliveryReadModel {
  return {
    deliveryId: delivery.id,
    sourceMessageId: delivery.messageId,
    roundId: delivery.discussionRoundId,
    participantId: delivery.targetParticipantId,
    status: projectDeliveryStatus(delivery.state),
    ...(delivery.state === "cancelled" &&
      (delivery.lastError as { reason?: unknown } | undefined)?.reason === "discussion_source_unavailable"
      ? { sourceUnavailable: true } : {}),
    ...((delivery.state === "failed" || delivery.state === "cancelled") &&
      delivery.replyMessageId === undefined && delivery.childTurnId !== undefined
      ? { interruptedExecution: { sessionId: delivery.targetSessionId, turnId: delivery.childTurnId } }
      : {}),
    ...(delivery.replyMessageId === undefined ? {} : { replyMessageId: delivery.replyMessageId }),
    createdAt: delivery.createdAt,
    updatedAt: delivery.updatedAt,
    ...(delivery.finishedAt === undefined ? {} : { finishedAt: delivery.finishedAt }),
  };
}

function projectContentPart(part: MessagePart): TeamMessageContentPart {
  if (part.type === "text") {
    return { type: "text", partId: part.id, text: part.text };
  }
  if (part.type === "resource") {
    return {
      type: "resource",
      partId: part.id,
      resourceId: part.resourceId,
      sha256: part.sha256,
      sizeBytes: part.sizeBytes,
      kind: part.kind,
      ...(part.mediaType === undefined ? {} : { mediaType: part.mediaType }),
    };
  }
  throw new Error(`unsupported public Team message part: ${part.type}`);
}

function projectMessageStatus(state: TeamMessageRecord["state"]): TeamMessageStatus {
  if (state === "admitted") return "queued";
  if (state === "routed" || state === "visible") return "sent";
  if (state === "blocked") return "failed";
  return "superseded";
}

function projectDeliveryStatus(state: TeamDeliveryRecord["state"]): TeamDeliveryStatus {
  if (state === "queued") return "waiting";
  if (state === "dispatched") return "responding";
  if (state === "responded") return "replied";
  return state;
}

function projectRoundStatus(round: TeamDiscussionRoundRecord): TeamRoundStatus {
  if (round.state === "open") return "running";
  return round.outcome ?? "failed";
}

function defaultParticipantName(participant: TeamParticipantRecord): string {
  if (participant.kind === "user") return "You";
  if (participant.kind === "agent") return "Agent";
  if (participant.kind === "tool") return "Tool";
  return "System";
}
