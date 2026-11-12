import { expect, it } from "vite-plus/test";
import type { ProviderInvocationRecord, ToolExecutionRecord, SessionTurnRecord } from "@wanex/protocol";
import { projectConversationStatistics } from "../src/conversation-statistics.js";

import { statisticsBinding } from "./statistics-fixture.js";
const binding = statisticsBinding();
function turn(id = "turn"): SessionTurnRecord {
  return { id, sessionId: "session", primaryInputId: "input", jobId: "job", state: "succeeded", executionBinding: binding, maxSteps: 20, createdAt: 0, updatedAt: 1000 };
}
function project(records: readonly ProviderInvocationRecord[], tools: readonly ToolExecutionRecord[] = [], context?: Parameters<typeof projectConversationStatistics>[3]) {
  return projectConversationStatistics(reference, records, tools, context, [turn(), turn("turn-two")]);
}
const reference = { sessionId: "session", turnId: "turn", inputId: "input", jobId: "job" };
function invocation(id: string, usage?: NonNullable<ProviderInvocationRecord["responseCheckpoint"]>["usage"]): ProviderInvocationRecord {
  return { ...reference, id, attemptId: "attempt", step: 1, invocationNumber: 1, executionBindingDigest: binding.digest, requestDigest: "private-request",
    inputResources: [], state: "succeeded", outputObserved: true, startedAt: 100, updatedAt: 400, finishedAt: 400,
    responseCheckpoint: { parts: [{ type: "text", id: "part", text: "PRIVATE_CONTENT" }], providerState: [], finish: { type: "finish", reason: "stop" }, ...(usage === undefined ? {} : { usage }) } };
}
it("counts exact physical invocations once and emits only numeric scoped statistics", () => {
  const first = invocation("one", { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, metadata: { private: "PRIVATE_METADATA" } });
  const second = invocation("two", { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 });
  const statistics = project([first, first, second, { ...first, id: "foreign", sessionId: "another-session" }]);
  expect(statistics).toEqual({ scope: "session", turns: 1, steps: 1, providerInvocations: 2, reportedInvocations: 2, inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheInputTokens: 100, totalTokens: 120, durationMs: 600 });
  expect(JSON.stringify(statistics)).not.toMatch(/PRIVATE|binding|private-request|turnId|metadata/);
});
it("does not turn missing usage or unfinished request timing into zero or complete totals", () => {
  const first = invocation("one", { inputTokens: 0, outputTokens: 0 });
  const { finishedAt: _finishedAt, responseCheckpoint: _checkpoint, ...second } = invocation("two");
  expect(project([first])).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  expect(project([first, { ...second, state: "dispatched" }])).toEqual({ scope: "session", turns: 1, steps: 1, providerInvocations: 2, reportedInvocations: 1, inputTokens: 0, outputTokens: 0, totalTokens: 0, durationMs: 300 });
  expect(project([])).toBeUndefined();
});

it("counts the whole session by distinct turns and steps and accepts a separately projected current context", () => {
  const first = invocation("one", { inputTokens: 10, outputTokens: 2 });
  const secondUsage = invocation("two", { inputTokens: 20, outputTokens: 3 });
  const second = {
    ...secondUsage,
    turnId: "turn-two",
    step: 2,
    startedAt: 500,
    updatedAt: 900,
    finishedAt: 900,
    responseCheckpoint: {
      ...secondUsage.responseCheckpoint!,
      contextUsage: {
        systemPromptTokens: 4,
        toolDefinitionTokens: 5,
        conversationTokens: 6,
        inputTokens: 15,
        contextWindowTokens: 100,
      },
      metrics: { timeToFirstTokenMs: 120 },
    },
  };
  const tool = { sessionId: "session", createdAt: 200, finishedAt: 350 } as ToolExecutionRecord;
  expect(project([first, second], [tool], second.responseCheckpoint.contextUsage)).toMatchObject({
    scope: "session",
    turns: 2,
    steps: 2,
    providerInvocations: 2,
    inputTokens: 30,
    outputTokens: 5,
    toolDurationMs: 150,
    ttftDurationMs: 120,
    ttftSteps: 1,
    decodeDurationMs: 280,
    decodeTokens: 3,
    contextUsage: {
      systemPromptTokens: 4,
      toolDefinitionTokens: 5,
      conversationTokens: 6,
      inputTokens: 15,
      contextWindowTokens: 100,
    },
  });
});

