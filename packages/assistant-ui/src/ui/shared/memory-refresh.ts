import { createContext } from "react";
import type { MemoryScope } from "@wanex/assistant/memories";

export const MemoryRefreshContext = createContext<{
  readonly revisions: Readonly<Record<string, number>>;
  readonly notify?: (scope: MemoryScope) => void;
}>({ revisions: {} });

export function memoryScopeKey(scope: MemoryScope): string {
  return JSON.stringify([scope.kind, scope.id]);
}
