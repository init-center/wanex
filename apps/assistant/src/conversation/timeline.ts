import type { BackendSessionTranscriptPart } from "@wanex/assistant/backend";
import {
  TOOL_ACTIVITY_PRESENTATION_LIMITS,
  type ToolActivityEvidence,
  type ToolActivityPresentation,
  type ToolActivityPresentationDetail,
} from "@wanex/protocol";
import { conversationPartKey } from "./history-row.js";
import { projectConversationToolExecutionState } from "./tool-state.js";
import type {
  ConversationPresentationPart,
} from "./model.js";

interface ConversationTimelineSourceRow {
  readonly id: string;
  readonly recordId?: string;
  readonly turnId?: string;
  readonly process?: { readonly state: string };
  readonly parts: readonly BackendSessionTranscriptPart[];
}

interface CorrelatedToolCall {
  readonly name: string;
}

interface CorrelatedToolResult {
  readonly failed: boolean;
}

export function projectConversationTimelineParts(
  sessionId: string,
  rows: readonly ConversationTimelineSourceRow[],
  operation?: { readonly turnId: string; readonly state: string },
): readonly (readonly ConversationPresentationPart[])[] {
  const calls = correlatedToolCalls(rows);
  const results = correlatedToolResults(rows);

  return rows.map((row) =>
    row.parts.flatMap<ConversationPresentationPart>((part, partIndex) => {
      const key = conversationPartKey(sessionId, row.id, partIndex);
      switch (part.type) {
        case "context_compaction":
          return [{ key, type: "context_compaction", occurredAt: part.occurredAt }];
        case "text":
          return [{ key, type: "text" as const, text: part.text,
            ...(part.outputPhase === undefined ? {} : { outputPhase: part.outputPhase }) }];
        case "reasoning":
          return part.hidden || part.text === undefined
            ? []
            : [{ key, type: "reasoning" as const, text: part.text }];
        case "tool_call": {
          const correlationKey = toolCorrelationKey(row, part.toolCallId);
          const result = results.get(correlationKey);
          const state = part.executionState === undefined
            ? result === undefined ? "running" : result.failed ? "failed" : "succeeded"
            : projectConversationToolExecutionState(
              part.executionState,
              row.process?.state ?? (row.turnId === operation?.turnId ? operation?.state : undefined),
            );
          return [
            {
              key,
              type: "tool" as const,
              name: part.toolName,
              state,
              ...(row.turnId === undefined || row.recordId === undefined ? {} : { detailRef: Buffer.from(JSON.stringify({ sessionId, turnId: row.turnId, sourceMessageId: row.recordId, toolCallId: part.toolCallId, toolName: part.toolName })).toString("base64url") }),
              ...(part.activity === undefined
                ? {}
                : {
                    presentation: projectToolActivityPresentation(part.activity),
                  }),
            },
          ];
        }
        case "tool_result": {
          const correlationKey = toolCorrelationKey(row, part.toolCallId);
          if (calls.has(correlationKey)) {
            return [];
          }
          return [
            {
              key,
              type: "tool" as const,
              name: "Tool",
              state: part.isError
                ? ("failed" as const)
                : ("succeeded" as const),
            },
          ];
        }
        case "resource":
          return [
            {
              key,
              type: "resource" as const,
              resourceId: part.resourceId,
              sha256: part.sha256,
              sizeBytes: part.sizeBytes,
              kind: part.kind,
              ...(part.origin === undefined ? {} : { origin: part.origin }),
              ...(part.label === undefined ? {} : { label: part.label }),
        ...(part.sourceToolName === undefined ? {} : { sourceToolName: part.sourceToolName }),
              ...(part.mediaType === undefined
                ? {}
                : { mediaType: part.mediaType }),
            },
          ];
        case "capability_request":
        case "hidden":
          return [];
      }
    }),
  );
}

function correlatedToolCalls(
  rows: readonly ConversationTimelineSourceRow[],
): ReadonlyMap<string, CorrelatedToolCall> {
  const calls = new Map<string, CorrelatedToolCall>();
  const ambiguous = new Set<string>();
  for (const row of rows) {
    for (const part of row.parts) {
      if (part.type !== "tool_call") continue;
      const key = toolCorrelationKey(row, part.toolCallId);
      const current = calls.get(key);
      if (current !== undefined && current.name !== part.toolName) {
        calls.delete(key);
        ambiguous.add(key);
      } else if (!ambiguous.has(key)) {
        calls.set(key, { name: part.toolName });
      }
    }
  }
  return calls;
}

function correlatedToolResults(
  rows: readonly ConversationTimelineSourceRow[],
): ReadonlyMap<string, CorrelatedToolResult> {
  const results = new Map<string, CorrelatedToolResult>();
  for (const row of rows) {
    for (const part of row.parts) {
      if (part.type !== "tool_result") continue;
      const key = toolCorrelationKey(row, part.toolCallId);
      const current = results.get(key);
      results.set(key, { failed: part.isError || current?.failed === true });
    }
  }
  return results;
}

function toolCorrelationKey(
  row: ConversationTimelineSourceRow,
  toolCallId: string,
): string {
  return `${row.turnId ?? `row:${row.id}`}\u0000${toolCallId}`;
}

function projectToolActivityPresentation(
  activity: ToolActivityEvidence,
): ToolActivityPresentation {
  const current = activity.result ?? activity.call;
  const details = activity.result === undefined
    ? (activity.call.details ?? [])
    : mergeToolActivityDetails(
        activity.call.details ?? [],
        activity.result.details ?? [],
      );
  return {
    summary: current.summary,
    ...(current.action ?? activity.call.action ? { action: current.action ?? activity.call.action } : {}),
    ...(current.targets ?? activity.call.targets ? { targets: current.targets ?? activity.call.targets } : {}),
    ...(details.length === 0 ? {} : { details }),
  };
}

function mergeToolActivityDetails(
  call: readonly ToolActivityPresentationDetail[],
  result: readonly ToolActivityPresentationDetail[],
): readonly ToolActivityPresentationDetail[] {
  // Details are ordered evidence rows, not a label-keyed object. In particular,
  // two roots may legitimately report the same relative file name.
  const labels = new Set(result.map(detail => detail.label));
  const retainedResult = result.slice(0, TOOL_ACTIVITY_PRESENTATION_LIMITS.details);
  const retainedCall = call.filter(detail => !labels.has(detail.label))
    .slice(0, TOOL_ACTIVITY_PRESENTATION_LIMITS.details - retainedResult.length);
  return [...retainedCall, ...retainedResult];
}
