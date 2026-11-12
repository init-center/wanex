import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { afterEach, beforeEach, expect, it } from "vite-plus/test"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import { WanexAgentRunner } from "../src/execution/core/runner.js"
import { AgentRunnerExecutionContext } from "../src/execution/core/runner-context.js"
import { FakeProviderAdapter, type ProviderAdapter, type ProviderEvent, type ProviderRequest } from "../src/provider/index.js"
import { createStartedTurn, type StartedTurnFixture } from "./durable-turn-test-fixture.js"
import { createTurnExecutionBinding } from "../src/execution/turn-binding.js"
import { fakeModelEndpoint } from "./model-endpoint-fixture.js"

let storage: StorageTestStore, directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "wanex-output-continuation-"))
  storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: directory,
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") })
})
afterEach(async () => { await storage.dispose(); await rm(directory, { recursive: true, force: true }) })

function scripted(events: (call: number) => ProviderEvent[]) {
  const base = new FakeProviderAdapter({ responseText: "unused" })
  const requests: ProviderRequest[] = []
  const provider: ProviderAdapter = { ...base, buildReplayMessages: messages => base.buildReplayMessages(messages),
    async *stream(request) { requests.push(request); yield* events(requests.length) } }
  return { provider, requests }
}
const length = (text: string): ProviderEvent[] => [
  { type: "text_delta", partId: "answer", delta: text },
  { type: "usage", usage: { inputTokens: 100, outputTokens: 200 } },
  { type: "finish", reason: "length" }
]
const answer: ProviderEvent[] = [{ type: "text_delta", partId: "answer", delta: "Finished" }, { type: "finish", reason: "stop" }]

it.each([
  ["stop", "empty_response", []],
  ["stop", "empty_response", [{ type: "reasoning_delta", partId: "thought", delta: "Still thinking" }]],
  ["content_filter", "content_filter", [{ type: "text_delta", partId: "answer", delta: "Partial" }]],
  ["other", "incomplete_response", [{ type: "text_delta", partId: "answer", delta: "Partial" }]]
] as const)("records %s as %s without false success", async (reason, code, parts) => {
  const f = await createStartedTurn(storage, { suffix: "unfinished" })
  const { provider, requests } = scripted(() => [...parts, { type: "usage", usage: { outputTokens: 17 } }, { type: "finish", reason }])
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("failed")
  expect("settlement" in result && result.settlement.turn.error).toMatchObject({ code })
  expect(requests).toHaveLength(1)
  expect((await storage.listProviderInvocations({ turnId: f.execution.turnId }))[0]?.responseCheckpoint).toMatchObject({ finish: { reason }, usage: { outputTokens: 17 } })
})

it("bounds automatic continuation across distinct partial answers and respects an explicit limit", async () => {
  for (const explicit of [undefined, 256]) {
    const f = await createStartedTurn(storage, { suffix: `bounded_${explicit}`, maxSteps: 8,
      ...(explicit === undefined ? {} : { maxOutputTokens: explicit }) })
    const { provider, requests } = scripted(call => length(`Partial ${call}`))
    const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
    expect(result.outcome).toBe("failed")
    expect("settlement" in result && result.settlement.turn.error).toMatchObject({ code: "output_limit" })
    expect(requests).toHaveLength(explicit === undefined ? 3 : 1)
    expect(requests.every(request => request.maxOutputTokens === explicit)).toBe(true)
  }
})

it("discards all truncated tool arguments, including a valid JSON prefix, before continuing", async () => {
  const f = await createStartedTurn(storage, { suffix: "truncated_tool" })
  const { provider, requests } = scripted(call => call === 1 ? [
    { type: "tool_call_start", index: 0, toolCallId: "never_execute" },
    { type: "tool_call_delta", toolCallId: "never_execute", toolNameDelta: "write_file", inputJsonDelta: "{}" },
    { type: "finish", reason: "length" }
  ] : answer)
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("succeeded")
  expect(requests).toHaveLength(2)
  expect(await storage.listToolExecutions({ turnId: f.execution.turnId })).toEqual([])
  expect(requests[1]?.messages.flatMap(message => message.content).some(part => part.type === "tool_call")).toBe(false)
})

