import { createHash } from "node:crypto";
import type { BackendSessionTranscriptReadModel } from "@wanex/assistant/backend";
import type { SessionHistorySnapshot } from "@wanex/protocol";
import type {
  ConversationForkProvenance,
  ConversationForkReference,
  ConversationHistoryState,
  ConversationQuestionReference,
} from "./model.js";
import { conversationHistoryCursor, conversationHistoryRowId } from "./history-row.js";

const UNSETTLED_PROCESS_STATES = new Set([
  "queued",
  "running",
  "waiting",
  "cancel_requested",
  "recovery_required",
]);

export function projectQuestionReference(
  sessionId: string,
  row: BackendSessionTranscriptReadModel["rows"][number],
): ConversationQuestionReference | undefined {
  if (row.kind !== "message" || row.role !== "user" || row.superseded || row.editSource === undefined ||
      row.sessionId !== sessionId || row.sequence === undefined || !Number.isSafeInteger(row.sequence) ||
      row.sequence < 1 || row.sequence >= Number.MAX_SAFE_INTEGER) return undefined;
  return { rowId: conversationHistoryRowId(sessionId, row), cursor: conversationHistoryCursor(sessionId, row.sequence + 1) };
}

export function projectForkReference(
  sessionId: string,
  row: BackendSessionTranscriptReadModel["rows"][number],
): ConversationForkReference | undefined {
  if (
    row.kind !== "message" ||
    row.role !== "assistant" ||
    row.superseded ||
    row.status !== "completed" ||
    row.sessionId !== sessionId ||
    row.sequence === undefined ||
    !Number.isSafeInteger(row.sequence) ||
    row.sequence < 1 ||
    row.sequence >= Number.MAX_SAFE_INTEGER ||
    (row.process !== undefined && UNSETTLED_PROCESS_STATES.has(row.process.state)) ||
    row.parts.some((part) => part.type === "tool_call")
  ) {
    return undefined;
  }
  return {
    rowId: conversationHistoryRowId(sessionId, row),
    cursor: conversationHistoryCursor(sessionId, row.sequence + 1),
  };
}

export function projectForkProvenance(
  fork: NonNullable<SessionHistorySnapshot["fork"]>,
): ConversationForkProvenance {
  const siblings = fork.siblings?.map((sibling) => ({
    sessionId: sibling.sessionId,
    ...(sibling.title === undefined ? {} : { title: sibling.title }),
    status: sibling.status,
    createdAt: sibling.createdAt,
  }));
  return {
    sourceSessionId: fork.sourceSessionId,
    ...(fork.sourceSessionTitle === undefined ? {} : { sourceSessionTitle: fork.sourceSessionTitle }),
    ...(fork.sourceSessionStatus === undefined ? {} : { sourceSessionStatus: fork.sourceSessionStatus }),
    sourceDeleted: fork.sourceDeleted,
    forkedMessageCount: fork.forkedMessageCount,
    forkedAt: fork.forkedAt,
    ...(siblings === undefined || siblings.length === 0 ? {} : { siblings }),
  };
}

export function projectHistoryState(history: SessionHistorySnapshot): ConversationHistoryState {
  return {
    ...(history.latestTurnId === undefined ? {} : {
      revision: digest("head", [history.sessionId, history.latestTurnId, history.revisions.map(item => item.id)]),
    }),
    revisions: history.revisions.map(item => ({ id: digest("revision", [history.sessionId, item.id]) })),
    ...(history.fork === undefined ? {} : { fork: projectForkProvenance(history.fork) }),
  };
}

function digest(kind: string, evidence: readonly unknown[]): string {
  return `assistant_history_${kind}_${createHash("sha256").update(JSON.stringify(evidence)).digest("hex")}`;
}
