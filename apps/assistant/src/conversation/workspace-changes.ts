import type { BackendSessionTranscriptReadModel } from "@wanex/assistant/backend";
import { conversationHistoryRowId } from "./history-row.js";
import type {
  ConversationHistoryReadModel,
  ConversationHistoryRow,
  ConversationOperationReadModel,
} from "./model.js";
import {
  WORKSPACE_CHANGE_LIMITS,
  type WorkspaceChangeSummary,
  type WorkspaceChangeToolCall,
  type WorkspaceReviewPort,
} from "../workspace-review.js";

const MAX_TOOL_CALLS_PER_PAGE = WORKSPACE_CHANGE_LIMITS.toolCallsPerPage;

/**
 * Attach change summaries to the already projected conversation rows.
 * The Host remains the authority: this function only supplies exact transcript
 * coordinates and projects opaque summaries back onto their source row.
 */
export async function attachWorkspaceChanges(
  history: ConversationHistoryReadModel,
  transcript: BackendSessionTranscriptReadModel,
  port: WorkspaceReviewPort | undefined,
): Promise<ConversationHistoryReadModel> {
  const changesByRow = await readChangesByRow(transcript, port);
  if (changesByRow.size === 0) return history;
  return {
    ...history,
    rows: history.rows.map((row) => {
      const changes = changesByRow.get(row.id);
      return changes === undefined ? row : withWorkspaceChanges(row, changes);
    }),
  };
}

/** Exact operation reads use only that Turn's bounded, durable Tool coordinates. */
export async function attachOperationWorkspaceChanges(
  operation: ConversationOperationReadModel,
  transcript: ChangeTranscript,
  port: WorkspaceReviewPort | undefined,
): Promise<ConversationOperationReadModel> {
  const changesByRow = await readChangesByRow(transcript, port);
  if (changesByRow.size === 0) return operation;
  return {
    ...operation,
    transcript: {
      ...operation.transcript,
      rows: operation.transcript.rows.map((row) => {
        const workspaceChanges = changesByRow.get(row.key);
        return workspaceChanges === undefined ? row : { ...row, workspaceChanges };
      }),
    },
  };
}

type ChangeTranscript = {
  readonly sessionId: string;
  readonly rows: readonly {
    readonly id: string;
    readonly role: string;
    readonly turnId?: string;
    readonly recordId?: string;
    readonly inputId?: string;
    readonly parts: BackendSessionTranscriptReadModel["rows"][number]["parts"];
  }[];
};
async function readChangesByRow(
  transcript: ChangeTranscript,
  port: WorkspaceReviewPort | undefined,
): Promise<Map<string, WorkspaceChangeSummary[]>> {
  const changesByRow = new Map<string, WorkspaceChangeSummary[]>();
  if (port === undefined) return changesByRow;
  const toolCalls: WorkspaceChangeToolCall[] = [];
  for (const row of transcript.rows) {
    if (row.role !== "assistant" || row.turnId === undefined || row.recordId === undefined)
      continue;
    for (const part of row.parts) {
      if (part.type !== "tool_call") continue;
      if (toolCalls.length === MAX_TOOL_CALLS_PER_PAGE) break;
      toolCalls.push({
        key: workspaceChangeToolCallKey(row.id, part.toolCallId),
        turnId: row.turnId,
        sourceMessageId: row.recordId,
        toolCallId: part.toolCallId,
        toolName: part.toolName,
      });
    }
    if (toolCalls.length === MAX_TOOL_CALLS_PER_PAGE) break;
  }
  if (toolCalls.length === 0) return changesByRow;

  const entries = await port.listChanges({
    sessionId: transcript.sessionId,
    toolCalls,
  });
  if (entries.length === 0) return changesByRow;

  const toolCallRows = new Map(
    transcript.rows.map((row) => [
      workspaceChangeToolCallKey(row.id, ""),
      conversationHistoryRowId(transcript.sessionId, row),
    ]),
  );
  const rowIdByToolKey = new Map(
    toolCalls.map((toolCall) => {
      const separator = toolCall.key.lastIndexOf("\u0000");
      const sourceRowId = separator < 0 ? "" : toolCall.key.slice(0, separator);
      return [toolCall.key, toolCallRows.get(workspaceChangeToolCallKey(sourceRowId, ""))] as const;
    }),
  );

  for (const entry of entries) {
    if (entry.changes.length === 0) continue;
    const rowId = rowIdByToolKey.get(entry.key);
    if (rowId === undefined) continue;
    const current = changesByRow.get(rowId) ?? [];
    current.push(...entry.changes);
    changesByRow.set(rowId, current);
  }
  return changesByRow;
}

function withWorkspaceChanges(
  row: ConversationHistoryRow,
  changes: readonly WorkspaceChangeSummary[],
): ConversationHistoryRow {
  return {
    ...row,
    ...(changes.length === 0 ? {} : { workspaceChanges: changes }),
  };
}

function workspaceChangeToolCallKey(rowId: string, toolCallId: string): string {
  return `${rowId}\u0000${toolCallId}`;
}
