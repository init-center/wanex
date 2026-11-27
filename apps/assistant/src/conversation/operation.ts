import { attachOperationWorkspaceChanges } from "./workspace-changes.js";
import { createHash } from "node:crypto";
import type { SessionHistoryRevisionRequest, UserMessageInputPart } from "@wanex/protocol";
import type { BackendShell } from "@wanex/assistant/backend";
import { providerNotReadyError } from "../provider/readiness.js";
import {
  resolveSessionId,
  withTrackedConversationOperation,
  type MutableState,
  type StateCoordinator,
} from "../state/assistant.js";
import type {
  CancelTrackedConversationOperationRequest,
  CancelTrackedConversationOperationResult,
  ContinueCapabilityRequestRequest,
  ContinueCapabilityRequestResult,
  ReadTrackedConversationOperationRequest,
  ReadTrackedConversationOperationResult,
  RegenerateTrackedConversationOperationRequest,
  RegenerateTrackedConversationOperationResult,
  SubmitConversationOperationRequest,
  SubmitConversationOperationResult,
} from "./model.js";
import {
  attachmentDraftsForConversation,
  clearAttachmentDraftsForConversation,
  projectAttachment,
} from "../attachments/service.js";
import type { AttachmentDraft } from "../attachments/model.js";
import { conversationOperationId, projectConversationOperation } from "./projection.js";
import {
  normalizeRequiredString,
  readProviderReadiness,
  readSubmittedOperation,
  readTrackedOperation,
  readTrackedOperationWithPromotion,
  rejected,
  sourceConversationContent,
  untracked,
  turnReference,
} from "./tracking.js";
import { conversationSubmissionIdentity } from "./submission-identity.js";
import { projectHistoryState, projectQuestionReference } from "./history-reference.js";
import { parseConversationHistoryCursor } from "./history-row.js";
import { prepareConversationAssistant, conversationAssistantMetadata } from "./assistant.js";

export { queueGuidedFollowUp, mutateQueuedMessage } from "./guided-follow-up.js";
export {
  conversationApprovalId,
  conversationOperationId,
  conversationRecoveryId,
  conversationSteeringId,
  projectCapabilityRequests,
  projectConversationOperation,
} from "./projection.js";

