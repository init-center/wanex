import type { ConversationHistoryRow } from "../../application/model.js";

export type ResponsePart = ConversationHistoryRow["parts"][number];
export interface ResponseGroup {
  readonly kind: "response";
  readonly key: string;
  readonly rows: readonly ConversationHistoryRow[];
  readonly process?: NonNullable<ConversationHistoryRow["process"]>;
}
export type TimelineUnit = ResponseGroup | { readonly kind: "row"; readonly row: ConversationHistoryRow };

export function isContextRow(row: ConversationHistoryRow): boolean {
  return row.role === "system" && row.parts.length > 0 && row.parts.every(part => part.type === "context_compaction");
}

export function isProcessPart(part: ResponsePart): boolean {
  return part.type === "reasoning" || part.type === "tool" || part.type === "context_compaction" ||
    (part.type === "text" && part.outputPhase === "commentary");
}

// User guidance is a chronological boundary, even when it belongs to the same turn.
export function groupResponses(rows: readonly ConversationHistoryRow[], currentIds: ReadonlySet<string>, operationId?: string): readonly TimelineUnit[] {
  const units: TimelineUnit[] = [];
  let anchor = "head";
  let previousIdentity: string | undefined;
  let segment = 0;
  for (const row of rows) {
    const contextActivity = row.process !== undefined && isContextRow(row);
    if (row.role !== "assistant" && row.role !== "tool" && !contextActivity) {
      units.push({ kind: "row", row });
      anchor = row.id;
      previousIdentity = undefined;
      segment = 0;
      continue;
    }
    const processKey = (currentIds.has(row.id) ? operationId : undefined) ?? row.process?.key ?? row.id;
    const prior = units.at(-1);
    const priorGroup = prior?.kind === "response" && previousIdentity === processKey ? prior : undefined;
    // A materialized question is stable after the tracked operation changes.
    const key = priorGroup?.key ?? (anchor === "head" ? `${processKey}:head:${segment++}` : `response:${anchor}:${segment++}`);
    const process = row.process?.finishedAt !== undefined ? row.process : priorGroup?.process ?? row.process;
    const group: ResponseGroup = { kind: "response", key, rows: [...(priorGroup?.rows ?? []), row],
      ...(process === undefined ? {} : { process }) };
    if (priorGroup === undefined) units.push(group); else units[units.length - 1] = group;
    previousIdentity = processKey;
  }
  return units;
}
