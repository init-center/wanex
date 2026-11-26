import { parseComposerSkill } from "../../skills.js";
import type {
  CancelTrackedConversationOperationRequest,
  PrepareConversationAttachmentRequest,
  QueueGuidedFollowUpRequest,
  MutateQueuedMessageRequest,
  ReadConversationAttachmentsRequest,
  ReadTrackedConversationOperationRequest,
  RegenerateTrackedConversationOperationRequest,
  RemoveConversationAttachmentRequest,
  ResolveTrackedConversationApprovalRequest,
  ResolveTrackedConversationRecoveryRequest,
  SteerTrackedConversationOperationRequest,
  SubmitConversationOperationRequest,
} from "../../model.js";
import { parseAssistantId } from "../../assistants.js";
import {
  optionalJsonField,
  optionalBooleanField,
  optionalStringField,
  optionalToolResultContentField,
  parseRecord,
  parseRequiredNonNegativeIntegerField,
  parseRequiredPositiveIntegerField,
  parseString,
  parseText,
  SurfaceValidationError,
} from "./common.js";

export function parseSurfaceConversationSubmitRequest(
  input: unknown,
): SubmitConversationOperationRequest {
  const record = parseRecord(input, "submitConversationOperation input");
  if (record.conversationMode !== undefined && record.conversationMode !== "plan")
    throw new SurfaceValidationError("unsupported conversation mode");
  return {
    ...(record.skill === undefined ? {} : { skill: parseComposerSkill(record.skill) }),
    ...(record.conversationMode === "plan" ? { conversationMode: "plan" as const } : {}),
    ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId === null ? null : parseAssistantId(record.assistantId) }),
    ...optionalStringField(record, "modelEndpointId", "submitConversationOperation input"),
    ...(record.reasoningOptionId === undefined ? {} : { reasoningOptionId: record.reasoningOptionId === null ? null : parseString(record.reasoningOptionId, "reasoningOptionId") }),
    ...(record.edit === undefined ? {} : { edit: parseEditSource(record.edit) }),
    text: parseText(record.text, "submitConversationOperation input.text"),
    ...optionalStringField(record, "sessionId", "submitConversationOperation input"),
    ...optionalStringField(record, "principalId", "submitConversationOperation input"),
    ...optionalStringField(record, "idempotencyKey", "submitConversationOperation input"),
  };
}

export function parseSurfaceQueueGuidedFollowUpRequest(
  input: unknown,
  requestId: string | undefined,
): QueueGuidedFollowUpRequest {
  const record = parseRecord(input, "queueGuidedFollowUp input");
  for (const key of Object.keys(record))
    if (!["operationId", "text", "sessionId", "conversationMode"].includes(key))
      throw new SurfaceValidationError(`unsupported queue field ${key}`);
  if (record.conversationMode !== undefined && record.conversationMode !== "plan" && record.conversationMode !== "default")
    throw new SurfaceValidationError("unsupported queued conversation mode");
  if (typeof record.text !== "string" || Buffer.byteLength(record.text, "utf8") > 16_384)
    throw new SurfaceValidationError("queue text exceeds 16384 bytes or is not text");
  return {
    requestId: parseString(requestId, "queue requestId"),
    ...(record.conversationMode === undefined ? {} : { conversationMode: record.conversationMode as "plan" | "default" }),
    operationId: parseString(record.operationId, "queueGuidedFollowUp input.operationId"),
    text: parseText(record.text, "queueGuidedFollowUp input.text"),
    ...optionalStringField(record, "sessionId", "queueGuidedFollowUp input"),
  };
}

export function parseSurfaceQueueMutation(
  input: unknown,
  requestId: string | undefined,
): MutateQueuedMessageRequest {
  const record = parseRecord(input, "queue mutation");
  const allowed = new Set([
    "sessionId",
    "itemId",
    "expectedRevision",
    "action",
    "text",
    "operationId",
  ]);
  for (const key of Object.keys(record))
    if (!allowed.has(key)) throw new SurfaceValidationError(`unsupported queue field ${key}`);
  if (record.action !== "edit" && record.action !== "remove" && record.action !== "steer")
    throw new SurfaceValidationError("invalid queue action");
  if (
    (record.action === "edit") !== (typeof record.text === "string") ||
    (record.action === "steer") !== (typeof record.operationId === "string")
  )
    throw new SurfaceValidationError("invalid queue action payload");
  return {
    sessionId: parseString(record.sessionId, "queue sessionId"),
    itemId: parseString(record.itemId, "queue itemId"),
    expectedRevision: parseRequiredPositiveIntegerField(
      record,
      "expectedRevision",
      "queue mutation",
    ),
    requestId: parseString(requestId, "queue requestId"),
    action: record.action,
    ...(record.text === undefined ? {} : { text: parseText(record.text, "queue text") }),
    ...(record.operationId === undefined
      ? {}
      : { operationId: parseString(record.operationId, "queue target") }),
  };
}

