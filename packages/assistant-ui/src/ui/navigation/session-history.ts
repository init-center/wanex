export type SelectionHistoryEntry =
  | { readonly kind: "session"; readonly sessionId: string }
  | { readonly kind: "team"; readonly conversationId: string };

export interface SessionHistoryState {
  readonly entries: readonly SelectionHistoryEntry[];
  readonly index: number;
}

const MAX_HISTORY_ENTRIES = 64;

export function createSessionHistory(): SessionHistoryState {
  return { entries: [], index: -1 };
}

export function selectionHistoryKey(entry: SelectionHistoryEntry): string {
  return entry.kind === "session" ? `session:${entry.sessionId}` : `team:${entry.conversationId}`;
}

export function recordSelectionHistory(
  state: SessionHistoryState,
  entry: SelectionHistoryEntry,
): SessionHistoryState {
  const current = state.index >= 0 ? state.entries[state.index] : undefined;
  if (current !== undefined && selectionHistoryKey(current) === selectionHistoryKey(entry)) {
    return state;
  }
  const prefix = state.index >= 0 ? state.entries.slice(0, state.index + 1) : [];
  const next = [...prefix, entry];
  if (next.length > MAX_HISTORY_ENTRIES) {
    const trimmed = next.slice(next.length - MAX_HISTORY_ENTRIES);
    return { entries: trimmed, index: trimmed.length - 1 };
  }
  return { entries: next, index: next.length - 1 };
}

export function stepSessionHistoryBack(
  state: SessionHistoryState,
): { readonly state: SessionHistoryState; readonly target?: SelectionHistoryEntry } {
  if (state.index <= 0) return { state };
  const index = state.index - 1;
  return {
    state: { entries: state.entries, index },
    target: state.entries[index]!,
  };
}

export function stepSessionHistoryForward(
  state: SessionHistoryState,
): { readonly state: SessionHistoryState; readonly target?: SelectionHistoryEntry } {
  if (state.index < 0 || state.index >= state.entries.length - 1) return { state };
  const index = state.index + 1;
  return {
    state: { entries: state.entries, index },
    target: state.entries[index]!,
  };
}
