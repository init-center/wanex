import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it } from "vite-plus/test"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import { WanexAgentRunner } from "../src/execution/core/runner.js"
import { FakeProviderAdapter, type ProviderAdapter, type ProviderEvent, type ProviderRequest } from "../src/provider/index.js"
import { createStartedTurn } from "./durable-turn-test-fixture.js"
import { AllowAllToolsPolicy, ToolRegistry, createToolRuntimeBinding, jsonToolResultContent } from "../src/tools/index.js"

let storage: StorageTestStore, directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "wanex-provider-retry-"))
  storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: directory,
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") })
})
afterEach(async () => { await storage.dispose(); await rm(directory, { recursive: true, force: true }) })

function scripted(events: (number: number) => ProviderEvent[]) {
  const base = new FakeProviderAdapter({ responseText: "unused" })
  const requests: ProviderRequest[] = []
  const provider: ProviderAdapter = { ...base, buildReplayMessages: messages => base.buildReplayMessages(messages),
    async *stream(request) { requests.push(request); yield* events(requests.length) } }
  return { provider, requests }
}
const broken: ProviderEvent[] = [
  { type: "reasoning_delta", partId: "thought", delta: "Partial reasoning" },
  { type: "tool_call_start", index: 0, toolCallId: "incomplete_call" },
  { type: "tool_call_delta", toolCallId: "incomplete_call", toolNameDelta: "write_file", inputJsonDelta: '{"content":' },
  { type: "error", error: { category: "network", message: "terminated", retryable: true, providerId: "fake", modelId: "fake", phase: "stream" } }
]
const answer: ProviderEvent[] = [{ type: "text_delta", partId: "answer", delta: "Recovered answer" }, { type: "finish", reason: "stop" }]

it.each(["network", "timeout"] as const)("retries a received %s interruption without publishing or executing incomplete calls", async category => {
  const f = await createStartedTurn(storage, { suffix: "stream_retry" })
  const { provider, requests } = scripted(n => n === 1 ? [...broken.slice(0, -1), { type: "error", error: {
    category, message: "interrupted", retryable: true, providerId: "fake", modelId: "fake", phase: "stream"
  } }] : answer)
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("succeeded")
  expect(requests).toHaveLength(2)
  expect(requests[1]?.messages).toEqual(requests[0]?.messages)
  expect(await storage.listToolExecutions({ turnId: f.execution.turnId })).toEqual([])
  const invocations = await storage.listProviderInvocations({ turnId: f.execution.turnId })
  expect(invocations.map(p => p.state)).toEqual(["interrupted", "succeeded"])
  expect(invocations[0]).toMatchObject({ outputObserved: true, error: { category } })
  expect(invocations[0]?.responseCheckpoint).toBeUndefined()
  expect((await f.session.listMessages({ sessionId: f.execution.sessionId })).filter(m => m.role === "assistant")).toHaveLength(1)
})

it("exhausts the persisted request bound as an actionable connection failure", async () => {
  const f = await createStartedTurn(storage, { suffix: "stream_exhaustion" })
  const { provider, requests } = scripted(() => broken)
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(requests).toHaveLength(6)
  expect(result.outcome).toBe("failed")
  expect("settlement" in result && result.settlement.turn.error).toMatchObject({ code: "provider_connection_lost" })
  expect((await storage.listProviderInvocations({ turnId: f.execution.turnId })).map(p => p.invocationNumber)).toEqual([1,2,3,4,5,6])
})

it("retains terminal protocol/authentication failures without retry", async () => {
  for (const category of ["protocol", "authentication", "aborted"] as const) {
    const f = await createStartedTurn(storage, { suffix: `no_retry_${category}` })
    const { provider, requests } = scripted(() => [...broken.slice(0,1), {
      type: "error", error: { category, message: "stop", retryable: false, providerId: "fake", modelId: "fake", phase: "stream" }
    }])
    expect((await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })).outcome).toBe("recovery_required")
    expect(requests).toHaveLength(1)
  }
})