export function parseSurfaceSteerConversationRequest(
  input: unknown,
  requestId: string | undefined,
): SteerTrackedConversationOperationRequest {
  const context = "steerTrackedConversationOperation input";
  const record = parseRecord(input, context);
  const allowedFields = new Set(["operationId", "text", "sessionId"]);
  for (const field of Object.keys(record)) {
    if (!allowedFields.has(field)) {
      throw new SurfaceValidationError(`${context}.${field} is not supported`);
    }
  }
  const operationId = parseString(record.operationId, `${context}.operationId`);
  const text = parseText(record.text, `${context}.text`);
  if (Buffer.byteLength(operationId, "utf8") > 512) {
    throw new SurfaceValidationError(`${context}.operationId exceeds 512 bytes`);
  }
  if (text.trim().length === 0) {
    throw new SurfaceValidationError(`${context}.text must not be empty`);
  }
  if (Buffer.byteLength(text, "utf8") > 16_384) {
    throw new SurfaceValidationError(`${context}.text exceeds 16384 bytes`);
  }
  return {
    operationId,
    text,
    requestId: parseString(requestId, "steerTrackedConversationOperation requestId"),
    ...optionalStringField(record, "sessionId", context),
  };
}

export function parseSurfacePrepareConversationAttachmentRequest(
  input: unknown,
): PrepareConversationAttachmentRequest {
  const record = parseRecord(input, "prepareConversationAttachment input");
  return {
    resourceId: parseString(record.resourceId, "prepareConversationAttachment input.resourceId"),
    ...optionalStringField(record, "sessionId", "prepareConversationAttachment input"),
  };
}

export function parseSurfaceReadConversationAttachmentsRequest(
  input: unknown,
): ReadConversationAttachmentsRequest {
  if (input === undefined) return {};
  const record = parseRecord(input, "readConversationAttachments input");
  return {
    ...optionalStringField(record, "sessionId", "readConversationAttachments input"),
  };
}

export function parseSurfaceRemoveConversationAttachmentRequest(
  input: unknown,
): RemoveConversationAttachmentRequest {
  const record = parseRecord(input, "removeConversationAttachment input");
  return {
    resourceId: parseString(record.resourceId, "removeConversationAttachment input.resourceId"),
    ...optionalStringField(record, "sessionId", "removeConversationAttachment input"),
  };
}

export function parseSurfaceConversationReadRequest(
  input: unknown,
): ReadTrackedConversationOperationRequest {
  if (input === undefined) return {};
  const record = parseRecord(input, "readTrackedConversationOperation input");
  if (record.statisticsMode !== undefined && record.statisticsMode !== "cached") throw new SurfaceValidationError("unsupported statistics mode");
  return {
    ...optionalBooleanField(record, "includeStatistics"),
    ...(record.statisticsMode === "cached" ? { statisticsMode: "cached" as const } : {}),
    ...optionalBooleanField(record, "includePresentation"),
    ...optionalStringField(record, "turnId", "readTrackedConversationOperation input"),
    ...optionalStringField(record, "sessionId", "readTrackedConversationOperation input"),
  };
}

export function parseSurfaceCancelConversationRequest(
  input: unknown,
): CancelTrackedConversationOperationRequest {
  const record = parseRecord(input, "cancelTrackedConversationOperation input");
  return {
    operationId: parseString(record.operationId, "cancel operationId"),
    reason: parseString(record.reason, "cancelTrackedConversationOperation input.reason"),
    ...optionalStringField(record, "sessionId", "cancelTrackedConversationOperation input"),
  };
}

export function parseSurfaceConversationRegenerateRequest(
  input: unknown,
  requestId: string | undefined,
): RegenerateTrackedConversationOperationRequest {
  const record = parseRecord(input, "regenerateTrackedConversationOperation input");
  for (const key of Object.keys(record))
    if (!["operationId", "sessionId", "principalId"].includes(key))
      throw new SurfaceValidationError(`unsupported retry field ${key}`);
  return {
    operationId: parseString(record.operationId, "retry operationId"),
    requestId: parseString(requestId, "retry requestId"),
    ...optionalStringField(record, "sessionId", "regenerateTrackedConversationOperation input"),
    ...optionalStringField(record, "principalId", "regenerateTrackedConversationOperation input"),
  };
}

export function parseSurfaceConversationRecoveryRequest(
  input: unknown,
): ResolveTrackedConversationRecoveryRequest {
  const context = "resolveTrackedConversationRecovery input";
  const record = parseRecord(input, context);
  const recoveryId = parseString(record.recoveryId, `${context}.recoveryId`);
  if (Buffer.byteLength(recoveryId, "utf8") > 512) {
    throw new SurfaceValidationError(`${context}.recoveryId exceeds 512 bytes`);
  }
  const decision = parseString(record.decision, `${context}.decision`);
  if (
    decision !== "confirm_succeeded" &&
    decision !== "confirm_failed" &&
    decision !== "retry" &&
    decision !== "abandon_turn"
  ) {
    throw new SurfaceValidationError(`${context}.decision is not supported`);
  }
  const reason = parseString(record.reason, `${context}.reason`);
  if (Buffer.byteLength(reason, "utf8") > 4_096) {
    throw new SurfaceValidationError(`${context}.reason exceeds 4096 bytes`);
  }
  const content = optionalToolResultContentField(record, context);
  const error = optionalJsonField(record, "error", context);
  const confirmation = decision === "confirm_succeeded" || decision === "confirm_failed";
  if (confirmation && content.content === undefined) {
    throw new SurfaceValidationError(`${context}.content is required for a confirmation decision`);
  }
  if (!confirmation && (content.content !== undefined || error.error !== undefined)) {
    throw new SurfaceValidationError(
      `${context}.content and error are not allowed for retry or abandon`,
    );
  }
  return {
    recoveryId,
    expectedRecoveryRevision: parseRequiredPositiveIntegerField(
      record,
      "expectedRecoveryRevision",
      context,
    ),
    decision,
    reason,
    ...optionalStringField(record, "sessionId", context),
    ...content,
    ...error,
  };
}

