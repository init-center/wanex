import { groupWorkspaceChanges, type WorkspaceChangeGroup } from "../conversation/workspace-change-groups.js";
import { createContext, useContext } from "react";
import type { WorkspaceChangeSummary } from "@wanex/assistant";
import type { Snapshot } from "../../application/model.js";
import type { ResourcePresentation } from "./card.js";

export type ResultEntry =
  | { readonly key: string; readonly sessionId: string; readonly resource: ResourcePresentation }
  | { readonly key: string; readonly sessionId: string; readonly changeGroup: WorkspaceChangeGroup }
  | { readonly key: string; readonly sessionId: string; readonly change: WorkspaceChangeSummary };
export function resourceResultKey(sessionId: string, resource: ResourcePresentation): string {
  return JSON.stringify([sessionId, resource.resourceId, resource.sha256]);
}
export function changeResultKey(sessionId: string, change: WorkspaceChangeSummary): string {
  return JSON.stringify([sessionId, change.changeRef]);
}
export function changeGroupResultKey(sessionId: string, groupRef: string): string {
  return JSON.stringify([sessionId, "change-group", groupRef]);
}
export const ResultReaderContext = createContext<
  ((key?: string, entry?: ResultEntry) => void) | undefined
>(undefined);
export const useOpenResult = () => useContext(ResultReaderContext);

/** List only admitted file paths. A partial summary is a review entry, never an invented file. */
export function changedResultFiles(entries: readonly ResultEntry[]) {
  const files = new Map<string, { entry: ResultEntry; path?: string; kind?: string; folder?: string; attention?: boolean }>();
  let complete = true;
  for (const entry of entries) {
    if ("resource" in entry) continue;
    const summaries = "changeGroup" in entry ? [...entry.changeGroup.changes].reverse() : [entry.change];
    let partial = false;
    for (const summary of summaries) {
      for (const file of summary.files) {
        const identity = JSON.stringify([entry.sessionId, summary.folder, file.path]);
        // Newest entries and transactions come first; retain their exact review owner.
        if (!files.has(identity)) files.set(identity, { entry, path: file.path, kind: file.kind, folder: summary.folder });
      }
      partial ||= summary.totalFileCount > summary.files.length || summary.observationPartial === true;
    }
    if ("change" in entry && ["conflicted", "failed", "needs_attention"].includes(entry.change.status)) {
      files.set(JSON.stringify([entry.key, "attention"]), { entry, folder: entry.change.folder, attention: true });
    }
    if (partial) {
      complete = false;
      const folder = summaries[0]?.folder;
      files.set(JSON.stringify([entry.key, "partial"]), { entry, ...(folder === undefined ? {} : { folder }) });
    }
  }
  return { files: [...files.values()], complete, fileCount: [...files.values()].filter(file => file.path !== undefined).length };
}

/** Keep an open transaction's reader state when a conflict moves its current summary out of a group. */
export function retainOpenResultHistory(
  selected: ResultEntry | undefined,
  previous: ResultEntry | undefined,
  entries: readonly ResultEntry[],
): ResultEntry | undefined {
  if (!selected || !previous || !("changeGroup" in selected) || !("changeGroup" in previous) ||
      selected.key !== previous.key || selected.sessionId !== previous.sessionId ||
      selected.changeGroup.groupRef !== previous.changeGroup.groupRef) return selected;
  const changes = new Map(selected.changeGroup.changes.map(change => [change.changeRef, change]));
  for (const change of previous.changeGroup.changes) {
    if (changes.has(change.changeRef) || change.changeKind === "observed") continue;
    const current = entries.find(entry => entry.sessionId === selected.sessionId && "change" in entry &&
      entry.change.changeRef === change.changeRef && entry.change.groupRef === selected.changeGroup.groupRef);
    if (current && "change" in current) changes.set(change.changeRef, current.change);
  }
  return changes.size === selected.changeGroup.changes.length ? selected : {
    ...selected, changeGroup: { ...selected.changeGroup, changes: [...changes.values()] },
  };
}

/** Enumerates already admitted transcript evidence, never scans the live filesystem. */
export function conversationResults(snapshot: Snapshot | undefined): ResultEntry[] {
  const results = new Map<string, ResultEntry>();
  const add = (sessionId: string | undefined, resource: ResourcePresentation) => {
    if (!sessionId) return;
    const key = resourceResultKey(sessionId, resource);
    results.set(key, { key, sessionId, resource });
  };
  const addRows = (
    sessionId: string | undefined,
    rows: Snapshot["conversation"]["historyRows"],
    includeResources = false,
  ) => {
    if (!sessionId) return;
    const groups = groupWorkspaceChanges(rows);
    const grouped = new Set(groups.flatMap(group => group.changes.map(change => change.changeRef)));
    for (const row of rows) {
      if (row.role === "user" || row.superseded) continue;
      if (includeResources) for (const part of row.parts) if (part.type === "resource") add(sessionId, part);
      for (const change of row.workspaceChanges ?? []) {
        if (grouped.has(change.changeRef)) continue;
        const key = changeResultKey(sessionId, change);
        results.set(key, { key, sessionId, change });
      }
      for (const group of groups.filter(group => group.rowId === row.id)) {
        const key = changeGroupResultKey(sessionId, group.groupRef);
        results.set(key, { key, sessionId, changeGroup: group });
      }
    }
  };
  if (snapshot?.view.selection?.kind === "team") {
    for (const member of snapshot.team.work ?? [])
      addRows(member.conversation.sessionId, member.conversation.historyRows);
    for (const message of snapshot.team.page?.messages ?? []) {
      if (!message.authorSnapshot) continue;
      for (const part of message.content)
        if (part.type === "resource") add(message.authorSnapshot.sessionId, part);
    }
  } else if (snapshot) {
    addRows(snapshot.conversation.sessionId, snapshot.conversation.historyRows, true);
  }
  return [...results.values()].reverse();
}