it("native authority rejects interruption for image routes, checkpoints, wrong identities and unregistered tools", async () => {
  const { fakeModelEndpoint } = await import("./model-endpoint-fixture.js")
  for (const kind of ["image", "checkpoint", "identity", "orphan", "protocol"] as const) {
    const endpoint = fakeModelEndpoint(kind)
    const f = await createStartedTurn(storage, { suffix: `interruption_guard_${kind}`,
      modelEndpoint: kind === "image" ? { ...endpoint, model: { ...endpoint.model, outputModalities: ["text", "image"] } } : endpoint })
    const { provider } = scripted(() => answer)
    let invocationId: string
    if (kind === "checkpoint") {
      const { AgentRunnerExecutionContext } = await import("../src/execution/core/runner-context.js")
      const context = new AgentRunnerExecutionContext({ session: f.session, provider })
      invocationId = (await context.runProviderCompletion(() => context.buildReplayMessages(f.execution.sessionId), undefined, f.execution, 1, async () => {})).invocationId
    } else {
      const invocation = await f.session.beginProviderInvocation({ ...f.execution, step: 1, invocationNumber: 1, requestDigest: "guard", inputResources: [] })
      invocationId = invocation.id
      await f.session.markProviderInvocationOutput({ ...f.execution, invocationId })
      if (kind === "orphan") await f.session.appendMessage({ ...f.execution, role: "assistant", content: [{ type: "tool_call", id: "orphan", toolCallId: "orphan", toolName: "write_file", input: {} }], idempotencyKey: "orphan" })
    }
    const finish = f.session.finishProviderInvocation({ ...f.execution,
      ...(kind === "identity" ? { inputId: "foreign" } : {}), invocationId, outcome: "interrupted",
      error: { category: kind === "protocol" ? "protocol" : "network", phase: "stream", message: "terminated", retryable: true }
    })
    if (kind === "identity") await expect(finish).resolves.toBeNull()
    else await expect(finish).rejects.toThrow()
    const current = (await storage.listProviderInvocations({ turnId: f.execution.turnId }))[0]!
    expect(current.state).toBe(kind === "checkpoint" ? "output_ready" : "output_observed")
  }
})

it("honors durable cancellation during Retry-After without dispatching another request", async () => {
  const f = await createStartedTurn(storage, { suffix: "cancel_backoff" })
  const { provider, requests } = scripted(() => [{ type: "error", error: {
    category: "rate_limit", message: "wait", retryable: true, retryAfterMs: 30_000,
    providerId: "fake", modelId: "fake", phase: "request"
  } }])
  let ready!: () => void
  const waiting = new Promise<void>(resolve => { ready = resolve })
  const result = new WanexAgentRunner({ session: f.session, provider,
    observeExecutionStage: event => { if (event.stage === "provider_reconnecting") ready() }
  }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  await waiting
  await f.session.requestTurnCancel({ ...f.execution, reason: "cancel reconnect" })
  expect((await result).outcome).toBe("cancelled")
  expect(requests).toHaveLength(1)
})

it("honors Retry-After before the next physical request", async () => {
  const f = await createStartedTurn(storage, { suffix: "retry_after" })
  const { provider, requests } = scripted(n => n === 1 ? [{ type: "error", error: {
    category: "server", message: "retry", retryable: true, retryAfterMs: 500,
    providerId: "fake", modelId: "fake", phase: "request"
  } }] : answer)
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("succeeded"); expect(requests).toHaveLength(2)
  const invocations = await storage.listProviderInvocations({ turnId: f.execution.turnId })
  expect(invocations[1]!.startedAt - invocations[0]!.finishedAt!).toBeGreaterThanOrEqual(500)
})

it.each([true, false])("retains the exhausted retry counter through lease takeover with partial output=%s", async partial => {
  const { AgentRunnerExecutionContext } = await import("../src/execution/core/runner-context.js")
  const { setTimeout: delay } = await import("node:timers/promises")
  const f = await createStartedTurn(storage, { suffix: "retry_takeover" })
  const { provider, requests } = scripted(() => partial ? broken : broken.slice(-1))
  const context = new AgentRunnerExecutionContext({ session: f.session, provider })
  await expect(context.runProviderCompletion(() => context.buildReplayMessages(f.execution.sessionId), undefined, f.execution, 1, async () => {})).rejects.toMatchObject({ code: "provider_connection_lost" })
  await f.session.heartbeatJob({ ...f.execution, leaseMs: 1 }); await delay(15)
  const workerId = "retry_takeover_worker"
  const job = await f.session.claimJob({ workerId, leaseMs: 60_000, kinds: ["session.turn"] })
  expect(job?.id).toBe(f.execution.jobId)
  const leaseToken = job!.leaseToken!
  const started = await f.session.startTurnAttempt({ ...f.execution, workerId, leaseToken })
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: { ...f.execution, attemptId: started.attempt.id, workerId, leaseToken }, heartbeat: async () => {} })
  expect(result.outcome).toBe("failed"); expect(requests).toHaveLength(6)
})

