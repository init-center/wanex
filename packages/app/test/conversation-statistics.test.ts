import { expect, it } from "vitest";
import type { ProviderInvocationRecord } from "@wanex/protocol";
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
  expect(statistics).toEqual({ scope: "turn", providerInvocations: 2, reportedInvocations: 2, inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, durationMs: 600 });
  expect(JSON.stringify(statistics)).not.toMatch(/PRIVATE|binding|request|session|turnId|metadata/);
});
it("does not turn missing usage or unfinished request timing into zero or complete totals", () => {
  const first = invocation("one", { inputTokens: 0, outputTokens: 0 });
  const { finishedAt: _finishedAt, responseCheckpoint: _checkpoint, ...second } = invocation("two");
  expect(projectConversationStatistics(reference, [first])).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  expect(projectConversationStatistics(reference, [first, { ...second, state: "dispatched" }])).toEqual({ scope: "turn", providerInvocations: 2, reportedInvocations: 1 });
  expect(projectConversationStatistics(reference, [])).toBeUndefined();
});