async function takeover(f: StartedTurnFixture) {
  await f.session.heartbeatJob({ jobId: f.execution.jobId, workerId: f.execution.workerId, leaseToken: f.execution.leaseToken, leaseMs: 1 })
  await delay(15)
  const workerId = "recovered_worker"
  const job = await f.session.claimJob({ workerId, leaseMs: 60_000, kinds: ["session.turn"] })
  if (job?.leaseToken === undefined) throw new Error("missing recovered lease")
  const started = await f.session.startTurnAttempt({ ...f.execution, workerId, leaseToken: job.leaseToken })
  return { ...f.execution, attemptId: started.attempt.id, workerId, leaseToken: job.leaseToken }
}

it.each([false, true])("recovers a truncated response with publication=%s without replay or counter reset", async published => {
  const f = await createStartedTurn(storage, { suffix: `recovery_${published}`, maxSteps: 8 })
  const { provider, requests } = scripted(call => length(`Partial ${call}`))
  const context = new AgentRunnerExecutionContext({ session: f.session, provider })
  for (let step = 1; step <= 3; step++) {
    const completion = await context.runProviderCompletion(() => context.buildReplayMessages(f.execution.sessionId), undefined, f.execution, step, async () => {})
    if (step < 3 || published) await f.session.finishProviderInvocation({ ...f.execution,
      invocationId: completion.invocationId, outcome: "succeeded", assistantMessage: completion.response.parts, providerState: completion.response.providerState })
  }
  const execution = await takeover(f)
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("failed")
  expect("settlement" in result && result.settlement.turn.error).toMatchObject({ code: "output_limit" })
  expect(requests).toHaveLength(3)
  expect((await f.session.listMessages({ sessionId: execution.sessionId })).filter(message => message.role === "assistant")).toHaveLength(3)
})

it("cancellation after a durable truncated response prevents continuation", async () => {
  const f = await createStartedTurn(storage, { suffix: "cancel_truncated" })
  const { provider, requests } = scripted(() => length("Partial"))
  const context = new AgentRunnerExecutionContext({ session: f.session, provider })
  await context.runProviderCompletion(() => context.buildReplayMessages(f.execution.sessionId), undefined, f.execution, 1, async () => {})
  await f.session.requestTurnCancel({ ...f.execution, reason: "user" })
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("cancelled")
  expect(requests).toHaveLength(1)
})

it("native settlement rejects a truncated response even if the caller requests success", async () => {
  const f = await createStartedTurn(storage, { suffix: "native_success_guard" })
  const { provider } = scripted(() => length("Partial"))
  const context = new AgentRunnerExecutionContext({ session: f.session, provider })
  const saved = await context.runProviderCompletion(() => context.buildReplayMessages(f.execution.sessionId), undefined, f.execution, 1, async () => {})
  await expect(f.session.settleTurn({ ...f.execution, outcome: "succeeded", providerInvocationId: saved.invocationId,
    assistantMessage: saved.response.parts, providerState: saved.response.providerState, result: { finishReason: "stop" } })).rejects.toThrow(/incomplete/)
})

