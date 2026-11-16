import { createHash } from "node:crypto";
import { expect, it, vi } from "vite-plus/test";
import type { JsonValue, SessionAccountingChange, SessionAccountingSnapshot, SessionTurnRecord } from "@wanex/protocol";
import type { AppStore } from "../src/storage.js";
import { ConversationStatisticsReader } from "../src/conversation-statistics-reader.js";
import { projectConversationContext } from "../src/conversation-context.js";
import { projectConversationStatistics } from "../src/conversation-statistics.js";
import { StatisticsSources } from "../src/conversation-statistics-source.js";
import { statisticsBinding } from "./statistics-fixture.js";

const turn = { id: "turn", sessionId: "session", executionBinding: statisticsBinding("openai-chat-completions") } as SessionTurnRecord;
const invocation = (id: string, output = 20) => ({ id, sessionId: "session", turnId: "turn", invocationNumber: 1, step: 1,
  executionBindingDigest: turn.executionBinding.digest, state: "succeeded", startedAt: 100, updatedAt: 400, finishedAt: 400,
  responseCheckpoint: { usage: { inputTokens: 100, outputTokens: output, metadata: {
    prompt_tokens_details: { cached_tokens: 80 }, private: "DO_NOT_CACHE",
  } }, metrics: { timeToFirstTokenMs: 100 } },
});
const change = (kind: SessionAccountingChange["kind"], value: unknown, revision: number): SessionAccountingChange => ({ kind,
  id: (value as { id: string }).id, revision, value: JSON.parse(JSON.stringify(value)) as JsonValue,
});
const summary = { scope: "session", turns: 1, steps: 1, providerInvocations: 1, reportedInvocations: 1, totalTokens: 120 };
const contextUsage = { inputTokens: 10, systemPromptTokens: 2, toolDefinitionTokens: 2, conversationTokens: 6, contextWindowTokens: 1000 };
const complete = { ...summary, contextUsage };
function savedSummary(statistics: unknown = summary, ownerTurn = turn, revisions: string[] = []): JsonValue {
  return JSON.parse(JSON.stringify({ statistics, owner: {
    sessionId: ownerTurn.sessionId, turnId: ownerTurn.id, endpointDigest: ownerTurn.executionBinding.modelEndpoint.endpointDigest,
    historyDigest: createHash("sha256").update(JSON.stringify([...revisions].sort())).digest("hex"),
  } })) as JsonValue;
}
function snapshot(overrides: Partial<SessionAccountingSnapshot> = {}): SessionAccountingSnapshot {
  return { sessionId: "session", revision: 2, contextRevision: 0, resetRevision: 0, hasUsage: true,
    changes: [change("turn", turn, 1), change("invocation", invocation("first"), 2)], throughRevision: 2, hasMore: false, ...overrides };
}
function setup() {
  const store = {
    readSessionAccounting: vi.fn(async () => snapshot()), checkpointSessionAccounting: vi.fn(async (_request: import("@wanex/protocol").CheckpointSessionAccountingRequest) => true),
    listSessionMessages: vi.fn(async () => []), getActiveContextEpoch: vi.fn(async () => null), listContextEpochs: vi.fn(async () => []),
    readSessionHistory: vi.fn(async () => ({ sessionId: "session", revisions: [] as { id: string }[] })),
    listSessionTurns: vi.fn(), listProviderInvocations: vi.fn(), listToolExecutions: vi.fn(), queryEvents: vi.fn(),
  };
  return { store, reader: new ConversationStatisticsReader(store as unknown as AppStore) };
}

it("serves a persisted summary without reading the ledger or context, and distinguishes absent usage", async () => {
  const { store, reader } = setup();
  store.readSessionAccounting.mockResolvedValue(snapshot({ checkpoint: { revision: 2, contextRevision: 0, summary: savedSummary() } }));
  expect(await reader.cached("session", turn)).toEqual({ statistics: summary, statisticsPending: false, statisticsRevision: 2 });
  expect(await reader.current("session", turn)).toEqual({ statistics: summary, statisticsPending: false, statisticsRevision: 2 });
  for (const key of ["readSessionHistory", "listSessionMessages", "listSessionTurns", "listProviderInvocations", "listToolExecutions", "queryEvents"] as const) expect(store[key]).not.toHaveBeenCalled();
  store.readSessionAccounting.mockResolvedValue(snapshot({ hasUsage: false }));
  expect(await reader.cached("session", turn)).toEqual({ statisticsPending: false, statisticsRevision: 2 });
  store.readSessionAccounting.mockResolvedValue(snapshot());
  expect(await reader.cached("session", turn)).toEqual({ statisticsPending: true, statisticsRevision: 2 });
});

