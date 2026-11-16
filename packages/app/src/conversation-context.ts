import type { ContextEpochRecord, ProviderInvocationRecord, ProviderTokenCounts, SessionMessageRecord, SessionTurnRecord } from "@wanex/protocol";
import { DEFAULT_CONTEXT_TOKEN_ESTIMATOR, SemanticContextCompiler } from "@wanex/runtime/context";
import { providerTokenCounts } from "@wanex/runtime/provider";
import type { WanexAppConversationStatistics } from "./types-conversation-operation.js";
type ContextInvocation = Pick<ProviderInvocationRecord, "sessionId" | "turnId" | "state" | "executionBindingDigest" | "assistantMessageId" | "startedAt" | "step" | "invocationNumber"> & {
  readonly counts?: ProviderTokenCounts;
  readonly responseCheckpoint?: Pick<NonNullable<ProviderInvocationRecord["responseCheckpoint"]>, "usage" | "contextUsage">;
};

/** Read-only next-request estimate. The last actual prompt anchors the total;
 * only the signed movement of canonical context after that request is estimated. */
export async function projectConversationContext({ turn, invocations, messages, activeEpoch, epochs }: {
  readonly turn: SessionTurnRecord;
  readonly invocations: readonly ContextInvocation[];
  readonly messages: readonly SessionMessageRecord[];
  readonly activeEpoch: ContextEpochRecord | null;
  readonly epochs: readonly ContextEpochRecord[];
}): Promise<WanexAppConversationStatistics["contextUsage"]> {
  const visible = messages.filter(message => message.sessionId === turn.sessionId);
  const latest = invocations.filter(record => record.sessionId === turn.sessionId &&
    record.state === "succeeded" && record.turnId === turn.id && record.executionBindingDigest === turn.executionBinding.digest &&
    record.responseCheckpoint?.contextUsage !== undefined && record.assistantMessageId !== undefined &&
    visible.some(message => message.id === record.assistantMessageId && message.role === "assistant" &&
      message.turnId === turn.id && message.executionBindingDigest === record.executionBindingDigest))
    .sort((a, b) => b.startedAt - a.startedAt || b.step - a.step || b.invocationNumber - a.invocationNumber)[0];
  if (!latest) return undefined;
  const context = latest.responseCheckpoint!.contextUsage!;
  const anchor = visible.find(message => message.id === latest.assistantMessageId)!;
  const before = visible.filter(message => message.sequence < anchor.sequence && message.createdAt <= latest.startedAt);
  const previousEpoch = epochs.filter(epoch => epoch.sessionId === turn.sessionId && epoch.activatedAt !== undefined &&
    epoch.activatedAt <= latest.startedAt).sort((a, b) => b.activatedAt! - a.activatedAt!)[0];
  // A pruned or edited-away anchor cannot be reconstructed honestly.
  if (previousEpoch && (!previousEpoch.summary || !before.some(message => message.id === previousEpoch.cutMessageId))) return undefined;
  async function estimate(records: readonly SessionMessageRecord[], epoch: ContextEpochRecord | null) {
    const compiler = new SemanticContextCompiler({ epochStore: { getActiveContextEpoch: async () => epoch } });
    const compiled = await compiler.compile({ sessionId: turn.sessionId, inputs: [], messages: records });
    return DEFAULT_CONTEXT_TOKEN_ESTIMATOR.estimateMessagesTokens(compiled.messages.filter(message => message.role !== "system"));
  }
  let baseline: number, current: number;
  try {
    baseline = await estimate(before, previousEpoch ? { ...previousEpoch, state: "active" } : null);
    current = await estimate(visible, activeEpoch);
  } catch {
    // History edits/epoch activation may race independent reads. Missing meter is
    // preferable to stale numbers; a display projection must not break the chat.
    return undefined;
  }
  const delta = current - baseline;
  const reported = (latest.counts ?? providerTokenCounts(latest.responseCheckpoint?.usage, turn.executionBinding.modelEndpoint.protocol.id)).inputTokens;
  const inputTokens = Math.max(0, (reported ?? context.inputTokens) + delta);
  const conversationTokens = Math.max(0, context.conversationTokens + delta);
  if (!Number.isSafeInteger(inputTokens) || !Number.isSafeInteger(conversationTokens)) return undefined;
  return { ...context, inputTokens, conversationTokens };
}