it("atomically admits only one append to a terminal head and preserves the source history", async () => {
  const f = await createStartedTurn(storage, { suffix: "append_source", maxOutputTokens: 256 })
  const { provider } = scripted(() => length("Partial"))
  await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  const before = await f.session.listMessages({ sessionId: f.execution.sessionId })
  const submit = (key: string) => f.session.submitTurn({ sessionId: f.execution.sessionId, principalId: f.execution.principalId,
    idempotencyKey: key, expectedTurnId: f.execution.turnId, content: [{ type: "text", id: key, text: "Continue" }],
    executionBinding: createTurnExecutionBinding({ modelEndpoint: fakeModelEndpoint("append_source") }) })
  const results = await Promise.allSettled([submit("append-a"), submit("append-b")])
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1)
  expect(results.filter(result => result.status === "rejected")).toHaveLength(1)
  expect(await f.session.listMessages({ sessionId: f.execution.sessionId })).toEqual(before)
  expect((await f.session.readHistory(f.execution.sessionId)).revisions).toEqual([])
})

const malformedCall = (): ProviderEvent[] => [
  { type: "reasoning_delta", partId: "thought", delta: "Keep the existing report" },
  { type: "tool_call_start", index: 0, toolCallId: "valid_sibling" },
  { type: "tool_call_delta", toolCallId: "valid_sibling", toolNameDelta: "write_file", inputJsonDelta: "{}" },
  { type: "tool_call_end", toolCallId: "valid_sibling" },
  { type: "tool_call_start", index: 1, toolCallId: "invalid_call" },
  { type: "tool_call_delta", toolCallId: "invalid_call", toolNameDelta: "write_file", inputJsonDelta: '{"secret":"not persisted",' },
  { type: "tool_call_end", toolCallId: "invalid_call" },
  { type: "usage", usage: { inputTokens: 123, outputTokens: 456 } },
  { type: "finish", reason: "tool_calls" }
]

it("corrects a complete malformed batch without executing any sibling or losing usage", async () => {
  const f = await createStartedTurn(storage, { suffix: "invalid_batch", maxSteps: 8 })
  const { provider, requests } = scripted(call => call === 1 ? malformedCall() : answer)
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("succeeded")
  expect(requests).toHaveLength(2)
  expect(await storage.listToolExecutions({ turnId: f.execution.turnId })).toEqual([])
  const saved = (await storage.listProviderInvocations({ turnId: f.execution.turnId }))[0]!.responseCheckpoint!
  expect(saved).toMatchObject({ rejectedToolCall: { index: 1, code: "invalid_json" }, usage: { inputTokens: 123, outputTokens: 456 } })
  expect(JSON.stringify(saved)).not.toContain("not persisted")
  expect(requests[1]!.messages.flatMap(message => message.content).some(part => part.type === "tool_call")).toBe(false)
  expect(JSON.stringify(requests[1]!.messages)).toContain("valid JSON object")
})

it.each([false, true])("bounds malformed correction durably across takeover=%s", async takeoverLease => {
  const f = await createStartedTurn(storage, { suffix: `invalid_bound_${takeoverLease}`, maxSteps: 8 })
  const { provider, requests } = scripted(malformedCall)
  if (takeoverLease) {
    const context = new AgentRunnerExecutionContext({ session: f.session, provider })
    for (let step = 1; step <= 3; step++) {
      const completion = await context.runProviderCompletion(() => context.buildReplayMessages(f.execution.sessionId), undefined, f.execution, step, async () => {})
      if (step < 3) await f.session.finishProviderInvocation({ ...f.execution, invocationId: completion.invocationId,
        outcome: "succeeded", assistantMessage: completion.response.parts, providerState: completion.response.providerState })
    }
  }
  const execution = takeoverLease ? await takeover(f) : f.execution
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("failed")
  expect("settlement" in result && result.settlement.turn.error).toMatchObject({ code: "invalid_tool_call" })
  expect(requests).toHaveLength(3)
  expect(await storage.listToolExecutions({ turnId: execution.turnId })).toEqual([])
})

