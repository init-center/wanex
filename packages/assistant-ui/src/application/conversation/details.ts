import type { ConversationHistoryRow, ConversationViewModel } from "../model.js";

function rowSource(row: ConversationHistoryRow): string {
  const { assistant: _assistant, childTasks: _tasks, workspaceChanges: _changes, parts, ...source } = row;
  return JSON.stringify({ ...source, parts: parts.map(part => {
    if (part.type !== "tool") return part;
    const { presentation: _presentation, activityMessages: _messages, detailRef: _reference, ...content } = part;
    return content;
  }) });
}

/** Enrichment may add presentation, never replace text, execution state or capabilities. */
export function enrichConversation(current: ConversationViewModel, detail: ConversationViewModel): ConversationViewModel {
  if (current.sessionId !== detail.sessionId || current.history?.revision !== detail.history?.revision) return current;
  const rows = new Map(detail.historyRows.map(row => [row.id, row]));
  const operation = current.operation;
  const source = detail.operation;
  const sameOperation = operation !== undefined && source !== undefined &&
    operation.operationId === source.operationId && operation.updatedAt === source.updatedAt &&
    operation.state === source.state && operation.activeAttemptId === source.activeAttemptId;
  return {
    ...current,
    detailsPending: false,
    historyRows: current.historyRows.map(row => {
      const read = rows.get(row.id);
      return read !== undefined && rowSource(row) === rowSource(read) ? { ...row,
        parts: read.parts,
        ...(read.assistant === undefined ? {} : { assistant: read.assistant }),
        ...(read.childTasks === undefined ? {} : { childTasks: read.childTasks }),
        ...(read.workspaceChanges === undefined ? {} : { workspaceChanges: read.workspaceChanges }),
      } : row;
    }),
    ...(sameOperation ? { operation: { ...enrichStatistics(operation, source),
      ...(source.assistant === undefined ? {} : { assistant: source.assistant }),
      ...(source.childTasks === undefined ? {} : { childTasks: source.childTasks }) } } : {}),
  };
}

/** Keep previously enriched presentation while a fresh detail read is still pending for the same revision. */
export function retainPendingConversationDetails(
  previous: ConversationViewModel,
  candidate: ConversationViewModel,
): ConversationViewModel {
  if (!candidate.detailsPending || previous.detailsPending) return candidate;
  const enriched = enrichConversation(candidate, previous);
  return enriched === candidate ? candidate : { ...enriched, detailsPending: true };
}

function enrichStatistics(current: NonNullable<ConversationViewModel["operation"]>, source: NonNullable<ConversationViewModel["operation"]>) {
  if (current.statisticsRevision !== undefined &&
      (source.statisticsRevision === undefined || source.statisticsRevision < current.statisticsRevision)) return current;
  const { statistics: _statistics, statisticsPending: _pending, statisticsRevision: _revision, ...base } = current;
  return { ...base,
    ...(source.statistics === undefined ? {} : { statistics: source.statistics }),
    statisticsPending: source.statisticsPending ?? false,
    ...(source.statisticsRevision === undefined ? {} : { statisticsRevision: source.statisticsRevision }),
  };
}
