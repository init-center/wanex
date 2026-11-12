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
  ((key: string, entry?: ResultEntry) => void) | undefined
>(undefined);
export const useOpenResult = () => useContext(ResultReaderContext);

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
