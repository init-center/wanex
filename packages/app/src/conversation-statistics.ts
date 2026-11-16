import type { ProviderCallRecord, ProviderInvocationRecord, ProviderTokenCounts, SessionTurnRecord, ToolExecutionRecord } from "@wanex/protocol";
import { providerTokenCounts } from "@wanex/runtime/provider";
import type { WanexAppConversationOperationReference, WanexAppConversationStatistics } from "./types-conversation-operation.js";

export type StatisticsInvocation = Pick<ProviderInvocationRecord, "id" | "sessionId" | "turnId" | "step" | "executionBindingDigest" | "state" | "startedAt" | "updatedAt" | "finishedAt"> & {
  readonly counts?: ProviderTokenCounts;
  readonly responseCheckpoint?: Pick<NonNullable<ProviderInvocationRecord["responseCheckpoint"]>, "usage" | "metrics">;
};
export type StatisticsTool = Pick<ToolExecutionRecord, "sessionId" | "createdAt" | "finishedAt">;
export type StatisticsTurn = Pick<SessionTurnRecord, "id" | "sessionId"> & {
  readonly executionBinding: {
    readonly digest: string;
    readonly modelEndpoint: { readonly protocol: { readonly id: string } };
  };
};

export function projectConversationStatistics(
  reference: Pick<WanexAppConversationOperationReference, "sessionId">,
  records: readonly StatisticsInvocation[],
  tools: readonly StatisticsTool[] = [],
  contextUsage?: WanexAppConversationStatistics["contextUsage"],
  turns: readonly StatisticsTurn[] = [],
  auxiliaryCalls: readonly ProviderCallRecord[] = [],
): WanexAppConversationStatistics | undefined {
  const unique = new Map<string, StatisticsInvocation>();
  for (const record of records) {
    if (record.sessionId !== reference.sessionId) continue;
    const previous = unique.get(record.id);
    if (previous === undefined || record.updatedAt > previous.updatedAt) unique.set(record.id, record);
  }
  const invocations = [...unique.values()];
  const auxiliary = [...new Map(auxiliaryCalls.filter(call => call.scope.sessionId === reference.sessionId).map(call => [call.callId, call])).values()];
  if (invocations.length === 0 && auxiliary.length === 0) return undefined;
  const turnById = new Map(turns.filter(turn => turn.sessionId === reference.sessionId).map(turn => [turn.id, turn]));
  const counts = invocations.map(record => {
    const turn = turnById.get(record.turnId);
    if (turn?.executionBinding.digest !== record.executionBindingDigest) return {};
    return record.counts ?? providerTokenCounts(record.responseCheckpoint?.usage, turn.executionBinding.modelEndpoint.protocol.id);
  });
  const allCounts = [...counts, ...auxiliary.map(call => call.counts)];
  const fields = ["inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens"] as const;
  const sums: Partial<Record<typeof fields[number] | "durationMs" | "toolDurationMs" | "ttftDurationMs" | "decodeDurationMs" | "decodeTokens", number>> = {};
  for (const field of fields) {
    const total = sumRecorded(allCounts.map(usage => usage[field]));
    if (total !== undefined) sums[field] = total;
  }
  const duration = sumRecorded([...invocations.map(record => record.state !== "succeeded" || record.finishedAt === undefined ? undefined : record.finishedAt - record.startedAt), ...auxiliary.map(call => call.finishedAt === undefined ? undefined : call.finishedAt - call.startedAt)]);
  if (duration !== undefined) sums.durationMs = duration;
  const toolDuration = sumRecorded(tools.map(record =>
    record.sessionId !== reference.sessionId || record.finishedAt === undefined
      ? undefined
      : record.finishedAt - record.createdAt
  ));
  if (toolDuration !== undefined) sums.toolDurationMs = toolDuration;
  const ttfts = invocations.flatMap(record =>
    record.state === "succeeded" && record.responseCheckpoint?.metrics?.timeToFirstTokenMs !== undefined
      ? [record.responseCheckpoint.metrics.timeToFirstTokenMs]
      : []
  );
  const ttftDuration = sumRecorded(ttfts);
  if (ttftDuration !== undefined) sums.ttftDurationMs = ttftDuration;
  const decode = invocations.flatMap((record, index) => {
    const ttft = record.responseCheckpoint?.metrics?.timeToFirstTokenMs;
    const output = counts[index]?.outputTokens;
    if (record.state !== "succeeded" || record.finishedAt === undefined ||
        ttft === undefined || output === undefined || output <= 0) return [];
    return [{
      durationMs: Math.max(0, record.finishedAt - record.startedAt - ttft),
      tokens: output,
    }];
  });
  const decodeDuration = sumRecorded(decode.map(item => item.durationMs));
  if (decodeDuration !== undefined) sums.decodeDurationMs = decodeDuration;
  const decodeTokens = sumRecorded(decode.map(item => item.tokens));
  if (decodeTokens !== undefined) sums.decodeTokens = decodeTokens;
  const totals = allCounts.flatMap(usage => usage.inputTokens === undefined || usage.outputTokens === undefined
    ? [] : [usage.inputTokens + usage.outputTokens]);
  // Do not label paired-call totals as the sum of independently partial fields.
  const totalTokens = allCounts.some(usage => (usage.inputTokens === undefined) !== (usage.outputTokens === undefined))
    ? undefined : sumRecorded(totals);
  const inputs = allCounts.filter(usage => usage.inputTokens !== undefined);
  const cacheInputTokens = inputs.length > 0 && inputs.every(usage => usage.cacheReadTokens !== undefined)
    ? sumRecorded(inputs.map(usage => usage.inputTokens)) : undefined;
  return {
    scope: "session",
    turns: new Set(invocations.map(record => record.turnId)).size,
    steps: new Set(invocations.map(record => `${record.turnId}\u0000${record.step}`)).size,
    providerInvocations: invocations.length + auxiliary.length,
    reportedInvocations: totals.length,
    ...(ttfts.length === 0 ? {} : { ttftSteps: ttfts.length }),
    ...sums,
    ...(totalTokens === undefined ? {} : { totalTokens }),
    ...(cacheInputTokens === undefined ? {} : { cacheInputTokens }),
    ...(contextUsage === undefined ? {} : { contextUsage }),
  };
}

function validCount(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}
function sumRecorded(values: readonly (number | undefined)[]): number | undefined {
  let total = 0;
  let recorded = 0;
  for (const value of values) {
    if (value === undefined) continue;
    if (!validCount(value)) return undefined;
    total += value;
    recorded += 1;
    if (!Number.isSafeInteger(total)) return undefined;
  }
  return recorded === 0 ? undefined : total;
}
