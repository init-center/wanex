import { expect, it } from "vite-plus/test";
import type { ProviderInvocationRecord, ToolExecutionRecord } from "@wanex/protocol";
import { projectConversationStatistics } from "../src/conversation-statistics.js";

const reference = { sessionId: "session", turnId: "turn", inputId: "input", jobId: "job" };
function invocation(id: string, usage?: NonNullable<ProviderInvocationRecord["responseCheckpoint"]>["usage"]): ProviderInvocationRecord {
  return { ...reference, id, attemptId: "attempt", step: 1, invocationNumber: 1, executionBindingDigest: "private-binding", requestDigest: "private-request",
    inputResources: [], state: "succeeded", outputObserved: true, startedAt: 100, updatedAt: 400, finishedAt: 400,
    responseCheckpoint: { parts: [{ type: "text", id: "part", text: "PRIVATE_CONTENT" }], providerState: [], finish: { type: "finish", reason: "stop" }, ...(usage === undefined ? {} : { usage }) } };
}
it("counts exact physical invocations once and emits only numeric scoped statistics", () => {
  const first = invocation("one", { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, metadata: { private: "PRIVATE_METADATA" } });
  const second = invocation("two", { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 });
  const statistics = projectConversationStatistics(reference, [first, first, second, { ...first, id: "foreign", sessionId: "another-session" }]);
  expect(statistics).toEqual({ scope: "session", turns: 1, steps: 1, providerInvocations: 2, reportedInvocations: 2, inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, durationMs: 600 });
  expect(JSON.stringify(statistics)).not.toMatch(/PRIVATE|binding|private-request|turnId|metadata/);
});
it("does not turn missing usage or unfinished request timing into zero or complete totals", () => {
  const first = invocation("one", { inputTokens: 0, outputTokens: 0 });
  const { finishedAt: _finishedAt, responseCheckpoint: _checkpoint, ...second } = invocation("two");
  expect(projectConversationStatistics(reference, [first])).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  expect(projectConversationStatistics(reference, [first, { ...second, state: "dispatched" }])).toEqual({ scope: "session", turns: 1, steps: 1, providerInvocations: 2, reportedInvocations: 1, inputTokens: 0, outputTokens: 0, durationMs: 300 });
  expect(projectConversationStatistics(reference, [])).toBeUndefined();
});

it("counts the whole session by distinct turns and steps and keeps the latest context estimate", () => {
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
  expect(projectConversationStatistics(reference, [first, second], [tool])).toMatchObject({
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

it("refreshes the context estimate after an activated summary without rewriting billed usage or a newer request", () => {
  const record = invocation("one", { inputTokens: 10000, outputTokens: 300 });
  const records = [{ ...record, responseCheckpoint: { ...record.responseCheckpoint!, contextUsage: {
    systemPromptTokens: 100, toolDefinitionTokens: 200, conversationTokens: 9000, inputTokens: 9300, contextWindowTokens: 100000,
  } } }];
  const compressed = projectConversationStatistics(reference, records, [], { activatedAt: 200, conversationTokens: 1000 });
  expect(compressed).toMatchObject({ inputTokens: 10000, outputTokens: 300, contextUsage: { systemPromptTokens: 100, toolDefinitionTokens: 200, conversationTokens: 1000, inputTokens: 1300 } });
  const newer = projectConversationStatistics(reference, records, [], { activatedAt: 50, conversationTokens: 1 });
  expect(newer?.contextUsage?.inputTokens).toBe(9300);
});
