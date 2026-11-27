import { createHash } from "node:crypto";
import { prepareConversationAssistant } from "./assistant.js";
import type { BackendShell } from "@wanex/assistant/backend";
import {
  attachmentDraftsForConversation,
  clearAttachmentDraftsForConversation,
} from "../attachments/service.js";
import { copyState, resolveSessionId, type StateCoordinator } from "../state/assistant.js";
import type {
  QueueGuidedFollowUpRequest,
  QueueGuidedFollowUpResult,
  MutateQueuedMessageRequest,
  MutateQueuedMessageResult,
} from "./model.js";
import { conversationOperationId } from "./projection.js";
import { conversationContent, unsupportedAttachment } from "./operation.js";
import {
  readProviderReadiness,
  readTrackedOperationWithPromotion,
  rejected,
  turnReference,
  normalizeRequiredString,
} from "./tracking.js";

export async function queueGuidedFollowUp(request: {
  readonly assistants?: import("../assistants.js").ConversationAssistantPort;
  readonly backend: BackendShell;
  readonly state: StateCoordinator;
  readonly input: QueueGuidedFollowUpRequest;
  readonly documentsExtracted?: boolean;
}): Promise<QueueGuidedFollowUpResult> {
  return request.state.mutate<QueueGuidedFollowUpResult>(async (state) => {
    const sessionId = resolveSessionId(state, request.input.sessionId);
    if (sessionId === undefined)
      return {
        value: rejected("no_session", "select a session before queueing"),
      };
    const requestId = normalizeRequiredString(request.input.requestId, "queue requestId");
    const digest = createHash("sha256")
      .update(JSON.stringify([sessionId, requestId]))
      .digest("hex");
    const identity = {
      sessionId,
      inputId: `inp_queue_${digest}`,
      turnId: `turn_queue_${digest}`,
      jobId: `job_queue_${digest}`,
    };
    const textDigest = createHash("sha256").update(request.input.text).digest("hex");
    const queue = await request.backend.commands.readConversationQueue({
      sessionId,
      lookupTurnId: identity.turnId,
    });
    if (queue.lookup !== undefined) {
      if (
        queue.lookup.input.origin?.metadata?.queueTextDigest !== textDigest ||
        (queue.lookup.input.origin?.metadata?.queueConversationMode ?? "inherit") !==
          (request.input.conversationMode ?? "inherit") ||
        queue.lookup.input.origin?.metadata?.parentOperationId !== request.input.operationId
      ) {
        return {
          value: rejected("idempotency_conflict", "queue request identity was reused", sessionId),
        };
      }
      const next = copyState(state);
      const admittedResources = new Set(
        queue.lookup.input.content.flatMap((part) =>
          part.type === "resource" ? [part.resourceId] : [],
        ),
      );
      if (next.conversationAttachmentDrafts[sessionId] !== undefined) {
        next.conversationAttachmentDrafts[sessionId] = next.conversationAttachmentDrafts[
          sessionId
        ]!.filter((attachment) => !admittedResources.has(attachment.resourceId));
      }
      const read = await readTrackedOperationWithPromotion(request.backend, next, sessionId);
      if (read.value.kind !== "assistant.conversation-operation.found")
        throw new Error("admitted queue session is not readable");
      return { value: read.value, next: read.next ?? next };
    }
    const reference =
      queue.current === undefined
        ? state.trackedConversationOperations[sessionId]
        : turnReference(queue.current);
    if (
      reference === undefined ||
      conversationOperationId(reference) !== request.input.operationId
    ) {
      return {
        value: rejected(
          "operation_identity_mismatch",
          "the selected response is no longer current",
          sessionId,
        ),
      };
    }
    const source = await request.backend.commands.readConversationOperation(reference);
    if (
      source.kind !== "found" ||
      !["queued", "running", "waiting", "cancel_requested"].includes(source.operation.state)
    ) {
      return {
        value: rejected(
          "guided_follow_up_not_available",
          "queueing requires an active response",
          sessionId,
        ),
      };
    }
    const assistant = await prepareConversationAssistant(
      request.assistants,
      sessionId,
      request.input.text,
    );
    const readiness = await readProviderReadiness(
      request.backend,
      assistant.model.modelEndpointId,
      request.documentsExtracted === true ? { documentsExtracted: true } : undefined,
    );
    if (!readiness.canRun)
      return {
        value: rejected(
          "provider_not_ready",
          "connect an available model before queueing",
          sessionId,
        ),
      };
    const attachments = attachmentDraftsForConversation(state, sessionId);
    if (unsupportedAttachment(attachments, readiness) !== undefined)
      return {
        value: rejected(
          "unsupported_attachment",
          "the selected model cannot receive these attachments",
          sessionId,
        ),
      };
    await request.backend.commands.submitConversationOperation({
      ...assistant.model,
      ...identity,
      content: conversationContent(request.input.text, attachments),
      idempotencyKey: `assistant:queue:${digest}`,
      intent: "follow_up",
      runControlPolicy: "queue_after_current",
      expectedTurnId: reference.turnId,
      origin: {
        kind: "interactive",
        sourceRef: "assistant.queue",
        parentRef: reference.turnId,
        metadata: {
          ...assistant.metadata,
          ...(request.input.conversationMode === "plan" ||
          (request.input.conversationMode === undefined && source.operation.conversationMode === "plan")
            ? { conversationMode: "plan" }
            : {}),
          ...(request.input.conversationMode === undefined
            ? {}
            : { queueConversationMode: request.input.conversationMode }),
          queueTextDigest: textDigest,
          parentOperationId: request.input.operationId,
        },
      },
    });
    const next = clearAttachmentDraftsForConversation(state, sessionId);
    const read = await readTrackedOperationWithPromotion(request.backend, next, sessionId);
    if (read.value.kind !== "assistant.conversation-operation.found")
      throw new Error("queued conversation is not readable");
    return { value: read.value, next: read.next ?? next };
  });
}

