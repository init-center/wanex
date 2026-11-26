import { isAssistantSummary, isAssistantAvatarId, parseAssistantId } from "../../assistants.js";
import { normalizeTeamMentions } from "../../team/mentions.js";
import type {
  ReadTeamConversationResult,
  TeamConversationListReadModel,
  TeamConversationPageReadModel,
  TeamConversationSummary,
  TeamInvalidatedEvent,
  TeamParticipantReadModel,
  TeamRoundReceipt,
} from "../../team/model.js";
import { isNonNegativeSafeInteger, isRecord } from "./common.js";

export function isTeamConversationListReadModel(
  value: unknown,
): value is TeamConversationListReadModel {
  return (
    exactRecord(value, ["kind", "availability", "conversations"]) &&
    value.kind === "assistant.team-conversation-list" &&
    isTeamAvailability(value.availability) &&
    Array.isArray(value.conversations) &&
    value.conversations.every(isTeamConversationSummary)
  );
}

export function isReadTeamConversationResult(value: unknown): value is ReadTeamConversationResult {
  if (!isRecord(value)) return false;
  if (value.kind === "assistant.team-conversation.found") {
    return exactRecord(value, ["kind", "page"]) && isTeamConversationPage(value.page);
  }
  if (value.kind === "assistant.team-conversation.missing") {
    return exactRecord(value, ["kind", "conversationId"]) && nonEmptyString(value.conversationId);
  }
  if (value.kind === "assistant.team-conversation.no-selection") {
    return exactRecord(value, ["kind"]);
  }
  if (value.kind === "assistant.team-conversation.unavailable") {
    return exactRecord(value, ["kind", "availability"]) && isTeamAvailability(value.availability);
  }
  return false;
}

export function isTeamConversationSummary(value: unknown): value is TeamConversationSummary {
  return (
    exactRecord(value, [
      "conversationId",
      "title",
      "mode",
      "state",
      "coordinatorParticipantId",
      "participantCount",
      "activeAgentCount",
      "activeRound",
      "createdAt",
      "updatedAt",
      "memberPreviews",
    ]) &&
    nonEmptyString(value.conversationId) &&
    typeof value.title === "string" &&
    (value.mode === "discussion" || value.mode === "coordinated") &&
    optionalString(value.coordinatorParticipantId) &&
    (value.mode === "coordinated" || value.coordinatorParticipantId === undefined) &&
    ["open", "paused", "closed", "cancelled"].includes(String(value.state)) &&
    isNonNegativeSafeInteger(value.participantCount) &&
    isNonNegativeSafeInteger(value.activeAgentCount) &&
    (value.memberPreviews === undefined ||
      (Array.isArray(value.memberPreviews) &&
        value.memberPreviews.length <= 2 &&
        value.memberPreviews.every(
          (member) =>
            exactRecord(member, ["assistantId", "avatarId"]) &&
            validAssistantId(member.assistantId) &&
            isAssistantAvatarId(member.avatarId),
        ) &&
        new Set(value.memberPreviews.map((member) => member.assistantId)).size ===
          value.memberPreviews.length)) &&
    typeof value.activeRound === "boolean" &&
    timestamp(value.createdAt) &&
    timestamp(value.updatedAt)
  );
}

function validAssistantId(value: unknown): boolean {
  try {
    parseAssistantId(value);
    return true;
  } catch {
    return false;
  }
}

export function isTeamParticipantReadModel(value: unknown): value is TeamParticipantReadModel {
  return (
    exactRecord(value, [
      "participantId",
      "kind",
      "state",
      "displayName",
      "avatarId",
      "sessionId",
      "assistant",
      "role",
      "createdAt",
      "updatedAt",
    ]) &&
    nonEmptyString(value.participantId) &&
    ["user", "agent", "tool", "system"].includes(String(value.kind)) &&
    ["active", "muted", "left"].includes(String(value.state)) &&
    typeof value.displayName === "string" &&
    (value.avatarId === undefined || isAssistantAvatarId(value.avatarId)) &&
    optionalString(value.role) &&
    optionalString(value.sessionId) &&
    (value.assistant === undefined ||
      (isRecord(value.assistant) && validAssistantReference(value.assistant))) &&
    timestamp(value.createdAt) &&
    timestamp(value.updatedAt)
  );
}

