import type { ProviderInvocationRecord, ToolExecutionRecord } from "@wanex/protocol";
import type { WanexAppConversationOperationReference, WanexAppConversationStatistics } from "./types-conversation-operation.js";

export function projectConversationStatistics(
  reference: Pick<WanexAppConversationOperationReference, "sessionId">,
  records: readonly ProviderInvocationRecord[],
  tools: readonly ToolExecutionRecord[] = [],
  currentContext?: { readonly activatedAt: number; readonly conversationTokens: number },
): WanexAppConversationStatistics | undefined {
  const unique = new Map<string, ProviderInvocationRecord>();
  for (const record of records) {
    if (record.sessionId !== reference.sessionId) continue;
    const previous = unique.get(record.id);
    if (previous === undefined || record.updatedAt > previous.updatedAt) unique.set(record.id, record);
  }
  const invocations = [...unique.values()];
  if (invocations.length === 0) return undefined;
  const fields = ["inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens"] as const;
  const sums: Partial<Record<typeof fields[number] | "durationMs" | "toolDurationMs" | "ttftDurationMs" | "decodeDurationMs" | "decodeTokens", number>> = {};
  for (const field of fields) {
    const total = sumRecorded(invocations.map(record => record.responseCheckpoint?.usage?.[field]));
    if (total !== undefined) sums[field] = total;
  }
  const duration = sumRecorded(invocations.map(record => record.state !== "succeeded" || record.finishedAt === undefined ? undefined : record.finishedAt - record.startedAt));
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
  const decode = invocations.flatMap(record => {
    const ttft = record.responseCheckpoint?.metrics?.timeToFirstTokenMs;
    const output = record.responseCheckpoint?.usage?.outputTokens;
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
  const latestContextInvocation = invocations
    .filter(record => record.responseCheckpoint?.contextUsage !== undefined)
    .sort((left, right) => right.startedAt - left.startedAt)[0];
  let latestContext = latestContextInvocation?.responseCheckpoint?.contextUsage;
  if (latestContext !== undefined && currentContext !== undefined && currentContext.activatedAt > latestContextInvocation!.startedAt) {
    latestContext = { ...latestContext, conversationTokens: currentContext.conversationTokens,
      inputTokens: latestContext.systemPromptTokens + latestContext.toolDefinitionTokens + currentContext.conversationTokens };
  }
  return {
    scope: "session",
    turns: new Set(invocations.map(record => record.turnId)).size,
    steps: new Set(invocations.map(record => `${record.turnId}\u0000${record.step}`)).size,
    providerInvocations: invocations.length,
    reportedInvocations: invocations.filter(record => fields.some(field => validCount(record.responseCheckpoint?.usage?.[field]))).length,
    ...(ttfts.length === 0 ? {} : { ttftSteps: ttfts.length }),
    ...sums,
    ...(latestContext === undefined ? {} : { contextUsage: { ...latestContext } }),
  };
}

function validCount(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}
function sumRecorded(values: readonly (number | undefined)[]): number | undefined {
  let total = 0;
  let recorded = 0;
  for (const value of values) {
    if (!validCount(value)) continue;
    total += value;
    recorded += 1;
    if (!Number.isSafeInteger(total)) return undefined;
  }
  return recorded === 0 ? undefined : total;
}
