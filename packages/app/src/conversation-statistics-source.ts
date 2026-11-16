import type { JsonValue, ProviderCallRecord, ProviderResponseCheckpoint, SessionAccountingChange } from "@wanex/protocol";
import { parseProviderCallEvent, providerTokenCounts } from "@wanex/runtime/provider";
import type { StatisticsInvocation, StatisticsTool, StatisticsTurn } from "./conversation-statistics.js";
import type { WanexAppConversationStatistics } from "./types-conversation-operation.js";

export type AccountingInvocation = StatisticsInvocation & {
  readonly invocationNumber: number;
  readonly assistantMessageId?: string;
  readonly responseCheckpoint?: Pick<ProviderResponseCheckpoint, "usage" | "metrics" | "contextUsage">;
};
type Call = { sequence: number; record: ProviderCallRecord; eventId: string; occurredAt: number };

export function record(value: unknown): Record<string, JsonValue> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid accounting record");
  return value as Record<string, JsonValue>;
}
function text(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) throw new Error("Invalid accounting identity");
  return value;
}
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid accounting count");
  return value;
}
const countFields = ["inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens"] as const;
function counts(value: Record<string, JsonValue>): Partial<Record<typeof countFields[number], number>> {
  return Object.fromEntries(countFields.flatMap(key => value[key] == null ? [] : [[key, count(value[key])]]));
}
function context(value: unknown): WanexAppConversationStatistics["contextUsage"] {
  if (value == null) return undefined;
  const item = record(value);
  return {
    systemPromptTokens: count(item.systemPromptTokens), toolDefinitionTokens: count(item.toolDefinitionTokens),
    conversationTokens: count(item.conversationTokens), inputTokens: count(item.inputTokens),
    ...(item.contextWindowTokens == null ? {} : { contextWindowTokens: count(item.contextWindowTokens) }),
    ...(item.inputTokenCeiling == null ? {} : { inputTokenCeiling: count(item.inputTokenCeiling) }),
  };
}

/** Read only the public numeric summary; raw source metadata never reaches UI. */
export function decodeStatistics(value: JsonValue): WanexAppConversationStatistics | undefined {
  if (value === null) return undefined;
  const item = record(value);
  if (item.scope !== "session") throw new Error("Invalid accounting scope");
  const optional = ["durationMs", "toolDurationMs", "ttftDurationMs", "ttftSteps", "decodeDurationMs", "decodeTokens", "totalTokens", "cacheInputTokens"] as const;
  return {
    scope: "session", turns: count(item.turns), steps: count(item.steps),
    providerInvocations: count(item.providerInvocations), reportedInvocations: count(item.reportedInvocations),
    ...counts(item),
    ...Object.fromEntries(optional.flatMap(key => item[key] == null ? [] : [[key, count(item[key])]])),
    ...(item.contextUsage == null ? {} : { contextUsage: context(item.contextUsage)! }),
  };
}

function turn(value: JsonValue): StatisticsTurn {
  const item = record(value), binding = record(item.executionBinding), endpoint = record(binding.modelEndpoint);
  return { id: text(item.id), sessionId: text(item.sessionId), executionBinding: {
    digest: text(binding.digest), modelEndpoint: { protocol: { id: text(record(endpoint.protocol).id) } },
  } };
}
function invocation(value: JsonValue): AccountingInvocation {
  const item = record(value);
  if (!["dispatched", "output_observed", "output_ready", "succeeded", "failed_before_output", "interrupted", "ambiguous"].includes(String(item.state))) throw new Error("Invalid accounting invocation state");
  const response = item.responseCheckpoint == null ? {} : record(item.responseCheckpoint);
  const nativeUsage = response.usage == null ? undefined : record(response.usage);
  // Provider metadata stays opaque until Runtime normalizes it. Persist only
  // canonical counts below, never a provider-specific whitelist or raw metadata.
  const usage = nativeUsage === undefined ? undefined : { ...counts(nativeUsage),
    ...(nativeUsage.metadata == null ? {} : { metadata: record(nativeUsage.metadata) }),
  };
  const ttft = response.metrics == null ? undefined : record(response.metrics).timeToFirstTokenMs;
  const currentContext = context(response.contextUsage);
  return {
    id: text(item.id), sessionId: text(item.sessionId), turnId: text(item.turnId), step: count(item.step),
    invocationNumber: count(item.invocationNumber), executionBindingDigest: text(item.executionBindingDigest),
    ...(item.counts == null ? {} : { counts: counts(record(item.counts)) }),
    state: item.state as AccountingInvocation["state"], startedAt: count(item.startedAt), updatedAt: count(item.updatedAt),
    ...(item.finishedAt == null ? {} : { finishedAt: count(item.finishedAt) }),
    ...(item.assistantMessageId == null ? {} : { assistantMessageId: text(item.assistantMessageId) }),
    responseCheckpoint: {
      ...(usage === undefined ? {} : { usage }), ...(ttft == null ? {} : { metrics: { timeToFirstTokenMs: count(ttft) } }),
      ...(currentContext === undefined ? {} : { contextUsage: currentContext }),
    },
  };
}
function tool(value: JsonValue): StatisticsTool & { readonly id: string } {
  const item = record(value);
  return { id: text(item.id), sessionId: text(item.sessionId), createdAt: count(item.createdAt),
    ...(item.finishedAt == null ? {} : { finishedAt: count(item.finishedAt) }) };
}