it("retains a completed file write and its result through a later interrupted request without executing it twice", async () => {
  const f = await createStartedTurn(storage, { suffix: "retry_write" })
  const path = join(directory, "once.md")
  let writes = 0
  const tools = new ToolRegistry()
  tools.register({ name: "write_file", description: "Write fixture", inputSchema: { type: "object" },
    risk: "mutating", idempotent: false, concurrency: "exclusive", resultMode: "immediate",
    runtimeBinding: createToolRuntimeBinding({ implementationId: "wanex.test.retry-write", implementationRevision: "1" }),
    async invoke(invocation) { writes++; await writeFile(path, "once\n");
      return { outcome: "succeeded", toolCallId: invocation.toolCallId, content: jsonToolResultContent({ written: true }) }
    } })
  const { provider, requests } = scripted(n => n === 1 ? [
    { type: "tool_call_start", index: 0, toolCallId: "write_once" },
    { type: "tool_call_delta", toolCallId: "write_once", toolNameDelta: "write_file", inputJsonDelta: "{}" },
    { type: "tool_call_end", toolCallId: "write_once" }, { type: "finish", reason: "tool_calls" }
  ] : n === 2 ? broken : answer)
  const result = await new WanexAgentRunner({ session: f.session, provider, tools, toolPermissionPolicy: new AllowAllToolsPolicy() }).executeTurn({ execution: f.execution, heartbeat: async () => {} })
  expect(result.outcome).toBe("succeeded")
  expect(writes).toBe(1); expect(await readFile(path, "utf8")).toBe("once\n")
  expect(requests).toHaveLength(3)
  expect(requests[2]?.messages).toEqual(requests[1]?.messages)
  expect(requests[2]!.messages.flatMap(m => m.content).filter(p => p.type === "tool_result")).toHaveLength(1)
  expect(JSON.stringify(requests[2]!.messages)).not.toContain("incomplete_call")
  expect((await storage.listToolExecutions({ turnId: f.execution.turnId })).map(p => p.state)).toEqual(["succeeded"])
})

it.each([false, true])("preserves request identity and remaining retries through takeover with changed prompt=%s", async changed => {
  const { AgentRunnerExecutionContext } = await import("../src/execution/core/runner-context.js")
  const { setTimeout: delay } = await import("node:timers/promises")
  const f = await createStartedTurn(storage, { suffix: `remaining_${changed}` })
  const { provider, requests } = scripted(n => n === 1 ? broken : answer)
  const context = new AgentRunnerExecutionContext({ session: f.session, provider })
  await expect(context.runProviderCompletion(() => context.buildReplayMessages(f.execution.sessionId), undefined, f.execution, 1, async () => { throw new Error("worker exited between requests") }))
    .rejects.toThrow("worker exited")
  await f.session.heartbeatJob({ ...f.execution, leaseMs: 1 }); await delay(15)
  const workerId = "remaining_worker"
  const job = await f.session.claimJob({ workerId, leaseMs: 60_000, kinds: ["session.turn"] })
  const leaseToken = job!.leaseToken!
  const started = await f.session.startTurnAttempt({ ...f.execution, workerId, leaseToken })
  const recovered = new AgentRunnerExecutionContext({ session: f.session, provider })
  const execution = { ...f.execution, attemptId: started.attempt.id, workerId, leaseToken }
  const complete = recovered.runProviderCompletion(async () => changed ? [] : recovered.buildReplayMessages(f.execution.sessionId), undefined, execution, 1, async () => {})
  if (changed) { await expect(complete).rejects.toThrow(/durable request digest/); expect(requests).toHaveLength(1) }
  else {
    await expect(complete).resolves.toMatchObject({ response: { finish: { reason: "stop" } } })
    expect(requests).toHaveLength(2)
    expect(requests[1]?.messages).toEqual(requests[0]?.messages)
    expect((await storage.listProviderInvocations({ turnId: f.execution.turnId })).map(p => [p.invocationNumber, p.state]))
      .toEqual([[1, "interrupted"], [2, "output_ready"]])
  }
})
