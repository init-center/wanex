import { parseComposerSkill } from "../../skills.js";
import { normalizeMember, normalizeMembers } from "../../team/service.js";
import { normalizeTeamMentions } from "../../team/mentions.js";
import type {
  AddTeamParticipantRequest,
  CloseTeamConversationRequest,
  CreateTeamConversationRequest,
  ListTeamConversationsRequest,
  RenameTeamConversationRequest,
  SetTeamCoordinatorRequest,
  SubmitTeamRoundRequest,
  TeamDiscussionStylePreference,
  UpdateTeamParticipantRequest,
} from "../../team/port.js";
import {
  optionalPositiveIntegerField,
  optionalStringField,
  parseRecord,
  parseString,
  SurfaceValidationError,
} from "./common.js";

export function parseSurfaceListTeamConversationsRequest(
  input: unknown,
): ListTeamConversationsRequest | undefined {
  if (input === undefined) return undefined;
  const context = "listTeamConversations input";
  const record = parseRecord(input, context);
  assertFields(record, ["state", "limit"], context);
  const state = record.state;
  if (state !== undefined && state !== "open" && state !== "closed") {
    throw new SurfaceValidationError(`${context}.state is not supported`);
  }
  return {
    ...(state === undefined ? {} : { state }),
    ...optionalPositiveIntegerField(record, "limit", context),
  };
}

export function parseSurfaceReadTeamConversationRequest(input: unknown):
  | {
      readonly conversationId?: string;
      readonly cursor?: string;
      readonly limit?: number;
    }
  | undefined {
  if (input === undefined) return undefined;
  const context = "readTeamConversation input";
  const record = parseRecord(input, context);
  assertFields(record, ["conversationId", "cursor", "limit"], context);
  return {
    ...optionalStringField(record, "conversationId", context),
    ...optionalStringField(record, "cursor", context),
    ...optionalPositiveIntegerField(record, "limit", context),
  };
}

export function parseSurfaceSelectTeamConversationRequest(input: unknown): {
  readonly conversationId: string;
} {
  return requiredConversation(input, "selectTeamConversation");
}

export function parseSurfaceCreateTeamConversationRequest(
  input: unknown,
): CreateTeamConversationRequest {
  const context = "createTeamConversation input";
  const record = parseRecord(input, context);
  assertFields(record, ["mode", "title", "idempotencyKey", "members"], context);
  if (record.mode !== "discussion" && record.mode !== "coordinated") {
    throw new SurfaceValidationError(`${context}.mode is not supported`);
  }
  return {
    members: normalizeMembers(record.members as CreateTeamConversationRequest["members"]),
    mode: record.mode,
    idempotencyKey: parseString(record.idempotencyKey, `${context}.idempotencyKey`),
    ...optionalStringField(record, "title", context),
  };
}

export function parseSurfaceRenameTeamConversationRequest(
  input: unknown,
): RenameTeamConversationRequest {
  const context = "renameTeamConversation input";
  const record = parseRecord(input, context);
  assertFields(record, ["conversationId", "title"], context);
  return {
    conversationId: parseString(record.conversationId, `${context}.conversationId`),
    title: parseString(record.title, `${context}.title`),
  };
}

export function parseSurfaceCloseTeamConversationRequest(
  input: unknown,
): CloseTeamConversationRequest {
  return requiredConversation(input, "closeTeamConversation");
}

export function parseSurfaceAddTeamParticipantRequest(input: unknown): AddTeamParticipantRequest {
  const context = "addTeamParticipant input";
  const record = parseRecord(input, context);
  assertFields(
    record,
    ["conversationId", "assistantId", "expectedRevision", "idempotencyKey"],
    context,
  );
  return {
    conversationId: parseString(record.conversationId, context),
    ...normalizeMember({
      assistantId: parseString(record.assistantId, context),
      expectedRevision: record.expectedRevision as number,
    }),
    idempotencyKey: parseString(record.idempotencyKey, context),
  };
}

export function parseSurfaceUpdateTeamParticipantRequest(
  input: unknown,
): UpdateTeamParticipantRequest {
  const context = "updateTeamParticipant input";
  const record = parseRecord(input, context);
  assertFields(record, ["conversationId", "participantId", "state"], context);
  const state = record.state;
  if (state !== "active" && state !== "muted" && state !== "left") {
    throw new SurfaceValidationError(`${context}.state is not supported`);
  }
  return {
    conversationId: parseString(record.conversationId, `${context}.conversationId`),
    participantId: parseString(record.participantId, `${context}.participantId`),
    state,
  };
}

export function parseSurfaceSetTeamCoordinatorRequest(input: unknown): SetTeamCoordinatorRequest {
  const context = "setTeamCoordinator input";
  const record = parseRecord(input, context);
  assertFields(
    record,
    ["conversationId", "expectedCoordinatorParticipantId", "coordinatorParticipantId"],
    context,
  );
  return {
    conversationId: parseString(record.conversationId, `${context}.conversationId`),
    expectedCoordinatorParticipantId: parseNullableString(
      record.expectedCoordinatorParticipantId,
      `${context}.expectedCoordinatorParticipantId`,
    ),
    coordinatorParticipantId: parseNullableString(
      record.coordinatorParticipantId,
      `${context}.coordinatorParticipantId`,
    ),
  };
}