export function isTeamRoundReceipt(value: unknown): value is TeamRoundReceipt {
  return (
    exactRecord(value, ["kind", "conversation", "message", "round", "deliveries"]) &&
    value.kind === "assistant.team-round.submitted" &&
    isTeamConversationSummary(value.conversation) &&
    isTeamMessage(value.message) &&
    isTeamRound(value.round) &&
    Array.isArray(value.deliveries) &&
    value.deliveries.every(isTeamDelivery)
  );
}

export function isTeamInvalidatedEvent(value: unknown): value is TeamInvalidatedEvent {
  return (
    exactRecord(value, ["kind", "sequence", "conversationId", "cause", "at", "attention"]) &&
    value.kind === "assistant.team.invalidated" &&
    Number.isSafeInteger(value.sequence) &&
    (value.sequence as number) > 0 &&
    optionalString(value.conversationId) &&
    [
      "conversation_changed",
      "participants_changed",
      "message_changed",
      "round_changed",
      "delivery_changed",
    ].includes(String(value.cause)) &&
    timestamp(value.at) &&
    (value.attention === undefined || (isRecord(value.attention) && Number.isSafeInteger(value.attention.at) && Number(value.attention.at) >= 0 && nonEmptyString(value.attention.id) && ["completed", "approval", "failed", "review"].includes(String(value.attention.state))))
  );
}

function isTeamConversationPage(value: unknown): value is TeamConversationPageReadModel {
  return (
    exactRecord(value, [
      "kind",
      "conversation",
      "participants",
      "messages",
      "rounds",
      "deliveries",
      "observedAt",
      "assistants",
      "work",
      "nextCursor",
    ]) &&
    value.kind === "assistant.team-conversation-page" &&
    isTeamConversationSummary(value.conversation) &&
    Array.isArray(value.work) &&
    value.work.length <= 8 &&
    new Set(value.work.map((item) => (isRecord(item) ? item.participantId : undefined))).size ===
      value.work.length &&
    value.work.every((item) => validMemberWork(item, value.participants, value.messages)) &&
    Array.isArray(value.assistants) &&
    value.assistants.every(isAssistantSummary) &&
    Array.isArray(value.participants) &&
    value.participants.every(isTeamParticipantReadModel) &&
    Array.isArray(value.messages) &&
    value.messages.every(isTeamMessage) &&
    Array.isArray(value.rounds) &&
    value.rounds.every(isTeamRound) &&
    Array.isArray(value.deliveries) &&
    value.deliveries.every(isTeamDelivery) &&
    timestamp(value.observedAt) &&
    optionalString(value.nextCursor)
  );
}

function isTeamAvailability(value: unknown): boolean {
  return (
    exactRecord(value, ["kind", "state", "reason", "capabilities"]) &&
    value.kind === "assistant.team-availability" &&
    (value.state === "ready" || value.state === "unavailable") &&
    (value.reason === "configured" || value.reason === "not_configured") &&
    exactRecord(value.capabilities, [
      "canList",
      "canCreateDiscussion",
      "canCreateCoordinated",
      "canManageParticipants",
      "canAssignCoordinator",
      "canSubmitRound",
    ]) &&
    typeof value.capabilities.canList === "boolean" &&
    typeof value.capabilities.canCreateDiscussion === "boolean" &&
    typeof value.capabilities.canCreateCoordinated === "boolean" &&
    typeof value.capabilities.canManageParticipants === "boolean" &&
    typeof value.capabilities.canAssignCoordinator === "boolean" &&
    typeof value.capabilities.canSubmitRound === "boolean"
  );
}

