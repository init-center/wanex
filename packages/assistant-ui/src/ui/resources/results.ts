import { createContext, useContext } from "react";
import type { WorkspaceChangeSummary } from "@wanex/assistant";
import type { Snapshot } from "../../application/model.js";
import type { ResourcePresentation } from "./card.js";

export type ResultEntry =
  | { readonly key: string; readonly sessionId: string; readonly resource: ResourcePresentation }
  | { readonly key: string; readonly sessionId: string; readonly change: WorkspaceChangeSummary };
export function resourceResultKey(sessionId: string, resource: ResourcePresentation): string {
  return JSON.stringify([sessionId, resource.resourceId, resource.sha256]);
}
export function changeResultKey(sessionId: string, change: WorkspaceChangeSummary): string {
  return JSON.stringify([sessionId, change.changeRef]);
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
  const addChanges = (
    sessionId: string | undefined,
    rows: Snapshot["conversation"]["historyRows"],
  ) => {
    if (!sessionId) return;
    for (const row of rows) {
      if (row.role === "user" || row.superseded) continue;
      for (const change of row.workspaceChanges ?? []) {
        const key = changeResultKey(sessionId, change);
        results.set(key, { key, sessionId, change });
      }
    }
  };
  if (snapshot?.view.selection?.kind === "team") {
    for (const member of snapshot.team.work ?? [])
      addChanges(member.conversation.sessionId, member.conversation.historyRows);
    for (const message of snapshot.team.page?.messages ?? []) {
      if (!message.authorSnapshot) continue;
      for (const part of message.content)
        if (part.type === "resource") add(message.authorSnapshot.sessionId, part);
    }
  } else if (snapshot) {
    const sessionId = snapshot.conversation.sessionId;
    for (const row of snapshot.conversation.historyRows) {
      if (row.role === "user" || row.superseded) continue;
      for (const part of row.parts) if (part.type === "resource") add(sessionId, part);
      for (const change of row.workspaceChanges ?? []) {
        if (!sessionId) continue;
        const key = changeResultKey(sessionId, change);
        results.set(key, { key, sessionId, change });
      }
    }
  }
  return [...results.values()].reverse();
}