export async function submitConversationOperation(request: {
  readonly assistants?: import("../assistants.js").ConversationAssistantPort;
  readonly backend: BackendShell;
  readonly state: StateCoordinator;
  readonly input: SubmitConversationOperationRequest;
  readonly documentsExtracted?: boolean;
}): Promise<SubmitConversationOperationResult> {
  return await request.state.mutate<SubmitConversationOperationResult>(async (state) => {
    const createNewSession =
      request.input.createNewSession === true && request.input.sessionId === undefined;
    const preserveSelection = request.input.preserveSelection === true;
    const sessionId = createNewSession
      ? undefined
      : resolveSessionId(state, request.input.sessionId);
    const idempotencyKey =
      request.input.idempotencyKey === undefined
        ? undefined
        : normalizeRequiredString(request.input.idempotencyKey, "conversation idempotency key");
    const submission = conversationSubmissionIdentity({
      ...request.input,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });

    const editDigest =
      request.input.edit === undefined || sessionId === undefined || idempotencyKey === undefined
        ? undefined
        : createHash("sha256")
            .update(JSON.stringify([sessionId, idempotencyKey]))
            .digest("hex");
    const editIdentity =
      editDigest === undefined
        ? undefined
        : {
            inputId: `inp_edit_${editDigest}`,
            turnId: `turn_edit_${editDigest}`,
            jobId: `job_edit_${editDigest}`,
          };
    if (editIdentity !== undefined && sessionId !== undefined) {
      const queue = await request.backend.commands.readConversationQueue({
        sessionId,
        lookupTurnId: editIdentity.turnId,
      });
      if (queue.lookup !== undefined) {
        if (
          queue.lookup.input.origin?.metadata?.requestFingerprint !==
            submission?.requestFingerprint ||
          queue.lookup.input.principalId !== (request.input.principalId ?? "wanex-app-user")
        ) {
          return {
            value: rejected(
              "idempotency_conflict",
              "The edit request identity was reused.",
              sessionId,
            ),
          };
        }
        const reference = turnReference(queue.lookup.turn);
        const existing = await request.backend.commands.readConversationOperation(reference);
        if (existing.kind !== "found") throw new Error("admitted edit is unavailable");
        return {
          value: projectConversationOperation(existing),
          next: withTrackedConversationOperation(state, {
            ...reference,
            ...(submission === undefined ? {} : { submission }),
          }),
        };
      }
    }

    // The storage layer is atomically idempotent, but an active-operation
    // guard below normally prevents a retry from reaching it.
    if (sessionId !== undefined && submission !== undefined) {
      const tracked = state.trackedConversationOperations[sessionId];
      if (tracked?.submission?.idempotencyKeyDigest === submission.idempotencyKeyDigest) {
        if (tracked.submission.requestFingerprint !== submission.requestFingerprint) {
          return {
            value: rejected(
              "idempotency_conflict",
              "the idempotency key was already used for a different conversation submission",
              sessionId,
            ),
          };
        }
        const existing = await request.backend.commands.readConversationOperation(tracked);
        if (existing.kind === "found") {
          return { value: projectConversationOperation(existing) };
        }
      }
    }

    const explicitResourceIds =
      request.input.edit === undefined ? request.input.attachmentResourceIds : undefined;
    let attachments: readonly AttachmentDraft[];
    if (explicitResourceIds !== undefined) {
      const resolved: AttachmentDraft[] = [];
      const seen = new Set<string>();
      const addedAt = Date.now();
      for (const rawId of explicitResourceIds) {
        const resourceId = rawId.trim();
        if (resourceId.length === 0 || seen.has(resourceId)) continue;
        seen.add(resourceId);
        const resource = await request.backend.commands.readResource({ resourceId });
        if (resource === null) {
          throw new Error("attachment resource was not found");
        }
        resolved.push(projectAttachment(resource, addedAt));
      }
      attachments = resolved;
    } else {
      attachments =
        request.input.edit === undefined ? attachmentDraftsForConversation(state, sessionId) : [];
    }
    let content = conversationContent(request.input.text, attachments);
    let conversationMode = request.input.conversationMode;
    let historyRevision: SessionHistoryRevisionRequest | undefined;
    if (request.input.edit !== undefined) {
      if (sessionId === undefined || idempotencyKey === undefined)
        throw new Error("history editing requires session and request identities");
      const edit = request.input.edit;
      let sequence: number;
      try {
        sequence = parseConversationHistoryCursor(sessionId, edit.cursor) - 1;
      } catch {
        return {
          value: rejected(
            "source_input_missing",
            "The original question is unavailable. Refresh before editing.",
            sessionId,
          ),
        };
      }
      if (sequence < 1)
        return {
          value: rejected(
            "source_input_missing",
            "The original question is unavailable. Refresh before editing.",
            sessionId,
          ),
        };
      const transcript = await request.backend.commands.readSessionTranscript({
        sessionId,
        atSequence: sequence,
        includeSuperseded: true,
      });
      const history = transcript.history;
      if (
        history === undefined ||
        history.sessionId !== sessionId ||
        history.latestTurnId === undefined ||
        projectHistoryState(history).revision !== edit.expectedHistoryRevision
      ) {
        return {
          value: rejected(
            "operation_identity_mismatch",
            "The conversation changed. Refresh before editing.",
            sessionId,
          ),
        };
      }
      const row = transcript.rows.find((row) => row.sequence === sequence);
      const reference = row === undefined ? undefined : projectQuestionReference(sessionId, row);
      if (
        reference === undefined ||
        reference.rowId !== edit.rowId ||
        reference.cursor !== edit.cursor ||
        row?.editSource === undefined
      ) {
        return {
          value: rejected(
            "source_input_missing",
            "The original question is unavailable. Refresh before editing.",
            sessionId,
          ),
        };
      }
      const trusted = row.editSource;
      const source = await request.backend.commands.readConversationOperation({
        sessionId,
        inputId: trusted.inputId,
        turnId: trusted.turnId,
        jobId: trusted.jobId,
      });
      if (
        source.kind !== "found" ||
        !source.operation.transcript.rows.some(
          (row) =>
            row.recordId === trusted.sourceMessageId &&
            row.role === "user" &&
            row.inputId === trusted.inputId,
        )
      ) {
        return {
          value: rejected(
            "source_input_missing",
            "The original question is unavailable. Refresh before editing.",
            sessionId,
          ),
        };
      }
      const original = sourceConversationContent(source, trusted.inputId);
      // Editing an existing plan must not silently restore write authority.
      if (source.operation.conversationMode === "plan") conversationMode = "plan";
      if (original === undefined)
        return {
          value: rejected(
            "source_input_missing",
            "The original question is unavailable.",
            sessionId,
          ),
        };
      content = [
        { type: "text", text: request.input.text },
        ...original.filter((part) => part.type === "resource"),
      ];
      historyRevision = {
        sourceMessageId: trusted.sourceMessageId,
        expectedLatestTurnId: history.latestTurnId,
      };
    }
    if (
      request.input.assistantId !== undefined &&
      request.input.assistantId !== null &&
      request.assistants === undefined
    )
      throw new Error("Assistant selection is unavailable on this connection");
    const selected = await request.assistants?.prepare({
      text: request.input.text,
      ...(request.input.modelEndpointId === undefined
        ? {}
        : { modelEndpointId: request.input.modelEndpointId }),
      ...(request.input.reasoningOptionId === undefined
        ? {}
        : { reasoningOptionId: request.input.reasoningOptionId }),
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(request.input.assistantId === undefined
        ? {}
        : { assistantId: request.input.assistantId }),
    });
    const modelEndpointId = request.input.modelEndpointId ?? selected?.modelEndpointId;
    const reasoningOptionId =
      request.input.reasoningOptionId ??
      (request.input.reasoningOptionId === null
        ? null
        : request.input.modelEndpointId !== undefined &&
            request.input.modelEndpointId !== selected?.modelEndpointId
          ? undefined
          : selected?.reasoningOptionId);
    const readiness = await readProviderReadiness(
      request.backend,
      modelEndpointId,
      request.documentsExtracted === true ? { documentsExtracted: true } : undefined,
    );
    if (!readiness.canRun) {
      return {
        value: rejected("provider_not_ready", providerNotReadyError(readiness).message, sessionId),
      };
    }

    const unsupported = unsupportedAttachment(attachments, readiness);
    if (unsupported !== undefined) {
      return {
        value: rejected(
          "unsupported_attachment",
          `active provider does not support ${unsupported} attachment input`,
          sessionId,
        ),
      };
    }

    if (sessionId !== undefined) {
      const active = await readTrackedOperation(request.backend, state, sessionId);
      if ((await request.backend.commands.readConversationQueue({ sessionId })).items.length > 0) {
        return {
          value: rejected(
            "operation_active",
            "wait for the queued guided follow-up before submitting another message",
            sessionId,
            active.kind === "assistant.conversation-operation.found" ? active.operation : undefined,
          ),
        };
      }
      if (
        active.kind === "assistant.conversation-operation.found" &&
        !active.operation.capabilities.terminal
      ) {
        return {
          value: rejected(
            "operation_active",
            "wait for or cancel the active conversation operation before submitting another message",
            sessionId,
            active.operation,
          ),
        };
      }
    }

    // A new conversation that already has folders starts in its reserved Session,
    // unless an isolated background caller explicitly requested a fresh session.
    const newSessionId =
      sessionId ?? (createNewSession ? undefined : state.newConversationSessionId);
    const receipt = await request.backend.commands.submitConversationOperation({
      content,
      ...(modelEndpointId === undefined ? {} : { modelEndpointId }),
      ...(reasoningOptionId === undefined ? {} : { reasoningOptionId }),
      ...(newSessionId === undefined ? {} : { sessionId: newSessionId }),
      ...(request.input.principalId === undefined
        ? {}
        : { principalId: request.input.principalId }),
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(editIdentity === undefined ? {} : editIdentity),
      ...(historyRevision === undefined ? {} : { historyRevision }),
      origin: {
        kind: "interactive",
        sourceRef: request.input.edit === undefined ? "assistant" : "assistant.edit",
        metadata: {
          ...(conversationMode === undefined ? {} : { conversationMode }),
          ...(request.input.skill ? { selectedSkill: { ...request.input.skill } } : {}),
          ...conversationAssistantMetadata(selected),
          ...(request.input.edit === undefined || submission === undefined
            ? {}
            : { requestFingerprint: submission.requestFingerprint }),
        },
      },
      intent: "normal",
    });
    const trackedNext = withTrackedConversationOperation(
      state,
      submission === undefined ? receipt : { ...receipt, submission },
      preserveSelection ? { preserveSelection: true } : undefined,
    );
    const next =
      request.input.edit === undefined && explicitResourceIds === undefined
        ? clearAttachmentDraftsForConversation(trackedNext, sessionId)
        : trackedNext;
    if (sessionId === undefined && !createNewSession) delete next.newConversationSessionId;
    return {
      value: await readSubmittedOperation(request.backend, receipt),
      next,
    };
  });
}