it("replaces corrected evidence, counts a billed retry and avoids full ledger scans", async () => {
  const { store, reader } = setup();
  const first = await reader.current("session", turn);
  expect(first.statistics).toMatchObject({ totalTokens: 120, cacheReadTokens: 80, decodeTokens: 20 });
  const saved = store.checkpointSessionAccounting.mock.calls[0]![0] as unknown as { state: JsonValue; summary: JsonValue };
  expect(JSON.stringify(saved.state)).not.toContain("DO_NOT_CACHE");
  store.readSessionAccounting.mockResolvedValue(snapshot({ revision: 4, throughRevision: 4,
    checkpoint: { revision: 2, contextRevision: 0, ...saved },
    changes: [change("invocation", invocation("first", 30), 3), change("invocation", invocation("retry", 5), 4)],
  }));
  expect((await reader.current("session", turn)).statistics).toMatchObject({ providerInvocations: 2, totalTokens: 235, outputTokens: 35 });
  // Unchanged context uses the previous context cut; no history scan on this update.
  expect(store.listSessionMessages).toHaveBeenCalledTimes(1);
  for (const key of ["listSessionTurns", "listProviderInvocations", "listToolExecutions", "queryEvents"] as const) expect(store[key]).not.toHaveBeenCalled();
});

it("folds auxiliary usage checkpoints once and preserves missing usage through persistence", () => {
  const sources = new StatisticsSources("session");
  const call = (sequence: number, outputTokens?: number) => change("call", { id: String(sequence), scope: { sessionId: "session" }, payload: {
    callId: "call", purpose: "compaction", protocolId: "fake", providerId: "provider", modelId: "model", startedAt: 0,
    state: outputTokens === undefined ? "started" : "completed", sequence, counts: outputTokens === undefined ? {} : { inputTokens: 10, outputTokens },
  } }, sequence);
  for (const item of [call(1), call(3, 2), call(2, 1), call(3, 2)]) sources.apply(item);
  const restored = new StatisticsSources("session", sources.checkpoint());
  const result = projectConversationStatistics({ sessionId: "session" }, [], [], undefined, [], [...restored.calls.values()].map(call => call.record));
  expect(result).toMatchObject({ providerInvocations: 1, reportedInvocations: 1, totalTokens: 12 });
  sources.apply(change("call", { id: "unknown", scope: { sessionId: "session" }, payload: {
    callId: "unknown", purpose: "check", protocolId: "fake", providerId: "provider", modelId: "model", startedAt: 0, state: "started", sequence: 1, counts: {},
  } }, 4));
  expect(new StatisticsSources("session", sources.checkpoint()).calls.get("unknown")?.record.counts).toEqual({});
});

it.each([{}, undefined])("rebuilds a corrupt or missing fold without dropping earlier calls (%j)", async state => {
  const { store, reader } = setup();
  store.readSessionAccounting.mockResolvedValueOnce(snapshot({ revision: 3, checkpoint: { revision: 1, contextRevision: 0, summary: savedSummary(),
    ...(state === undefined ? {} : { state }) }, changes: [change("invocation", invocation("retry", 5), 3)] }))
    .mockResolvedValueOnce(snapshot({ revision: 3, changes: [change("turn", turn, 1), change("invocation", invocation("first"), 2), change("invocation", invocation("retry", 5), 3)] }));
  expect((await reader.current("session", turn)).statistics).toMatchObject({ totalTokens: 225, providerInvocations: 2 });
  expect(store.readSessionAccounting).toHaveBeenLastCalledWith({ sessionId: "session", version: 2, changes: true, afterRevision: 0 });
});

