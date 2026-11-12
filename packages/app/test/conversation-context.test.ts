import { expect, it } from "vite-plus/test";
import type { ContextEpochRecord, ProviderInvocationRecord, SessionMessageRecord, SessionTurnRecord } from "@wanex/protocol";
import { statisticsBinding } from "./statistics-fixture.js";
import { contextTextDigest } from "@wanex/runtime/context";
import { projectConversationContext } from "../src/conversation-context.js";

const binding = statisticsBinding();
const turn: SessionTurnRecord = { id: "turn", sessionId: "session", primaryInputId: "input", jobId: "job", state: "succeeded", executionBinding: binding, maxSteps: 20, createdAt: 0, updatedAt: 200 };
function message(sequence: number, role: SessionMessageRecord["role"], text = "abcd"): SessionMessageRecord {
  return { id: `message-${sequence}`, sessionId: "session", turnId: "turn", executionBindingDigest: binding.digest, sequence, role, status: "completed", content: [{ type: "text", id: `text-${sequence}`, text }], createdAt: 0, updatedAt: 0 };
}
const contextUsage = { systemPromptTokens: 1190, toolDefinitionTokens: 3493, conversationTokens: 10069, inputTokens: 14752, contextWindowTokens: 1000000 };
function invocation(assistantMessageId = "message-2"): ProviderInvocationRecord {
  return { id: "one", sessionId: "session", turnId: "turn", inputId: "input", jobId: "job", attemptId: "attempt", step: 1, invocationNumber: 1, executionBindingDigest: binding.digest, requestDigest: "request", inputResources: [], state: "succeeded", outputObserved: true, startedAt: 100, updatedAt: 200, finishedAt: 200, assistantMessageId,
    responseCheckpoint: { parts: [], providerState: [], finish: { type: "finish", reason: "stop" }, contextUsage, usage: { inputTokens: 20307, outputTokens: 124 } } };
}
function epoch(activatedAt: number): ContextEpochRecord {
  return { id: "epoch", sessionId: "session", jobId: "compact", state: "active", generationState: "succeeded", generationAttempt: 1, maxProviderAttempts: 1, sourceHeadSequence: 3, sourceHeadMessageId: "message-3", cutSequence: 2, cutMessageId: "message-2", retainedFromSequence: 3, retainedFromMessageId: "message-3", sourceDigest: "source", policy: {}, policyDigest: "policy", modelEndpoint: binding.modelEndpoint, requestDigest: "request", summary: "memo", summaryDigest: contextTextDigest("memo"), tokenEstimateBefore: 213, tokenEstimateAfter: 27, tokenSavings: 186, createdAt: 0, activatedAt, updatedAt: activatedAt };
}
const project = (overrides: Partial<Parameters<typeof projectConversationContext>[0]> = {}) => projectConversationContext({ turn, invocations: [invocation()], messages: [message(1, "user"), message(2, "assistant")], epochs: [], activeEpoch: null, ...overrides });

it("anchors to the actual prompt, then accounts for returned content and later tools without summing billed usage", async () => {
  expect(await project()).toMatchObject({ inputTokens: 20312, conversationTokens: 10074 });
  expect(await project({ messages: [message(1, "user"), message(2, "assistant"), message(3, "tool", "abcdefgh")] })).toMatchObject({ inputTokens: 20318 });
  const missing = invocation();
  expect(await project({ invocations: [{ ...missing, responseCheckpoint: { ...missing.responseCheckpoint!, usage: {} } }] })).toMatchObject({ inputTokens: 14757 });
});
it("uses the newest valid request after tools, never an older sample from another model or replaced history", async () => {
  const newer = { ...invocation("message-4"), id: "two", startedAt: 300, step: 2, responseCheckpoint: { ...invocation().responseCheckpoint!, usage: { inputTokens: 30000, outputTokens: 2 } } };
  const messages = [message(1, "user"), message(2, "assistant"), message(3, "tool"), message(4, "assistant")];
  expect(await project({ invocations: [newer, invocation()], messages })).toMatchObject({ inputTokens: 30005 });
  expect(await project({ messages: [message(1, "user")] })).toBeUndefined();
  expect(await project({ turn: { ...turn, id: "replacement-turn" } })).toBeUndefined();
  expect(await project({ turn: { ...turn, executionBinding: { ...binding, digest: "new-model" } } })).toBeUndefined();
  expect(await project({ invocations: [{ ...invocation(), sessionId: "foreign" }] })).toBeUndefined();
});
it("projects a signed compaction delta and reconstructs an already compacted request without double compression", async () => {
  const messages = [message(1, "user", "a".repeat(400)), message(2, "assistant", "b".repeat(400)), message(3, "user"), message(4, "assistant")];
  const active = epoch(300);
  // Summary: 4 message overhead + ceil(55 / 4) = 18; replaces two 104-token messages.
  const summaryTokens = 4 + Math.ceil("[Semantic checkpoint through message sequence 2]\nmemo".length / 4);
  const compacted = await project({ invocations: [invocation("message-4")], messages, activeEpoch: active, epochs: [active] });
  expect(compacted?.inputTokens).toBe(20307 + summaryTokens + 5 - 208);
  const previous = { ...active, activatedAt: 50 };
  expect(await project({ invocations: [invocation("message-4")], messages, activeEpoch: previous, epochs: [previous] })).toMatchObject({ inputTokens: 20312 });
});
it("omits a meter when epoch evidence is pruned, inconsistent or invalid instead of breaking the conversation", async () => {
  const active = epoch(50);
  expect(await project({ activeEpoch: active, epochs: [active] })).toBeUndefined();
  expect(await project({ activeEpoch: { ...active, summaryDigest: "wrong" } })).toBeUndefined();
  const { summary: _summary, ...pruned } = active;
  expect(await project({ epochs: [pruned] })).toBeUndefined();
});

it("counts guidance admitted during the request as new context even when it precedes the answer", async () => {
  expect(await project({ invocations: [invocation("message-3")], messages: [message(1, "user"), { ...message(2, "user"), createdAt: 150 }, message(3, "assistant")] })).toMatchObject({ inputTokens: 20317 });
});