export async function readTrackedConversationOperation(request: {
  readonly backend: BackendShell;
  readonly workspaceReview?: import("../workspace-review.js").WorkspaceReviewPort;
  readonly state: StateCoordinator;
  readonly input: ReadTrackedConversationOperationRequest;
}): Promise<ReadTrackedConversationOperationResult> {
  const sessionId = resolveSessionId(request.state.state, request.input.sessionId);
  if (sessionId === undefined) return untracked(undefined);
  if (request.input.turnId !== undefined) {
    const queue = await request.backend.commands.readConversationQueue({
      sessionId,
      lookupTurnId: normalizeRequiredString(request.input.turnId, "turnId"),
    });
    if (!queue.lookup) throw new Error("Requested conversation execution is unavailable");
    const source = await request.backend.commands.readConversationOperation(
      { ...turnReference(queue.lookup.turn),
        ...(request.input.includeStatistics === undefined ? {} : { includeStatistics: request.input.includeStatistics }),
        ...(request.input.statisticsMode === undefined ? {} : { statisticsMode: request.input.statisticsMode }),
      },
    );
    if (source.kind !== "found") throw new Error("Requested conversation execution is unavailable");
    const result = projectConversationOperation(source);
    return {
      ...result,
      operation: await attachOperationWorkspaceChanges(
        result.operation,
        { sessionId, rows: source.operation.transcript.rows },
        request.workspaceReview,
      ),
    };
  }

  return await request.state.mutate(
    async (state) => await readTrackedOperationWithPromotion(request.backend, state, sessionId,
      { ...(request.input.includeStatistics === undefined ? {} : { includeStatistics: request.input.includeStatistics }), ...(request.input.statisticsMode === undefined ? {} : { statisticsMode: request.input.statisticsMode }) }),
  );
}

