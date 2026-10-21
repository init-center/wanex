import type { ProviderInvocationRecord } from "@wanex/protocol";
import type { WanexAppConversationOperationReference, WanexAppConversationStatistics } from "./types-conversation-operation.js";

export function projectConversationStatistics(reference: WanexAppConversationOperationReference, records: readonly ProviderInvocationRecord[]): WanexAppConversationStatistics | undefined {
  const unique = new Map<string, ProviderInvocationRecord>();
  for (const record of records) {
    if (record.sessionId !== reference.sessionId || record.turnId !== reference.turnId || record.inputId !== reference.inputId || record.jobId !== reference.jobId) continue;
    const previous = unique.get(record.id);
    if (previous === undefined || record.updatedAt > previous.updatedAt) unique.set(record.id, record);
  }
  const invocations = [...unique.values()];
  if (invocations.length === 0) return undefined;
  const fields = ["inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens"] as const;
  const sums: Partial<Record<typeof fields[number] | "durationMs", number>> = {};
  for (const field of fields) {
    const total = completeSum(invocations.map(record => record.responseCheckpoint?.usage?.[field]));
    if (total !== undefined) sums[field] = total;
  }
  const duration = completeSum(invocations.map(record => record.finishedAt === undefined ? undefined : record.finishedAt - record.startedAt));
  if (duration !== undefined) sums.durationMs = duration;
  return {
    scope: "turn", providerInvocations: invocations.length,
    reportedInvocations: invocations.filter(record => fields.some(field => validCount(record.responseCheckpoint?.usage?.[field]))).length,
    ...sums,
  };
}

function validCount(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}
function completeSum(values: readonly (number | undefined)[]): number | undefined {
  let total = 0;
  for (const value of values) {
    if (!validCount(value)) return undefined;
    total += value;
    if (!Number.isSafeInteger(total)) return undefined;
  }
  return total;
}