export function parseSurfaceSubmitTeamRoundRequest(input: unknown): SubmitTeamRoundRequest {
  const context = "submitTeamRound input";
  const record = parseRecord(input, context);
  if (record.continueDeliveryId !== undefined) {
    assertFields(record, ["conversationId", "continueDeliveryId"], context);
    return {
      conversationId: parseString(record.conversationId, `${context}.conversationId`),
      continueDeliveryId: parseString(record.continueDeliveryId, `${context}.continueDeliveryId`),
    };
  }
  assertFields(
    record,
    [
      "conversationId",
      "text",
      "idempotencyKey",
      "targetParticipantIds",
      "mentions",
      "skill",
      "attachmentResourceIds",
      "discussionStyle",
    ],
    context,
  );
  const attachmentResourceIds =
    record.attachmentResourceIds === undefined
      ? undefined
      : parseAttachmentResourceIds(
          record.attachmentResourceIds,
          `${context}.attachmentResourceIds`,
        );
  const discussionStyle =
    record.discussionStyle === undefined
      ? undefined
      : parseDiscussionStyle(record.discussionStyle, `${context}.discussionStyle`);
  if (typeof record.text !== "string") {
    throw new SurfaceValidationError(`${context}.text must be a string`);
  }
  const text = record.text;
  if (text.trim().length === 0 && (attachmentResourceIds === undefined || attachmentResourceIds.length === 0)) {
    throw new SurfaceValidationError(`${context}.text must be a non-empty string`);
  }
  let mentions;
  try { mentions = record.mentions === undefined ? undefined : normalizeTeamMentions(text, record.mentions); }
  catch { throw new SurfaceValidationError(`${context}.mentions is invalid`); }
  return {
    ...(record.skill === undefined ? {} : { skill: { ...parseComposerSkill(record.skill),
      participantId: parseString(parseRecord(record.skill, "skill").participantId, "skill.participantId") } }),
    ...(mentions === undefined ? {} : { mentions }),
    ...(record.targetParticipantIds === undefined
      ? {}
      : {
          targetParticipantIds: parseTargetIds(
            record.targetParticipantIds,
            `${context}.targetParticipantIds`,
          ),
        }),
    ...(attachmentResourceIds === undefined ? {} : { attachmentResourceIds }),
    ...(discussionStyle === undefined ? {} : { discussionStyle }),
    conversationId: parseString(record.conversationId, `${context}.conversationId`),
    text,
    idempotencyKey: parseString(record.idempotencyKey, `${context}.idempotencyKey`),
  };
}

function parseAttachmentResourceIds(value: unknown, context: string): readonly string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 16) {
    throw new SurfaceValidationError(`${context} must contain 1 to 16 attachments`);
  }
  const ids = value.map((item, index) => parseString(item, `${context}[${index}]`));
  if (new Set(ids).size !== ids.length) {
    throw new SurfaceValidationError(`${context} must not repeat an attachment`);
  }
  return ids;
}

function parseDiscussionStyle(value: unknown, context: string): TeamDiscussionStylePreference {
  if (value === "auto" || value === "sequential" || value === "independent") {
    return value;
  }
  throw new SurfaceValidationError(`${context} is not supported`);
}

function parseTargetIds(value: unknown, context: string): readonly string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 64) {
    throw new SurfaceValidationError(`${context} must contain 1 to 64 members`);
  }
  const ids = value.map((item, index) => parseString(item, `${context}[${index}]`));
  if (new Set(ids).size !== ids.length) {
    throw new SurfaceValidationError(`${context} must not repeat a member`);
  }
  return ids;
}

function parseNullableString(value: unknown, context: string): string | null {
  return value === null ? null : parseString(value, context);
}

function requiredConversation(
  input: unknown,
  command: "selectTeamConversation" | "closeTeamConversation",
): { readonly conversationId: string } {
  const context = `${command} input`;
  const record = parseRecord(input, context);
  assertFields(record, ["conversationId"], context);
  return {
    conversationId: parseString(record.conversationId, `${context}.conversationId`),
  };
}

function assertFields(
  record: Record<string, unknown>,
  allowed: readonly string[],
  context: string,
): void {
  const unexpected = Object.keys(record).find((key) => !allowed.includes(key));
  if (unexpected !== undefined) {
    throw new SurfaceValidationError(`${context}.${unexpected} is not supported`);
  }
}

export function parseSurfaceStopTeamRoundRequest(
  input: unknown,
): import("../../team/port.js").StopTeamRoundRequest {
  const context = "stopTeamRound input",
    record = parseRecord(input, context);
  assertFields(record, ["conversationId", "roundId", "participantId"], context);
  return {
    conversationId: parseString(record.conversationId, context),
    roundId: parseString(record.roundId, context),
    ...optionalStringField(record, "participantId", context),
  };
}