export async function cancelTrackedConversationOperation(request: {
  readonly backend: BackendShell;
  readonly state: MutableState;
  readonly input: CancelTrackedConversationOperationRequest;
}): Promise<CancelTrackedConversationOperationResult> {
  const sessionId = resolveSessionId(request.state, request.input.sessionId);
  if (sessionId === undefined) {
    return {
      kind: "assistant.conversation-operation.cancel",
      status: "untracked",
      operation: untracked(undefined),
    };
  }
  const queue = await request.backend.commands.readConversationQueue({ sessionId });
  const reference =
    queue.current === undefined
      ? request.state.trackedConversationOperations[sessionId]
      : turnReference(queue.current);
  if (reference === undefined) {
    return {
      kind: "assistant.conversation-operation.cancel",
      status: "untracked",
      operation: untracked(sessionId),
    };
  }
  if (conversationOperationId(reference) !== request.input.operationId) {
    return {
      kind: "assistant.conversation-operation.cancel",
      status: "target_changed",
      operation: await readTrackedOperation(request.backend, request.state, sessionId),
    };
  }
  const receipt = await request.backend.commands.cancelConversationOperation({
    ...reference,
    reason: normalizeRequiredString(request.input.reason, "cancel reason"),
  });
  return {
    kind: "assistant.conversation-operation.cancel",
    status: receipt.status,
    operation: await readTrackedOperation(request.backend, request.state, sessionId),
  };
}