it("rejects forged success and respects cancellation after a malformed checkpoint", async () => {
  const f = await createStartedTurn(storage, { suffix: "invalid_cancel" })
  const { provider, requests } = scripted(malformedCall)
  const context = new AgentRunnerExecutionContext({ session: f.session, provider })
  const saved = await context.runProviderCompletion(() => context.buildReplayMessages(f.execution.sessionId), undefined, f.execution, 1, async () => {})
  await expect(f.session.settleTurn({ ...f.execution, outcome: "succeeded", providerInvocationId: saved.invocationId,
    assistantMessage: saved.response.parts, providerState: saved.response.providerState, result: { finishReason: "stop" } })).rejects.toThrow(/incomplete/)
  await f.session.requestTurnCancel({ ...f.execution, reason: "user" })
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("cancelled")
  expect(requests).toHaveLength(1)
})

it.each(["[]", "null", "42"])("rejects non-object tool input %s as correction evidence", async raw => {
  const f = await createStartedTurn(storage, { suffix: `non_object_${raw.replace(/[^a-z0-9]/g, "a")}`, maxSteps: 4 })
  const { provider, requests } = scripted(call => call === 1 ? [
    { type: "tool_call_start", index: 0, toolCallId: "non_object" },
    { type: "tool_call_delta", toolCallId: "non_object", toolNameDelta: "write_file", inputJsonDelta: raw },
    { type: "tool_call_end", toolCallId: "non_object" }, { type: "finish", reason: "tool_calls" }
  ] : answer)
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("succeeded")
  expect(requests).toHaveLength(2)
  expect((await storage.listProviderInvocations({ turnId: f.execution.turnId }))[0]!.responseCheckpoint)
    .toMatchObject({ rejectedToolCall: { code: "invalid_object" } })
})

it("requires explicit action to abandon incomplete Provider output, retaining the ambiguous invocation", async () => {
  const f = await createStartedTurn(storage, { suffix: "explicit_provider_abandon" })
  const { provider, requests } = scripted(() => [{ type: "text_delta", partId: "partial", delta: "incomplete" }])
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("recovery_required")
  const submit = () => f.session.submitTurn({ sessionId: f.execution.sessionId, principalId: f.execution.principalId,
    idempotencyKey: "after_abandon", expectedTurnId: f.execution.turnId, content: [{ type: "text", id: "after_abandon_input", text: "Continue" }],
    executionBinding: createTurnExecutionBinding({ modelEndpoint: fakeModelEndpoint("explicit_provider_abandon") }) })
  await expect(submit()).rejects.toThrow(/append target is no longer the latest terminal turn/)
  await expect(f.session.requestTurnCancel({ ...f.execution, sessionId: "wrong", reason: "user" })).rejects.toThrow(/identity/)
  const cancelled = await f.session.requestTurnCancel({ ...f.execution, reason: "user continues without replay" })
  expect(cancelled.turn).toMatchObject({ state: "failed", error: { code: "provider_response_abandoned" } })
  const invocations = await storage.listProviderInvocations({ turnId: f.execution.turnId })
  expect(invocations[0]).toMatchObject({ state: "ambiguous" })
  await expect(submit()).resolves.toBeDefined()
  expect(requests).toHaveLength(1)
})

it("does not abandon Provider recovery when a published tool call has no settled execution", async () => {
  const f = await createStartedTurn(storage, { suffix: "orphan_call_guard" })
  const base = new FakeProviderAdapter({ responseText: "unused" })
  const provider: ProviderAdapter = { ...base, buildReplayMessages: messages => base.buildReplayMessages(messages),
    async *stream() {
      await f.session.appendMessage({ ...f.execution, role: "assistant", idempotencyKey: "unregistered_call",
        content: [{ type: "tool_call", id: "orphan", toolCallId: "orphan", toolName: "write_file", input: {} }] })
      yield { type: "text_delta", partId: "partial", delta: "incomplete" }
    } }
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("recovery_required")
  await expect(f.session.requestTurnCancel({ ...f.execution, reason: "discard missing Provider response" })).rejects.toThrow(/uncertain tool or media effects/)
  expect((await storage.listSessionTurns({ sessionId: f.execution.sessionId }))[0]!.state).toBe("recovery_required")
})