function isTeamMessage(value: unknown): boolean {
  return (
    exactRecord(value, [
      "messageId",
      "authorParticipantId",
      "authorSnapshot",
      "parentMessageId",
      "continuesDeliveryId",
      "discussionStyle",
      "roundId",
      "kind",
      "status",
      "content",
      "revision",
      "createdAt",
      "updatedAt",
    ]) &&
    nonEmptyString(value.messageId) &&
    nonEmptyString(value.authorParticipantId) &&
    (value.authorSnapshot === undefined ||
      (exactRecord(value.authorSnapshot, [
        "name",
        "avatarId",
        "assistantId",
        "revision",
        "sessionId",
        "turnId",
        "memoryCount",
      ]) &&
        nonEmptyString(value.authorSnapshot.name) &&
        (value.authorSnapshot.avatarId === undefined ||
          isAssistantAvatarId(value.authorSnapshot.avatarId)) &&
        nonEmptyString(value.authorSnapshot.assistantId) &&
        nonEmptyString(value.authorSnapshot.sessionId) &&
        nonEmptyString(value.authorSnapshot.turnId) &&
        Number.isSafeInteger(value.authorSnapshot.revision) &&
        (value.authorSnapshot.revision as number) > 0 &&
        Number.isSafeInteger(value.authorSnapshot.memoryCount) &&
        (value.authorSnapshot.memoryCount as number) >= 0 &&
        (value.authorSnapshot.memoryCount as number) <= 10)) &&
    optionalString(value.parentMessageId) &&
    (value.continuesDeliveryId === undefined ||
      (nonEmptyString(value.continuesDeliveryId) && nonEmptyString(value.parentMessageId))) &&
    (value.discussionStyle === undefined || value.discussionStyle === "sequential" ||
      value.discussionStyle === "ordered" || value.discussionStyle === "independent") &&
    optionalString(value.roundId) &&
    ["message", "decision", "handoff", "system"].includes(String(value.kind)) &&
    ["queued", "sent", "failed", "superseded"].includes(String(value.status)) &&
    Array.isArray(value.content) &&
    value.content.every(isTeamContentPart) &&
    Number.isSafeInteger(value.revision) &&
    (value.revision as number) > 0 &&
    timestamp(value.createdAt) &&
    timestamp(value.updatedAt)
  );
}

function isTeamContentPart(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.type === "text") {
    return (
      exactRecord(value, ["type", "partId", "text", "mentions"]) &&
      nonEmptyString(value.partId) &&
      typeof value.text === "string" &&
      validTextMentions(value.text, value.mentions)
    );
  }
  if (value.type === "resource") {
    return (
      exactRecord(value, [
        "type",
        "partId",
        "resourceId",
        "sha256",
        "sizeBytes",
        "kind",
        "mediaType",
      ]) &&
      nonEmptyString(value.partId) &&
      nonEmptyString(value.resourceId) &&
      typeof value.sha256 === "string" &&
      isNonNegativeSafeInteger(value.sizeBytes) &&
      ["file", "image", "video", "audio", "document", "artifact", "log", "patch", "url"].includes(
        String(value.kind),
      ) &&
      optionalString(value.mediaType)
    );
  }
  return false;
}

function validTextMentions(text: string, mentions: unknown): boolean {
  if (mentions === undefined) return true;
  try {
    normalizeTeamMentions(text, mentions);
    return true;
  } catch {
    return false;
  }
}

function isTeamRound(value: unknown): boolean {
  return (
    exactRecord(value, [
      "roundId",
      "sourceMessageId",
      "status",
      "expected",
      "replied",
      "passed",
      "failed",
      "cancelled",
      "createdAt",
      "updatedAt",
      "finishedAt",
    ]) &&
    nonEmptyString(value.roundId) &&
    nonEmptyString(value.sourceMessageId) &&
    ["running", "completed", "partial", "failed", "cancelled"].includes(String(value.status)) &&
    [value.expected, value.replied, value.passed, value.failed, value.cancelled].every(
      isNonNegativeSafeInteger,
    ) &&
    timestamp(value.createdAt) &&
    timestamp(value.updatedAt) &&
    optionalTimestamp(value.finishedAt)
  );
}

