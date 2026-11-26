import { createHash } from "node:crypto";
import type {
  SubmitConversationOperationRequest,
  TrustedConversationSubmissionIdentity,
} from "./model.js";

export function conversationSubmissionIdentity(
  request: Pick<
    SubmitConversationOperationRequest,
    | "skill"
    | "text"
    | "attachmentResourceIds"
    | "sessionId"
    | "createNewSession"
    | "principalId"
    | "idempotencyKey"
    | "edit"
    | "assistantId"
    | "modelEndpointId"
    | "reasoningOptionId"
    | "conversationMode"
  >,
): TrustedConversationSubmissionIdentity | undefined {
  if (request.idempotencyKey === undefined) return undefined;
  return {
    idempotencyKeyDigest: sha256(request.idempotencyKey),
    requestFingerprint: sha256(
      JSON.stringify([
        "assistant.conversation.submit",
        request.text,
        request.sessionId ?? null,
        request.principalId ?? null,
        ...(request.attachmentResourceIds === undefined
          ? []
          : [{ attachmentResourceIds: [...request.attachmentResourceIds] }]),
        ...(request.createNewSession ? [{ createNewSession: true }] : []),
        ...(request.skill ? [[request.skill.id, request.skill.hash]] : []),
        ...(request.conversationMode === undefined ? [] : [{ conversationMode: request.conversationMode }]),
        ...(request.assistantId === undefined &&
        request.modelEndpointId === undefined &&
        request.reasoningOptionId === undefined
          ? []
          : [
              {
                assistantId: request.assistantId === undefined ? "inherit" : request.assistantId,
                modelEndpointId: request.modelEndpointId ?? null,
                reasoningOptionId:
                  request.reasoningOptionId === undefined ? [] : [request.reasoningOptionId],
              },
            ]),
        ...(request.edit === undefined
          ? []
          : [[request.edit.rowId, request.edit.cursor, request.edit.expectedHistoryRevision]]),
      ]),
    ),
  };
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