it("never pairs missing input and output across different calls or invents a cache denominator", () => {
  const records = [invocation("input", { inputTokens: 100, cacheReadTokens: 80 }), invocation("output", { outputTokens: 20 })];
  expect(project(records)).toMatchObject({ reportedInvocations: 0, inputTokens: 100, outputTokens: 20 });
  expect(project(records)?.totalTokens).toBeUndefined();
  const mixed = [...records, invocation("complete", { inputTokens: 50, outputTokens: 5 })];
  expect(project(mixed)).toMatchObject({ inputTokens: 150, outputTokens: 25, reportedInvocations: 1 });
  expect(project(mixed)?.totalTokens).toBeUndefined();
  expect(project(mixed)?.cacheInputTokens).toBeUndefined();
});
it("replaces updated evidence but includes separately billed retries and rejects mismatched bindings", () => {
  const first = invocation("one", { inputTokens: 100, outputTokens: 20 });
  const updated = { ...invocation("one", { inputTokens: 110, outputTokens: 30 }), updatedAt: 500 };
  expect(project([updated, first, invocation("retry", { inputTokens: 100, outputTokens: 5 })])).toMatchObject({ providerInvocations: 2, totalTokens: 245 });
  expect(project([{ ...first, executionBindingDigest: "other" }])?.inputTokens).toBeUndefined();
  expect(projectConversationStatistics(reference, [first])?.inputTokens).toBeUndefined();
});
it("does not publish a truncated sum when tokens overflow", () => {
  expect(project([invocation("one", { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 1 }), invocation("two", { inputTokens: 1, outputTokens: 1 })])?.totalTokens).toBeUndefined();
});

it("reconciles an eleven-call ledger without adding cache and reasoning twice", () => {
  const samples = [
    [5151,351,512,132], [5571,213,5120,56], [7396,317,5760,27],
    [8183,378,7680,128], [9452,3981,8448,646], [13643,124,9856,0],
    [13893,112,13696,10], [15605,580,13824,206], [16714,1020,16128,600],
    [18466,1596,17664,323], [20307,124,18688,0],
  ];
  const openai = statisticsBinding("openai-chat-completions");
  const records = samples.map(([inputTokens, outputTokens, cached_tokens, reasoning_tokens], index) => ({
    ...invocation(String(index), { inputTokens: inputTokens!, outputTokens: outputTokens!, metadata: { prompt_tokens_details: { cached_tokens: cached_tokens! }, completion_tokens_details: { reasoning_tokens: reasoning_tokens! } } }),
    step: index + 1, executionBindingDigest: openai.digest,
  }));
  const result = projectConversationStatistics(reference, records, [], undefined, [{ ...turn(), executionBinding: openai }]);
  expect(result).toMatchObject({ totalTokens: 143177, inputTokens: 134381, outputTokens: 8796, cacheReadTokens: 117376, cacheInputTokens: 134381, reasoningTokens: 2128 });
  expect(result!.cacheReadTokens! / result!.cacheInputTokens! * 100).toBeCloseTo(87.34568130911364);
});


it("includes auxiliary calls once, preserves unknown coverage and keeps context independent", () => {
  const context = { inputTokens: 40, systemPromptTokens: 10, toolDefinitionTokens: 10, conversationTokens: 20 };
  const check = { scope: { sessionId: "session", turnId: "turn" }, callId: "check", purpose: "goal_verification", protocolId: "fake", providerId: "provider", modelId: "model", state: "completed" as const, startedAt: 200, finishedAt: 400, counts: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0 } };
  const { finishedAt: _finishedAt, ...unknown } = check;
  const records = [invocation("main", { inputTokens: 100, outputTokens: 20, cacheReadTokens: 80 })];
  expect(projectConversationStatistics(reference, records, [], context, [turn()], [check, check, { ...unknown, callId: "unknown", state: "started", counts: {} }, { ...check, callId: "foreign", scope: { sessionId: "foreign" } }])).toMatchObject({
    turns: 1, steps: 1, providerInvocations: 3, reportedInvocations: 2, totalTokens: 132, inputTokens: 110, outputTokens: 22, cacheReadTokens: 80, cacheInputTokens: 110, durationMs: 500, contextUsage: context,
  });
});