type ResponseActionRequest = {
  readonly assistants?: import("../assistants.js").ConversationAssistantPort;
  readonly backend: BackendShell;
  readonly state: StateCoordinator;
  readonly input: RegenerateTrackedConversationOperationRequest;
};

export async function regenerateTrackedConversationOperation(request: ResponseActionRequest): Promise<RegenerateTrackedConversationOperationResult> {
  return restartTrackedConversationOperation({ ...request, mode: "regenerate" });
}

export async function continueTrackedConversationOperation(request: ResponseActionRequest): Promise<RegenerateTrackedConversationOperationResult> {
  return restartTrackedConversationOperation({ ...request, mode: "continue" });
}

async function restartTrackedConversationOperation(request: {
  readonly mode: "regenerate" | "continue";
  readonly assistants?: import("../assistants.js").ConversationAssistantPort;
  readonly backend: BackendShell;
  readonly state: StateCoordinator;
  readonly input: RegenerateTrackedConversationOperationRequest;
}): Promise<RegenerateTrackedConversationOperationResult> {
  return await request.state.mutate<RegenerateTrackedConversationOperationResult>(async (state) => {
    const sessionId = resolveSessionId(state, request.input.sessionId);
    if (sessionId === undefined) {
      return {
        value: rejected("no_session", "select a session before regenerating"),
      };
    }
    const continuing = request.mode === "continue";
    const digest = createHash("sha256")
      .update(JSON.stringify([sessionId, request.input.requestId, request.mode]))
      .digest("hex");
    const identity = {
      sessionId,
      inputId: `inp_retry_${digest}`,
      turnId: `turn_retry_${digest}`,
      jobId: `job_retry_${digest}`,
    };
    if (!request.input.requestId?.trim() || !request.input.operationId?.trim())
      throw new Error("retry requires request and operation identities");
    const queue = await request.backend.commands.readConversationQueue({
      sessionId,
      lookupTurnId: identity.turnId,
    });
    if (queue.lookup !== undefined) {
      if (
        queue.lookup.input.origin?.metadata?.operationId !== request.input.operationId ||
        queue.lookup.input.principalId !== (request.input.principalId ?? "wanex-app-user")
      ) {
        return {
          value: rejected("idempotency_conflict", "retry request identity was reused", sessionId),
        };
      }
      const replay = await readTrackedOperation(request.backend, state, sessionId);
      if (replay.kind !== "assistant.conversation-operation.found")
        throw new Error("admitted retry is not readable");
      return { value: replay };
    }
    const reference =
      queue.current === undefined
        ? state.trackedConversationOperations[sessionId]
        : turnReference(queue.current);
    if (reference === undefined) {
      return {
        value: rejected(
          "operation_not_found",
          "no tracked conversation operation exists for this session",
          sessionId,
        ),
      };
    }
    if (conversationOperationId(reference) !== request.input.operationId) {
      return {
        value: rejected(
          "operation_identity_mismatch",
          "This response is no longer the latest response. Refresh before retrying.",
          sessionId,
        ),
      };
    }
    if (queue.items.length > 0) {
      const active = await readTrackedOperation(request.backend, state, sessionId);
      return {
        value: rejected(
          "operation_not_terminal",
          "wait for the queued guided follow-up before regenerating",
          sessionId,
          active.kind === "assistant.conversation-operation.found" ? active.operation : undefined,
        ),
      };
    }
    const source = await request.backend.commands.readConversationOperation(reference);
    if (source.kind === "missing") {
      return {
        value: rejected(
          "operation_not_found",
          "the tracked conversation operation no longer exists",
          sessionId,
        ),
      };
    }
    const projected = projectConversationOperation(source);
    if (!projected.operation.capabilities.terminal) {
      return {
        value: rejected(
          "operation_not_terminal",
          "only a terminal conversation operation can be regenerated",
          sessionId,
          projected.operation,
        ),
      };
    }
    if (continuing ? !projected.operation.capabilities.continuable : !projected.operation.capabilities.regeneratable) {
      return {
        value: rejected(
          "operation_not_terminal",
          "This response may have changed files or external systems. Send a new instruction to continue safely.",
          sessionId,
          projected.operation,
        ),
      };
    }
    const sourceContent = continuing
      ? [{ type: "text" as const, id: `part_continue_${digest}`, visibility: "internal" as const,
          text: "Continue the unfinished task using the conversation and completed tool results. Do not restart the task or repeat completed effects. Check current state before uncertain modifications, finish the remaining work, and provide the answer." }]
      : sourceConversationContent(source, reference.inputId);
    if (sourceContent === undefined || sourceContent.length === 0) {
      return {
        value: rejected(
          "source_input_missing",
          "the canonical source user input is unavailable",
          sessionId,
          projected.operation,
        ),
      };
    }
    const assistant = await prepareConversationAssistant(
      request.assistants,
      sessionId,
      sourceContent
        .flatMap((part) => part.type === "text" ? [part.text] : [])
        .join("\n"),
      reference.turnId,
    );
    const readiness = await readProviderReadiness(request.backend, assistant.model.modelEndpointId);
    if (!readiness.canRun) {
      return {
        value: rejected(
          "provider_not_ready",
          providerNotReadyError(readiness).message,
          sessionId,
          projected.operation,
        ),
      };
    }
    const receipt = await request.backend.commands.submitConversationOperation({
      content: sourceContent,
      ...assistant.model,
      ...identity,
      idempotencyKey: `assistant.retry:${digest}`,
      ...(request.input.principalId === undefined
        ? {}
        : { principalId: request.input.principalId }),
      ...(continuing ? { expectedTurnId: reference.turnId } : { regeneratesTurnId: reference.turnId }),
      origin: {
        kind: "interactive",
        sourceRef: continuing ? "assistant.continue" : "assistant.regenerate",
        metadata: { ...assistant.metadata, ...(continuing ? { continuesTurnId: reference.turnId } : {}), ...(source.operation.conversationMode === "plan" ? { conversationMode: "plan" } : {}), operationId: conversationOperationId(reference) },
      },
      intent: "normal",
    });
    return {
      value: await readSubmittedOperation(request.backend, receipt),
      next: withTrackedConversationOperation(state, receipt),
    };
  });
}

