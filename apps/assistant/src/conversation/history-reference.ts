import { createHash } from "node:crypto";
import type { BackendSessionTranscriptReadModel } from "@wanex/assistant/backend";
import type { SessionHistorySnapshot } from "@wanex/protocol";
import type { ConversationHistoryState, ConversationQuestionReference } from "./model.js";
import { conversationHistoryCursor, conversationHistoryRowId } from "./history-row.js";

export function projectQuestionReference(
  sessionId: string,
  row: BackendSessionTranscriptReadModel["rows"][number],
): ConversationQuestionReference | undefined {
  if (row.kind !== "message" || row.role !== "user" || row.superseded || row.editSource === undefined ||
      row.sessionId !== sessionId || row.sequence === undefined || !Number.isSafeInteger(row.sequence) ||
      row.sequence < 1 || row.sequence >= Number.MAX_SAFE_INTEGER) return undefined;
  return { rowId: conversationHistoryRowId(sessionId, row), cursor: conversationHistoryCursor(sessionId, row.sequence + 1) };
}

export function projectHistoryState(history: SessionHistorySnapshot): ConversationHistoryState {
  return {
    ...(history.latestTurnId === undefined ? {} : {
      revision: digest("head", [history.sessionId, history.latestTurnId, history.revisions.map(item => item.id)]),
    }),
    revisions: history.revisions.map(item => ({ id: digest("revision", [history.sessionId, item.id]) })),
  };
}

function digest(kind: string, evidence: readonly unknown[]): string {
  return `assistant_history_${kind}_${createHash("sha256").update(JSON.stringify(evidence)).digest("hex")}`;
}