it("never publishes a raced checkpoint and bounds observation retries", async () => {
  const { store, reader } = setup();
  store.checkpointSessionAccounting.mockResolvedValue(false);
  const result = await reader.current("session", turn);
  expect(result).toEqual({ statisticsPending: true, statisticsRevision: 2 });
  expect(store.checkpointSessionAccounting).toHaveBeenCalledTimes(2);
  store.checkpointSessionAccounting.mockClear().mockResolvedValue(true);
  store.readSessionAccounting.mockResolvedValueOnce(snapshot({ checkpoint: { revision: 1, contextRevision: 0, summary: savedSummary(), state: {} } }))
    .mockResolvedValueOnce(snapshot());
  expect((await reader.current("session", turn)).statistics?.totalTokens).toBe(120);
  expect(store.readSessionAccounting).toHaveBeenLastCalledWith({ sessionId: "session", version: 2, changes: true, afterRevision: 0 });
});

it("retains the whole accepted snapshot while its context revision refreshes", async () => {
  const { store, reader } = setup();
  store.readSessionAccounting.mockResolvedValue(snapshot({ revision: 3, contextRevision: 3, checkpoint: {
    revision: 2, contextRevision: 0, summary: savedSummary(complete),
  } }));
  expect(await reader.cached("session", turn)).toEqual({ statistics: complete, statisticsPending: true, statisticsRevision: 2 });
});

it("keeps a failed optional summary read out of the canonical content path", async () => {
  const { store, reader } = setup();
  store.readSessionAccounting.mockRejectedValue(new Error("Unavailable read model"));
  expect(await reader.cached("session", turn)).toEqual({ statisticsPending: true, statisticsRevision: 0 });
  expect(store.listSessionMessages).not.toHaveBeenCalled();
  expect(store.checkpointSessionAccounting).not.toHaveBeenCalled();
});

it("pins all source pages to one revision and shares concurrent reads", async () => {
  const { store, reader } = setup();
  store.readSessionAccounting.mockResolvedValueOnce(snapshot({ changes: [change("turn", turn, 1)], throughRevision: 1, hasMore: true }))
    .mockResolvedValueOnce(snapshot({ changes: [change("invocation", invocation("first"), 2)] }));
  const [first, second] = await Promise.all([reader.current("session", turn), reader.current("session", turn)]);
  expect(first).toBe(second);
  expect(first.statistics?.totalTokens).toBe(120);
  expect(store.readSessionAccounting).toHaveBeenLastCalledWith({ sessionId: "session", version: 2, changes: true, afterRevision: 1, expectedRevision: 2 });
  expect(store.checkpointSessionAccounting).toHaveBeenCalledTimes(1);
});

it.each([
  ["openai-chat-completions", { inputTokens: 100, outputTokens: 20, metadata: { prompt_tokens_details: { cached_tokens: 80 }, completion_tokens_details: { reasoning_tokens: 5 }, private: "DO_NOT_CACHE" } }, 100, 20],
  ["anthropic-messages", { inputTokens: 10, cacheReadTokens: 70, cacheWriteTokens: 20, outputTokens: 20 }, 100, 20],
  ["gemini-generate-content", { inputTokens: 100, outputTokens: 15, reasoningTokens: 5 }, 100, 20],
] as const)("persists canonical %s counts without renormalizing or retaining raw metadata", async (protocol, usage, inputTokens, outputTokens) => {
  const sources = new StatisticsSources("session");
  const bound = { ...turn, executionBinding: statisticsBinding(protocol) };
  const native = { ...invocation("native"), state: "succeeded" as const, assistantMessageId: "answer", executionBindingDigest: bound.executionBinding.digest,
    responseCheckpoint: { usage, contextUsage: { inputTokens: 900, conversationTokens: 800, systemPromptTokens: 50, toolDefinitionTokens: 50 } } };
  sources.apply(change("turn", bound, 1));
  sources.apply(change("invocation", native, 2));
  const saved = sources.checkpoint();
  expect(JSON.stringify(saved)).not.toContain('"usage"');
  expect(JSON.stringify(saved)).not.toContain("DO_NOT_CACHE");
  const restored = new StatisticsSources("session", saved);
  const project = (records: StatisticsSources) => projectConversationStatistics({ sessionId: "session" }, [...records.invocations.values()], [], undefined, [...records.turns.values()]);
  expect(project(restored)).toEqual(project(sources));
  expect(project(restored)).toMatchObject({ inputTokens, outputTokens, totalTokens: inputTokens + outputTokens });
  const messages = [{ id: "answer", sessionId: "session", turnId: "turn", executionBindingDigest: bound.executionBinding.digest, sequence: 1,
    role: "assistant" as const, status: "completed" as const, content: [{ type: "text" as const, id: "text", text: "abcd" }], createdAt: 0, updatedAt: 0 }];
  const context = (records: StatisticsSources) => projectConversationContext({ turn: bound, invocations: [...records.invocations.values()], messages, activeEpoch: null, epochs: [] });
  expect(await context(restored)).toEqual(await context(sources));
  expect(await context(restored)).toMatchObject({ inputTokens: inputTokens + 5 });
});