/** Replacement slots preserve one contribution per physical call, including
 * failed calls with recorded usage and separately billed retries. */
export class StatisticsSources {
  readonly turns = new Map<string, StatisticsTurn>();
  readonly invocations = new Map<string, AccountingInvocation>();
  readonly tools = new Map<string, StatisticsTool & { readonly id: string }>();
  readonly calls = new Map<string, Call>();
  constructor(readonly sessionId: string, state?: JsonValue) {
    if (state === undefined) return;
    const item = record(state);
    for (const kind of ["turn", "invocation", "tool", "call"] as const) {
      const rows = item[kind];
      if (!Array.isArray(rows)) throw new Error("Invalid accounting checkpoint sources");
      for (const value of rows) this.apply({ kind, value, id: "", revision: 0 });
    }
  }
  apply(change: SessionAccountingChange): void {
    if (change.kind === "call") {
      const item = record(change.value);
      const payload = item.payload;
      const scope = record(item.scope);
      if (scope.sessionId !== this.sessionId || payload === undefined) throw new Error("Accounting call scope mismatch");
      const parsed = parseProviderCallEvent({ type: "provider.call.accounted", payload, scope: { sessionId: this.sessionId } });
      if (parsed === undefined) return; // Match the existing ledger's malformed-event handling.
      const eventId = item.id == null ? change.id : text(item.id);
      const occurredAt = item.occurredAt == null ? 0 : count(item.occurredAt);
      const previous = this.calls.get(parsed.record.callId);
      if (previous === undefined || parsed.sequence > previous.sequence ||
          (parsed.sequence === previous.sequence && (occurredAt < previous.occurredAt ||
            (occurredAt === previous.occurredAt && eventId < previous.eventId)))) {
        this.calls.set(parsed.record.callId, { ...parsed, eventId, occurredAt });
      }
      return;
    }
    const parsed = change.kind === "turn" ? turn(change.value) : change.kind === "invocation" ? invocation(change.value) : tool(change.value);
    if (parsed.sessionId !== this.sessionId || (change.id !== "" && parsed.id !== change.id)) throw new Error("Accounting source scope mismatch");
    if (change.kind === "turn") this.turns.set(parsed.id, parsed as StatisticsTurn);
    else if (change.kind === "invocation") this.invocations.set(parsed.id, parsed as AccountingInvocation);
    else this.tools.set(parsed.id, parsed as StatisticsTool & { readonly id: string });
  }
  checkpoint(): JsonValue {
    return JSON.parse(JSON.stringify({
      turn: [...this.turns.values()], invocation: [...this.invocations.values()].map(value => {
        const turn = this.turns.get(value.turnId);
        const counts = turn?.executionBinding.digest !== value.executionBindingDigest ? {} :
          value.counts ?? providerTokenCounts(value.responseCheckpoint?.usage, turn.executionBinding.modelEndpoint.protocol.id);
        const { usage: _rawUsage, ...responseCheckpoint } = value.responseCheckpoint ?? {};
        return { ...value, counts, responseCheckpoint };
      }), tool: [...this.tools.values()],
      call: [...this.calls.values()].map(({ sequence, record: value, eventId, occurredAt }) => ({
        id: eventId, occurredAt, scope: value.scope, payload: { ...value, scope: undefined, sequence },
      })),
    })) as JsonValue;
  }
}