export async function continueCapabilityRequest(request: {
  readonly assistants?: import("../assistants.js").ConversationAssistantPort;
  readonly backend: BackendShell;
  readonly state: StateCoordinator;
  readonly input: ContinueCapabilityRequestRequest;
}): Promise<ContinueCapabilityRequestResult> {
  return await request.state.mutate<ContinueCapabilityRequestResult>(async (state) => {
    const sessionId = resolveSessionId(state, request.input.sessionId);
    if (sessionId === undefined) {
      return {
        value: rejected("no_session", "select a session before continuing capability setup"),
      };
    }
    const queue = await request.backend.commands.readConversationQueue({ sessionId });
    const reference =
      queue.current === undefined
        ? state.trackedConversationOperations[sessionId]
        : turnReference(queue.current);
    if (reference === undefined) {
      return {
        value: rejected(
          "operation_not_found",
          "no tracked conversation operation exists for this session",
          sessionId,
        ),
      };
    }
    if (conversationOperationId(reference) !== request.input.operationId) {
      return {
        value: rejected(
          "operation_identity_mismatch",
          "the capability request operation is no longer current",
          sessionId,
        ),
      };
    }
    if (queue.items.length > 0) {
      return {
        value: rejected(
          "operation_not_terminal",
          "wait for the queued guided follow-up before continuing capability setup",
          sessionId,
        ),
      };
    }
    const source = await request.backend.commands.readConversationOperation(reference);
    if (source.kind === "missing") {
      return {
        value: rejected(
          "operation_not_found",
          "the capability request operation no longer exists",
          sessionId,
        ),
      };
    }
    const projected = projectConversationOperation(source);
    if (source.operation.state !== "succeeded") {
      return {
        value: rejected(
          "operation_not_terminal",
          "capability continuation requires a succeeded source operation",
          sessionId,
          projected.operation,
        ),
      };
    }
    const interaction = projected.operation.transcript.rows
      .flatMap((row) => row.capabilityRequests)
      .find((item) => item.operation === request.input.operation);
    if (interaction === undefined || !interaction.setupRequired) {
      return {
        value: rejected(
          "capability_request_not_found",
          "the source operation does not contain the requested setup interaction",
          sessionId,
          projected.operation,
        ),
      };
    }
    const readiness = await Promise.all(
      interaction.requirements.map(
        async (item) =>
          await request.backend.commands.readModelCapabilityReadiness({
            requirement: item.requirement,
          }),
      ),
    );
    if (readiness.some((item) => item.status !== "ready")) {
      return {
        value: rejected(
          "capability_not_ready",
          `model capability is still not ready: ${request.input.operation}`,
          sessionId,
          projected.operation,
        ),
      };
    }
    const sourceContent = sourceConversationContent(source, reference.inputId);
    if (sourceContent === undefined || sourceContent.length === 0) {
      return {
        value: rejected(
          "source_input_missing",
          "the canonical source user input is unavailable",
          sessionId,
          projected.operation,
        ),
      };
    }
    const assistant = await prepareConversationAssistant(
      request.assistants,
      sessionId,
      sourceContent
        .flatMap((part) => part.type === "text" ? [part.text] : [])
        .join("\n"),
      reference.turnId,
    );
    const providerReadiness = await readProviderReadiness(
      request.backend,
      assistant.model.modelEndpointId,
    );
    if (!providerReadiness.canRun) {
      return {
        value: rejected(
          "provider_not_ready",
          providerNotReadyError(providerReadiness).message,
          sessionId,
          projected.operation,
        ),
      };
    }
    const receipt = await request.backend.commands.submitConversationOperation({
      content: sourceContent,
      sessionId,
      ...assistant.model,
      ...(request.input.principalId === undefined
        ? {}
        : { principalId: request.input.principalId }),
      regeneratesTurnId: reference.turnId,
      origin: {
        kind: "interactive",
        sourceRef: "assistant.capability-continuation",
        metadata: {
          ...assistant.metadata,
          operationId: conversationOperationId(reference),
          capability: request.input.operation,
          ...(source.operation.conversationMode === "plan" ? { conversationMode: "plan" } : {}),
        },
      },
      intent: "normal",
    });
    return {
      value: await readSubmittedOperation(request.backend, receipt),
      next: withTrackedConversationOperation(state, receipt),
    };
  });
}