it("never turns mismatched binding evidence into reported usage after persistence", () => {
  const sources = new StatisticsSources("session");
  sources.apply(change("turn", turn, 1));
  sources.apply(change("invocation", { ...invocation("wrong"), executionBindingDigest: "another-binding" }, 2));
  const restored = new StatisticsSources("session", sources.checkpoint());
  expect(projectConversationStatistics({ sessionId: "session" }, [...restored.invocations.values()], [], undefined, [...restored.turns.values()]))
    .toMatchObject({ providerInvocations: 1, reportedInvocations: 0 });
  expect(restored.invocations.get("wrong")?.counts).toEqual({});
});


it("keeps the previous whole snapshot when a new turn has no successful context anchor, including after reopening", async () => {
  const { store, reader } = setup();
  const next = { ...turn, id: "next" };
  const sources = new StatisticsSources("session");
  sources.apply(change("turn", turn, 1)); sources.apply(change("invocation", invocation("first"), 2));
  store.readSessionAccounting.mockResolvedValue(snapshot({ revision: 4, contextRevision: 4,
    checkpoint: { revision: 2, contextRevision: 0, summary: savedSummary(complete), state: sources.checkpoint() },
    changes: [change("turn", next, 3), change("invocation", { ...invocation("next"), turnId: "next", state: "dispatched" }, 4)],
  }));
  const previous = { statistics: complete, statisticsPending: true, statisticsRevision: 2 };
  expect(await reader.cached("session", next)).toEqual(previous);
  expect(await reader.current("session", next)).toEqual(previous);
  expect(store.listSessionMessages).not.toHaveBeenCalled();
  // Never persist a context-less current projection over a known complete one.
  expect(store.checkpointSessionAccounting).not.toHaveBeenCalled();
  expect(await new ConversationStatisticsReader(store as unknown as AppStore).cached("session", next)).toEqual(previous);
  expect(store.readSessionHistory).toHaveBeenCalledTimes(2); // Once per reader at this turn boundary.
  store.readSessionAccounting.mockRejectedValue(new Error("temporarily offline"));
  expect(await reader.cached("session", next)).toEqual(previous);
  expect(await reader.current("session", next)).toEqual(previous);
  expect(await reader.cached("other", { ...next, sessionId: "other" })).toEqual({ statisticsPending: true, statisticsRevision: 0 });
});

it.each(["model", "history"])("revokes stale context on a real %s change, retaining cumulative usage", async kind => {
  const { store, reader } = setup();
  const next = { ...turn, id: "replacement", executionBinding: { ...turn.executionBinding,
    modelEndpoint: { ...turn.executionBinding.modelEndpoint, ...(kind === "model" ? { endpointDigest: "changed-model" } : {}) } } };
  store.readSessionAccounting.mockResolvedValue(snapshot({ revision: 3, contextRevision: 3,
    checkpoint: { revision: 2, contextRevision: 0, summary: savedSummary(complete) },
  }));
  if (kind === "history") store.readSessionHistory.mockResolvedValue({ sessionId: "session", revisions: [{ id: "edit" }] });
  expect(await reader.cached("session", next)).toEqual({ statistics: summary, statisticsPending: true, statisticsRevision: 2 });
});

it("revokes the failure fallback after an empty, reset, corrupt or foreign successful read", async () => {
  for (const invalid of [snapshot({ hasUsage: false }), snapshot({ resetRevision: 3, revision: 3 }),
    snapshot({ checkpoint: { revision: 2, contextRevision: 0, summary: {} } }), snapshot({ sessionId: "foreign" })]) {
    const { store, reader } = setup();
    store.readSessionAccounting.mockResolvedValueOnce(snapshot({ checkpoint: { revision: 2, contextRevision: 0, summary: savedSummary(complete) } }));
    expect((await reader.cached("session", turn)).statistics).toEqual(complete);
    store.readSessionAccounting.mockResolvedValueOnce(invalid);
    expect((await reader.cached("session", turn)).statistics).toBeUndefined();
    store.readSessionAccounting.mockRejectedValue(new Error("offline"));
    expect((await reader.cached("session", turn)).statistics).toBeUndefined();
  }
});

