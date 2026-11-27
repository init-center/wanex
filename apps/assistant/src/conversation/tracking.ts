import type {
  UserMessageInputPart,
  SessionTurnQueueItem,
  SessionTurnRecord,
  SessionTurnQueueSnapshot,
} from "@wanex/protocol";
import type {
  BackendConversationOperationReadResult,
  BackendConversationOperationReceipt,
  BackendShell,
} from "@wanex/assistant/backend";
import { projectProviderReadiness } from "../provider/readiness.js";
import { copyState, type MutableState } from "../state/assistant.js";
import type {
  ConversationOperationFoundResult,
  ConversationOperationReadModel,
  ConversationOperationRejectedResult,
  QueuedMessageReadModel,
  ReadTrackedConversationOperationResult,
  TrustedConversationOperationReference,
} from "./model.js";
import { conversationOperationId, projectConversationOperation } from "./projection.js";

const terminalStates = new Set(["succeeded", "failed", "cancelled", "interrupted"]);
const cancellableStates = new Set(["queued", "running", "waiting"]);

export function sourceConversationContent(
  source: Extract<BackendConversationOperationReadResult, { readonly kind: "found" }>,
  inputId: string,
): UserMessageInputPart[] | undefined {
  const sourceRow = source.operation.transcript.rows.find(
    (row) => row.role === "user" && row.inputId === inputId,
  );
  return sourceRow?.parts.reduce<UserMessageInputPart[]>((parts, part) => {
    if (part.type === "text") {
      parts.push({ type: "text", text: part.text });
    } else if (part.type === "resource") {
      parts.push({ type: "resource", resourceId: part.resourceId });
    }
    return parts;
  }, []);
}

export async function readTrackedOperation(
  backend: BackendShell,
  state: MutableState,
  sessionId: string,
  snapshot?: SessionTurnQueueSnapshot,
  readOptions: { readonly includeStatistics?: boolean; readonly statisticsMode?: "cached" } = {},
): Promise<ReadTrackedConversationOperationResult> {
  const queue = snapshot ?? (await backend.commands.readConversationQueue({ sessionId }));
  const reference =
    queue.current === undefined
      ? state.trackedConversationOperations[sessionId]
      : turnReference(queue.current);
  if (reference === undefined) return untracked(sessionId);
  const source = await backend.commands.readConversationOperation({ ...reference, ...readOptions });
  if (source.kind === "missing") {
    return {
      kind: "assistant.conversation-operation.missing",
      sessionId,
      operationId: conversationOperationId(reference),
      message: "the tracked conversation operation no longer exists",
    };
  }
  const queuedIds = new Set(queue.items.map((item) => item.input.id));
  const projected = projectConversationOperation({
    ...source,
    operation: {
      ...source.operation,
      transcript: {
        ...source.operation.transcript,
        rows: source.operation.transcript.rows.filter(
          (row) => row.role !== "user" || row.inputId === undefined || !queuedIds.has(row.inputId),
        ),
      },
    },
  });
  return {
    ...projected,
    queuedMessages: queue.items.map((item) =>
      projectQueueItem(item, projected.operation.capabilities.steerable),
    ),
  };
}

export async function readTrackedOperationWithPromotion(
  backend: BackendShell,
  state: MutableState,
  sessionId: string,
  readOptions: { readonly includeStatistics?: boolean; readonly statisticsMode?: "cached" } = {},
): Promise<{
  readonly value: ReadTrackedConversationOperationResult;
  readonly next?: MutableState;
}> {
  const queue = await backend.commands.readConversationQueue({ sessionId });
  let next: MutableState | undefined;
  if (queue.current !== undefined) {
    const reference = turnReference(queue.current);
    if (
      conversationOperationId(reference) !==
        conversationOperationId(state.trackedConversationOperations[sessionId] ?? reference) ||
      state.trackedConversationOperations[sessionId] === undefined
    ) {
      next = copyState(state);
      next.trackedConversationOperations[sessionId] = reference;
    }
  }
  return {
    value: await readTrackedOperation(backend, next ?? state, sessionId, queue, readOptions),
    ...(next === undefined ? {} : { next }),
  };
}

export function turnReference(turn: SessionTurnRecord): TrustedConversationOperationReference {
  return {
    sessionId: turn.sessionId,
    inputId: turn.primaryInputId,
    turnId: turn.id,
    jobId: turn.jobId,
  };
}

function projectQueueItem(item: SessionTurnQueueItem, steerable: boolean): QueuedMessageReadModel {
  const attachmentCount = item.input.content.filter((part) => part.type !== "text").length;
  return {
    kind: "assistant.conversation-queue.item",
    operationId: conversationOperationId(turnReference(item.turn)),
    sessionId: item.turn.sessionId,
    state: "queued",
    text: item.input.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n"),
    revision: item.revision,
    mutable: item.mutable,
    canSteer: item.mutable && attachmentCount === 0 && steerable,
    attachmentCount,
    createdAt: item.turn.createdAt,
    updatedAt: item.input.updatedAt,
  };
}

export async function readSubmittedOperation(
  backend: BackendShell,
  receipt: BackendConversationOperationReceipt,
): Promise<ConversationOperationFoundResult> {
  const source = await backend.commands.readConversationOperation(receipt);
  if (source.kind === "found") return projectConversationOperation(source);
  const terminal = terminalStates.has(receipt.state);
  return {
    kind: "assistant.conversation-operation.found",
    operation: {
      kind: "assistant.conversation-operation",
      operationId: conversationOperationId(receipt),
      sessionId: receipt.sessionId,
      state: receipt.state,
      createdAt: receipt.submittedAt,
      updatedAt: receipt.submittedAt,
      transcript: { rows: [], totalRows: 0, truncated: false },
      capabilities: {
        cancellable: cancellableStates.has(receipt.state),
        regeneratable: false,
        continuable: false,
        steerable: false,
        terminal,
      },
    },
  };
}

export async function readProviderReadiness(
  backend: { readonly commands: Pick<BackendShell["commands"], "listModelEndpoints"> },
  modelEndpointId?: string,
  options?: { readonly documentsExtracted?: boolean },
) {
  const endpoints = await backend.commands.listModelEndpoints();
  return projectProviderReadiness(
    modelEndpointId === undefined ? endpoints : { ...endpoints, activeEndpointId: modelEndpointId },
    options,
  );
}

export function untracked(sessionId: string | undefined): ReadTrackedConversationOperationResult {
  return {
    kind: "assistant.conversation-operation.untracked",
    ...(sessionId === undefined ? {} : { sessionId }),
    message:
      sessionId === undefined
        ? "select a session before reading its conversation operation"
        : "no conversation operation is tracked for this session",
  };
}

export function rejected(
  reason: ConversationOperationRejectedResult["reason"],
  message: string,
  sessionId?: string,
  operation?: ConversationOperationReadModel,
): ConversationOperationRejectedResult {
  return {
    kind: "assistant.conversation-operation.rejected",
    reason,
    message,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(operation === undefined ? {} : { operation }),
  };
}

export function normalizeRequiredString(value: string, name: string): string {
  if (value.trim().length === 0) {
    throw new Error(`${name} must not be empty`);
  }
  return value;
}
