import { createContext, useContext, useLayoutEffect, useMemo, type ReactNode } from "react";
import type { ConversationHistoryRow } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";

interface RevealScope { seen: Set<string>; eligible: Set<string>; initialized: boolean; armed: boolean; claim: (resourceId: string, sha256: string) => boolean }

const ImageRevealContext = createContext<((resourceId: string, sha256: string) => boolean) | undefined>(undefined);
const imageKey = (resourceId: string, sha256: string) => `${resourceId}:${sha256}`;

/** A decorative reveal requires an observed running generation in this mounted operation. */
export function GeneratedImageReveal({ client, sessionId, operationId, rows, runningGeneration, children }: {
  readonly client: Client; readonly sessionId: string | undefined; readonly operationId: string | undefined;
  readonly runningGeneration: boolean; readonly rows: readonly ConversationHistoryRow[]; readonly children: ReactNode;
}) {
  const scope: RevealScope = useMemo<RevealScope>(() => ({ seen: new Set<string>(), eligible: new Set<string>(), initialized: false, armed: false,
    claim: (resourceId: string, sha256: string) => scope.eligible.delete(imageKey(resourceId, sha256)),
  }), [client, sessionId, operationId]);
  useLayoutEffect(() => {
    for (const row of rows) for (const part of row.parts) {
      if (part.type !== "resource" || part.kind !== "image") continue;
      const key = imageKey(part.resourceId, part.sha256);
      if (scope.initialized && scope.armed && !scope.seen.has(key) && !row.superseded && (part.origin === "model_output" || part.sourceToolName === "image_generate")) scope.eligible.add(key);
      scope.seen.add(key);
    }
    scope.initialized = true;
    if (operationId && runningGeneration) scope.armed = true;
  }, [scope, rows, operationId, runningGeneration]);
  return <ImageRevealContext.Provider value={scope.claim}>{children}</ImageRevealContext.Provider>;
}

export function useImageReveal() { return useContext(ImageRevealContext); }