export function parseSurfaceConversationApprovalRequest(
  input: unknown,
): ResolveTrackedConversationApprovalRequest {
  const context = "resolveTrackedConversationApproval input";
  const record = parseRecord(input, context);
  if (
    record.workspaceScope !== undefined &&
    record.workspaceScope !== "turn" &&
    record.workspaceScope !== "session"
  )
    throw new SurfaceValidationError("workspace approval scope is invalid");
  if (
    record.rememberRule !== undefined &&
    record.rememberRule !== "session_tool" &&
    record.rememberRule !== "session_command_prefix"
  )
    throw new SurfaceValidationError("approval rememberRule is invalid");
  const approvalId = parseString(record.approvalId, `${context}.approvalId`);
  if (Buffer.byteLength(approvalId, "utf8") > 512) {
    throw new SurfaceValidationError(`${context}.approvalId exceeds 512 bytes`);
  }
  const decision = parseString(record.decision, `${context}.decision`);
  if (decision !== "approve_once" && decision !== "deny") {
    throw new SurfaceValidationError(`${context}.decision is not supported`);
  }
  if (record.rememberRule !== undefined && decision !== "approve_once") {
    throw new SurfaceValidationError("approval rememberRule requires approve_once decision");
  }
  const reason = parseString(record.reason, `${context}.reason`);
  if (Buffer.byteLength(reason, "utf8") > 1_024) {
    throw new SurfaceValidationError(`${context}.reason exceeds 1024 bytes`);
  }
  return {
    approvalId,
    expectedApprovalRevision: parseRequiredNonNegativeIntegerField(
      record,
      "expectedApprovalRevision",
      context,
    ),
    decision,
    ...(record.workspaceScope === undefined
      ? {}
      : { workspaceScope: record.workspaceScope as "turn" | "session" }),
    ...(record.rememberRule === undefined
      ? {}
      : { rememberRule: record.rememberRule as "session_tool" | "session_command_prefix" }),
    reason,
    ...optionalStringField(record, "sessionId", context),
  };
}

function parseEditSource(
  input: unknown,
): import("../../conversation/model.js").EditConversationSource {
  const record = parseRecord(input, "edited question");
  if (
    Object.keys(record).some((key) => !["rowId", "cursor", "expectedHistoryRevision"].includes(key))
  ) {
    throw new SurfaceValidationError("Unexpected edited question fields");
  }
  const field = (name: string): string => {
    const value = record[name];
    if (typeof value !== "string" || value.length === 0 || value.length > 512)
      throw new SurfaceValidationError(`Invalid edited question ${name}`);
    return value;
  };
  return {
    rowId: field("rowId"),
    cursor: field("cursor"),
    expectedHistoryRevision: field("expectedHistoryRevision"),
  };
}

export function parseSurfaceUserInputAnswer(input: unknown): import("../../conversation/model.js").AnswerConversationUserInputRequest {
  const context = "answerConversationUserInput";
  const record = parseRecord(input, context);
  if (Object.keys(record).some(key => !["sessionId", "requestId", "response"].includes(key))) throw new SurfaceValidationError("Unexpected answer field");
  const response = parseRecord(record.response, "answer response");
  if (Object.keys(response).some(key => !["status", "answers"].includes(key)) ||
      !["answered", "skipped"].includes(String(response.status)) || !Array.isArray(response.answers) || response.answers.length > 3)
    throw new SurfaceValidationError("Invalid question response");
  const answers = response.answers.map(value => {
    const answer = parseRecord(value, "answer");
    if (Object.keys(answer).some(key => !["questionId", "optionId", "text"].includes(key))) throw new SurfaceValidationError("Invalid answer field");
    const questionId = parseString(answer.questionId, "questionId");
    const option = optionalStringField(answer, "optionId", "answer");
    const text = optionalStringField(answer, "text", "answer");
    if (questionId.length > 64 || (option.optionId?.length ?? 0) > 64 || (text.text?.length ?? 0) > 8000) throw new SurfaceValidationError("Answer exceeds limits");
    return { questionId, ...option, ...text };
  });
  return { sessionId: parseString(record.sessionId, "sessionId"), requestId: parseString(record.requestId, "requestId"),
    response: { status: response.status as "answered" | "skipped", answers } };
}