export function conversationContent(
  text: string,
  attachments: readonly AttachmentDraft[],
): UserMessageInputPart[] {
  if (typeof text !== "string") {
    throw new Error("conversation text must be a string");
  }
  const content: UserMessageInputPart[] = [];
  if (text.trim().length > 0) content.push({ type: "text", text });
  content.push(
    ...attachments.map((attachment) => ({
      type: "resource" as const,
      resourceId: attachment.resourceId,
    })),
  );
  if (content.length === 0) {
    throw new Error("conversation requires text or an attachment");
  }
  return content;
}

export function unsupportedAttachment(
  attachments: readonly AttachmentDraft[],
  readiness: Awaited<ReturnType<typeof readProviderReadiness>>,
): string | undefined {
  const supported = new Set<string>(readiness.activeEndpoint?.model.inputModalities ?? []);
  if (readiness.imagesDescribed === true) supported.add("image");
  if (readiness.documentsExtracted === true) supported.add("document");
  return attachments.map(attachmentModality).find((modality) => !supported.has(modality));
}

function attachmentModality(attachment: AttachmentDraft): "image" | "audio" | "video" | "document" {
  if (attachment.resourceKind === "image") return "image";
  if (attachment.resourceKind === "audio") return "audio";
  if (attachment.resourceKind === "video") return "video";
  return "document";
}