export async function mutateQueuedMessage(request: {
  readonly backend: BackendShell;
  readonly state: StateCoordinator;
  readonly input: MutateQueuedMessageRequest;
}): Promise<MutateQueuedMessageResult> {
  return request.state.mutate(async (state) => {
    const input = request.input;
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          input.sessionId,
          input.itemId,
          input.expectedRevision,
          input.action,
          input.text ?? null,
          input.operationId ?? null,
        ]),
      )
      .digest("hex");
    const queue = await request.backend.commands.readConversationQueue({
      sessionId: input.sessionId,
      requestId: input.requestId,
    });
    const item = queue.items.find(
      (candidate) => conversationOperationId(turnReference(candidate.turn)) === input.itemId,
    );
    let status: MutateQueuedMessageResult["status"] = "not_queued";
    if (queue.receipt !== undefined) {
      if (queue.receipt.fingerprint !== fingerprint)
        throw new Error("queue request identity was reused");
      status = queue.receipt.value.status;
    } else if (item !== undefined) {
      const target = queue.current;
      if (
        input.action === "steer" &&
        (target === undefined ||
          conversationOperationId(turnReference(target)) !== input.operationId ||
          target.currentAttemptId === undefined)
      ) {
        status = "target_changed";
      } else {
        const receipt = await request.backend.commands.mutateConversationQueue({
          ...turnReference(item.turn),
          expectedRevision: input.expectedRevision,
          requestId: input.requestId,
          requestFingerprint: fingerprint,
          action: input.action,
          ...(input.text === undefined ? {} : { text: input.text }),
          ...(input.action !== "steer" || target === undefined
            ? {}
            : {
                expectedTurnId: target.id,
                expectedAttemptId: target.currentAttemptId!,
              }),
        });
        status = receipt.status;
      }
    }
    const read = await readTrackedOperationWithPromotion(request.backend, state, input.sessionId);
    return {
      value: {
        kind: "assistant.conversation-queue.mutated" as const,
        status,
        conversation: read.value,
      },
      ...(read.next === undefined ? {} : { next: read.next }),
    };
  });
}