function isTeamDelivery(value: unknown): boolean {
  return (
    exactRecord(value, [
      "deliveryId",
      "interruptedExecution",
      "sourceUnavailable",
      "sourceMessageId",
      "roundId",
      "participantId",
      "status",
      "replyMessageId",
      "createdAt",
      "updatedAt",
      "finishedAt",
    ]) &&
    nonEmptyString(value.deliveryId) &&
    nonEmptyString(value.sourceMessageId) &&
    nonEmptyString(value.roundId) &&
    nonEmptyString(value.participantId) &&
    ["waiting", "responding", "replied", "passed", "failed", "cancelled"].includes(
      String(value.status),
    ) &&
    (value.sourceUnavailable === undefined || (value.sourceUnavailable === true && value.status === "cancelled")) &&
    optionalString(value.replyMessageId) &&
    (value.interruptedExecution === undefined ||
      ((value.status === "failed" || value.status === "cancelled") &&
        value.replyMessageId === undefined &&
        exactRecord(value.interruptedExecution, ["sessionId", "turnId"]) &&
        nonEmptyString(value.interruptedExecution.sessionId) &&
        nonEmptyString(value.interruptedExecution.turnId))) &&
    timestamp(value.createdAt) &&
    timestamp(value.updatedAt) &&
    optionalTimestamp(value.finishedAt)
  );
}

function exactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).every((key) => keys.includes(key));
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function optionalString(value: unknown): boolean {
  return value === undefined || nonEmptyString(value);
}

function timestamp(value: unknown): boolean {
  return isNonNegativeSafeInteger(value);
}

function optionalTimestamp(value: unknown): boolean {
  return value === undefined || timestamp(value);
}

function validMemberWork(value: unknown, participants: unknown, messages: unknown): boolean {
  if (
    !exactRecord(value, [
      "participantId",
      "sourceMessageId",
      "replyMessageId",
      "turnId",
      "memoryCount",
      "displayName",
      "avatarId",
      "operation",
      "transcript",
    ]) ||
    !optionalString(value.displayName) ||
    (value.avatarId !== undefined && !isAssistantAvatarId(value.avatarId)) ||
    !nonEmptyString(value.participantId) ||
    !nonEmptyString(value.turnId) ||
    !nonEmptyString(value.sourceMessageId) ||
    !optionalString(value.replyMessageId) ||
    (value.memoryCount !== undefined &&
      (!Number.isSafeInteger(value.memoryCount) ||
        (value.memoryCount as number) < 0 ||
        (value.memoryCount as number) > 10)) ||
    !Array.isArray(participants) ||
    !Array.isArray(messages)
  )
    return false;
  if (
    !messages.some((message) => isRecord(message) && message.messageId === value.sourceMessageId) ||
    (value.replyMessageId !== undefined &&
      !messages.some(
        (message) =>
          isRecord(message) &&
          message.messageId === value.replyMessageId &&
          message.authorParticipantId === value.participantId,
      ))
  )
    return false;
  const member = participants.find(
    (item) => isRecord(item) && item.participantId === value.participantId,
  );
  if (
    !isTeamParticipantReadModel(member) ||
    member.kind !== "agent" ||
    !nonEmptyString(member.sessionId)
  )
    return false;
  const operation = value.operation,
    transcript = value.transcript;
  if (
    !isRecord(transcript) ||
    transcript.kind !== "assistant.session-transcript.found" ||
    transcript.sessionId !== member.sessionId ||
    !isRecord(transcript.transcript) ||
    !Array.isArray(transcript.transcript.rows)
  )
    return false;
  if (!isRecord(operation)) return false;
  if (
    operation.kind === "assistant.conversation-operation.untracked" ||
    operation.kind === "assistant.conversation-operation.missing"
  )
    return operation.sessionId === member.sessionId;
  if (operation.kind !== "assistant.conversation-operation.found" || !isRecord(operation.operation))
    return false;
  const result = operation.operation;
  return (
    result.sessionId === member.sessionId &&
    nonEmptyString(result.operationId) &&
    [
      "queued",
      "running",
      "waiting",
      "cancel_requested",
      "recovery_required",
      "succeeded",
      "failed",
      "cancelled",
      "interrupted",
    ].includes(String(result.state)) &&
    isRecord(result.capabilities) &&
    Object.values(result.capabilities).every((item) => typeof item === "boolean") &&
    typeof result.capabilities.terminal === "boolean" &&
    isRecord(result.transcript) &&
    Array.isArray(result.transcript.rows)
  );
}

function validAssistantReference(value: Record<string, unknown>): boolean {
  try {
    parseAssistantId(value.id);
    return (
      Object.keys(value).every((key) => key === "id" || key === "revision") &&
      Number.isSafeInteger(value.revision) &&
      (value.revision as number) > 0
    );
  } catch {
    return false;
  }
}
