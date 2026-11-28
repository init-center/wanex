import { isHtmlArtifactResource, isMcpAppMediaType } from "@wanex/assistant/ui-cards";
import type { Snapshot } from "../../application/model.js";

export const MAX_WARM_SANDBOX_SESSIONS = 3;

export interface WarmSandboxSession {
  readonly sessionId: string;
  readonly snapshot: Snapshot;
  readonly lastUsed: number;
}

export function snapshotHasSandboxCard(snapshot: Snapshot): boolean {
  return snapshot.conversation.historyRows.some((row) =>
    row.parts.some(
      (part) =>
        part.type === "resource" &&
        (isHtmlArtifactResource(part) || isMcpAppMediaType(part.mediaType)),
    ),
  );
}

/**
 * Keeps up to MAX_WARM_SANDBOX_SESSIONS recently visited sessions containing sandboxed
 * HTML Artifact or MCP App iframes in stable DOM insertion order so React 19.2 <Activity>
 * hides them in-place without moving or reloading live iframe contexts.
 */
export function reconcileWarmSandboxSessions({
  current,
  snapshot,
  teamSelected,
  nextSeq,
}: {
  readonly current: readonly WarmSandboxSession[];
  readonly snapshot: Snapshot;
  readonly teamSelected: boolean;
  readonly nextSeq: () => number;
}): readonly WarmSandboxSession[] {
  const activeSessionId = !teamSelected ? snapshot.conversation.sessionId : undefined;
  const recentIds =
    snapshot.view.recentSessions.length > 0
      ? new Set(snapshot.view.recentSessions.map((item) => item.sessionId))
      : undefined;
  let next = current;
  let changed = false;

  if (recentIds !== undefined) {
    const pruned = next.filter(
      (entry) => entry.sessionId === activeSessionId || recentIds.has(entry.sessionId),
    );
    if (pruned.length !== next.length) {
      next = pruned;
      changed = true;
    }
  }

  if (activeSessionId !== undefined && snapshotHasSandboxCard(snapshot)) {
    const existingIndex = next.findIndex((entry) => entry.sessionId === activeSessionId);
    if (existingIndex >= 0) {
      const existing = next[existingIndex]!;
      if (existing.snapshot !== snapshot) {
        const updated = [...next];
        updated[existingIndex] = {
          sessionId: activeSessionId,
          snapshot,
          lastUsed: nextSeq(),
        };
        return updated;
      }
      return changed ? next : current;
    }
    const appended = [...next];
    while (appended.length >= MAX_WARM_SANDBOX_SESSIONS) {
      let oldestIndex = 0;
      for (let i = 1; i < appended.length; i += 1) {
        if (appended[i]!.lastUsed < appended[oldestIndex]!.lastUsed) {
          oldestIndex = i;
        }
      }
      appended.splice(oldestIndex, 1);
    }
    appended.push({
      sessionId: activeSessionId,
      snapshot,
      lastUsed: nextSeq(),
    });
    return appended;
  }

  return changed ? next : current;
}
