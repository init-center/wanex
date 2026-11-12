import type { WorkspaceChangeSummary } from "@wanex/assistant";
import type { ConversationHistoryRow } from "../../application/model.js";

export interface WorkspaceChangeGroup {
  readonly groupRef: string;
  readonly rowId: string;
  readonly changes: readonly WorkspaceChangeSummary[];
}
/** Groups display entries only. Transactions, review, and undo retain their exact references. */
export function groupWorkspaceChanges(rows: readonly ConversationHistoryRow[]): WorkspaceChangeGroup[] {
  const latest = new Map<string, { rowId: string; index: number; change: WorkspaceChangeSummary }>();
  rows.forEach((row, index) => {
    if (row.superseded || (row.role !== "assistant" && row.role !== "tool")) return;
    for (const change of row.workspaceChanges ?? []) latest.set(change.changeRef, { rowId: row.id, index, change });
  });
  const groups = new Map<string, { rowId: string; changes: Map<string, WorkspaceChangeSummary> }>();
  for (const { rowId, change } of [...latest.values()].sort((a, b) => a.index - b.index)) {
    if (!change.groupRef || (change.changeKind !== "direct" && change.changeKind !== "observed") || change.incomplete ||
        (change.status !== "applied" && change.status !== "undone" && change.status !== "observed")) continue;
    const group = groups.get(change.groupRef) ?? { rowId, changes: new Map() };
    group.rowId = rowId;
    group.changes.set(change.changeRef, change);
    groups.set(change.groupRef, group);
  }
  return [...groups].map(([groupRef, { rowId, changes }]) => ({
    groupRef, rowId, changes: [...changes.values()].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0)),
  }));
}
export function groupFilePaths(group: WorkspaceChangeGroup): string[] {
  const observed = group.changes.filter(change => change.changeKind === "observed");
  return [...new Set((observed.length ? observed : group.changes).flatMap(change => change.files.map(file => file.path)))];
}
export function groupHasCompleteFiles(group: WorkspaceChangeGroup): boolean {
  return group.changes.every(change => change.files.length === change.totalFileCount && !change.observationPartial);
}