it("retains an accepted snapshot on failed reads and bounded checkpoint races without inventing a newer revision", async () => {
  const { store, reader } = setup();
  const sources = new StatisticsSources("session");
  sources.apply(change("turn", turn, 1)); sources.apply(change("invocation", invocation("first"), 2));
  store.readSessionAccounting.mockResolvedValue(snapshot({ revision: 3, throughRevision: 3,
    checkpoint: { revision: 2, contextRevision: 0, summary: savedSummary(summary), state: sources.checkpoint() },
    changes: [change("invocation", invocation("retry", 5), 3)],
  }));
  store.checkpointSessionAccounting.mockResolvedValue(false);
  expect(await reader.current("session", turn)).toEqual({ statistics: summary, statisticsPending: true, statisticsRevision: 2 });
  expect(store.checkpointSessionAccounting).toHaveBeenCalledTimes(2);
  store.readSessionAccounting.mockRejectedValue(new Error("offline"));
  expect(await reader.current("session", turn)).toEqual({ statistics: summary, statisticsPending: true, statisticsRevision: 2 });
});


it("does not coalesce different turn/model readers into one projection", async () => {
  const { store, reader } = setup();
  const other = { ...turn, id: "other", executionBinding: { ...turn.executionBinding,
    modelEndpoint: { ...turn.executionBinding.modelEndpoint, endpointDigest: "another-model" } } };
  await Promise.all([reader.current("session", turn), reader.current("session", other)]);
  expect(store.checkpointSessionAccounting).toHaveBeenCalledTimes(2);
});

it("bounds fallback retention instead of keeping every visited session alive", async () => {
  const { store, reader } = setup();
  for (let index = 0; index < 33; index++) {
    const scoped = { ...turn, sessionId: `session-${index}` };
    store.readSessionAccounting.mockResolvedValue(snapshot({ sessionId: scoped.sessionId,
      checkpoint: { revision: 2, contextRevision: 0, summary: savedSummary(complete, scoped) } }));
    expect((await reader.cached(scoped.sessionId, scoped)).statistics).toEqual(complete);
  }
  store.readSessionAccounting.mockRejectedValue(new Error("offline"));
  expect((await reader.cached("session-0", { ...turn, sessionId: "session-0" })).statistics).toBeUndefined();
  expect((await reader.cached("session-32", { ...turn, sessionId: "session-32" })).statistics).toEqual(complete);
});

it("does not let a slower cached read erase a newer accepted context at the same accounting revision", async () => {
  const { store, reader } = setup();
  let release!: (value: SessionAccountingSnapshot) => void;
  store.readSessionAccounting.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const slow = reader.cached("session", turn);
  store.readSessionAccounting.mockResolvedValueOnce(snapshot({ contextRevision: 3,
    checkpoint: { revision: 2, contextRevision: 3, summary: savedSummary(complete) } }));
  const accepted = await reader.cached("session", turn);
  release(snapshot({ contextRevision: 3, checkpoint: { revision: 2, contextRevision: 0, summary: savedSummary(summary) } }));
  expect(await slow).toEqual(accepted);
  store.readSessionAccounting.mockRejectedValue(new Error("offline"));
  expect(await reader.cached("session", turn)).toEqual({ ...accepted, statisticsPending: true });
});

it("uses a verified reset watermark to clear statistics and rejects a slower pre-reset read", async () => {
  const { store, reader } = setup();
  let release!: (value: SessionAccountingSnapshot) => void;
  store.readSessionAccounting.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const slow = reader.cached("session", turn);
  store.readSessionAccounting.mockResolvedValueOnce(snapshot({ revision: 3, contextRevision: 3, resetRevision: 3, hasUsage: false }));
  const empty = await reader.cached("session", turn);
  expect(empty).toEqual({ statisticsPending: false, statisticsRevision: 3 });
  release(snapshot({ checkpoint: { revision: 2, contextRevision: 0, summary: savedSummary(complete) } }));
  expect((await slow).statistics).toBeUndefined();
});
