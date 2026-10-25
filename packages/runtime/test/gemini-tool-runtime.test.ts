import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import { WanexAgentRunner } from "../src/execution/core/index.js"
import { WanexSessionCore } from "../src/sessions/index.js"
import { AllowAllToolsPolicy, RiskBoundToolPolicy, ToolRegistry, createToolRuntimeBinding,
  jsonToolResultContent, toolResultContentDigest } from "../src/tools/index.js"
import { createStartedTurn } from "./durable-turn-test-fixture.js"
import { testModelEndpoint } from "./model-endpoint-fixture.js"
import { echoDefinition, geminiChunk, geminiFixture } from "./gemini-tools-fixture.js"

const serviceBin = join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`)
let storeDir: string
let storage: StorageTestStore
function openStore() {
  return createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir, serviceBin })
}
beforeEach(async () => {
  storeDir = await mkdtemp(join(tmpdir(), "wanex-gemini-tools-"))
  storage = openStore()
  await storage.doctor()
})
afterEach(async () => { await storage?.dispose(); await rm(storeDir, { recursive: true, force: true }) })

const endpoint = testModelEndpoint({ endpointId: "gemini", protocolId: "gemini-generate-content", providerId: "google", modelId: "gemini-tools" })
const call = (args: unknown = { text: "hello" }) => ({ functionCall: { name: "echo", id: "wire-1", args }, thoughtSignature: "private-signed-call" })
function toolsFor(outcome: "success" | "failure" | "ambiguous" = "success") {
  const invoke = vi.fn()
  const tools = new ToolRegistry()
  tools.register({ ...echoDefinition, risk: "external", idempotent: false, concurrency: "exclusive", resultMode: "immediate",
    runtimeBinding: createToolRuntimeBinding({ implementationId: "wanex.test.gemini.echo", implementationRevision: "1" }),
    async invoke(invocation) {
      invoke(invocation)
      if (outcome === "failure") throw new Error("controlled tool failure")
      if (outcome === "ambiguous") return { outcome: "ambiguous", toolCallId: invocation.toolCallId, message: "response lost", reconciliationRef: "remote-1" }
      return { outcome: "succeeded", toolCallId: invocation.toolCallId, content: jsonToolResultContent(invocation.input) }
    }
  })
  return { tools, invoke }
}

describe("Gemini tools through durable runtime", () => {
  it("executes parallel and sequential call rounds exactly once with distinct durable identities", async () => {
    const fixture = await createStartedTurn(storage, { suffix: "rounds", modelEndpoint: endpoint })
    const { provider, fetch } = geminiFixture([
      [geminiChunk([call(), { functionCall: { name: "echo", args: { text: "second" } } }], "STOP")],
      [geminiChunk([{ functionCall: { name: "echo", args: { text: "third" } }, thoughtSignature: "next-step" }], "STOP")],
      [geminiChunk([{ text: "done" }], "STOP")]
    ])
    const { tools, invoke } = toolsFor()
    const runner = new WanexAgentRunner({ session: fixture.session, provider, tools, toolMaxConcurrency: 2, toolPermissionPolicy: new AllowAllToolsPolicy() })
    expect((await runner.executeTurn({ execution: fixture.execution, heartbeat: async () => {} })).outcome).toBe("succeeded")
    expect(invoke).toHaveBeenCalledTimes(3)
    expect(fetch).toHaveBeenCalledTimes(3)
    const executions = await fixture.session.listToolExecutions()
    expect(executions).toHaveLength(3)
    expect(new Set(executions.map((item) => item.toolCallId)).size).toBe(3)
    expect(executions.every((item) => item.state === "succeeded")).toBe(true)
    const replay = JSON.parse(fetch.mock.calls[2]![1].body).contents
    expect(replay.map((item: { role: string }) => item.role)).toEqual(["user", "model", "user", "model", "user"])
    expect(replay[2].parts).toEqual([
      { functionResponse: { name: "echo", id: "wire-1", response: { output: jsonToolResultContent({ text: "hello" }) } } },
      { functionResponse: { name: "echo", response: { output: jsonToolResultContent({ text: "second" }) } } }
    ])
    expect(replay[3].parts[0]).toEqual({ functionCall: { name: "echo", args: { text: "third" } }, thoughtSignature: "next-step" })
  })

  it.each(["success", "denied", "invalid", "failure"] as const)("settles %s through the existing tool journal and replays its result", async (scenario) => {
    const fixture = await createStartedTurn(storage, { suffix: scenario, modelEndpoint: endpoint })
    const { provider, fetch } = geminiFixture([
      [geminiChunk([call(scenario === "invalid" ? { text: 42 } : { text: "hello" })], "STOP")],
      [geminiChunk([{ text: "done" }], "STOP")]
    ])
    const { tools, invoke } = toolsFor(scenario === "failure" ? "failure" : "success")
    const runner = new WanexAgentRunner({ session: fixture.session, provider, tools,
      toolPermissionPolicy: scenario === "denied" ? new RiskBoundToolPolicy([]) : new AllowAllToolsPolicy() })
    const completed = await runner.executeTurn({ execution: fixture.execution, heartbeat: async () => {} })
    expect(completed.outcome).toBe("succeeded")
    expect(invoke).toHaveBeenCalledTimes(scenario === "denied" || scenario === "invalid" ? 0 : 1)
    expect(fetch).toHaveBeenCalledTimes(2)
    const replay = JSON.parse(fetch.mock.calls[1]![1].body)
    expect(replay.contents.slice(-2)).toEqual([
      { role: "model", parts: [call(scenario === "invalid" ? { text: 42 } : { text: "hello" })] },
      { role: "user", parts: [{ functionResponse: { name: "echo", id: "wire-1", response: {
        [scenario === "success" ? "output" : "error"]: expect.any(Array)
      } } }] }
    ])
    const messages = await fixture.session.listMessages({ sessionId: fixture.execution.sessionId })
    expect(messages.map((message) => message.role)).toEqual(["user", "assistant", "tool", "assistant"])
    expect(messages[2]?.content[0]).toMatchObject({ type: "tool_result", toolCallId: "wire-1", isError: scenario !== "success" })
  })

  it("never executes a complete-looking call from a truncated stream", async () => {
    const fixture = await createStartedTurn(storage, { suffix: "truncated", modelEndpoint: endpoint })
    const { provider, fetch } = geminiFixture([[geminiChunk([call()])]])
    const { tools, invoke } = toolsFor()
    const runner = new WanexAgentRunner({ session: fixture.session, provider, tools, toolPermissionPolicy: new AllowAllToolsPolicy() })
    const completed = await runner.executeTurn({ execution: fixture.execution, heartbeat: async () => {} })
    expect(completed.outcome).toBe("recovery_required")
    expect(invoke).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(await fixture.session.listToolExecutions()).toEqual([])
    expect(await storage.listProviderInvocations({ turnId: fixture.execution.turnId })).toMatchObject([{ state: "ambiguous", outputObserved: true }])
  })

  it.each(["cancel-tools", "cancel-text", "interrupt-tools", "interrupt-text"])("settles %s after provider output without publishing or executing it", async (scenario) => {
    const fixture = await createStartedTurn(storage, { suffix: scenario, modelEndpoint: endpoint })
    const { provider, fetch } = geminiFixture([[geminiChunk([scenario.endsWith("tools") ? call() : { text: "unpublished" }], "STOP")]])
    const original = provider.stream.bind(provider)
    provider.stream = async function* (request) {
      yield* original(request)
      const { sessionId, turnId, inputId, jobId } = fixture.execution
      if (scenario.startsWith("cancel")) {
        await fixture.session.requestTurnCancel({ sessionId, turnId, inputId, jobId, reason: "cancel before tools" })
      } else {
        await fixture.session.interruptTurn({ sessionId, turnId, attemptId: fixture.execution.attemptId, reason: "interrupt before tools" })
      }
    }
    const { tools, invoke } = toolsFor()
    const runner = new WanexAgentRunner({ session: fixture.session, provider, tools, toolPermissionPolicy: new AllowAllToolsPolicy() })
    const completed = await runner.executeTurn({ execution: fixture.execution, heartbeat: async () => {} })
    expect(completed).toMatchObject({ outcome: scenario.startsWith("cancel") ? "cancelled" : "interrupted" })
    expect(invoke).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(await storage.listProviderInvocations({ turnId: fixture.execution.turnId })).toMatchObject([{ state: "output_ready", outputObserved: true,
      responseCheckpoint: { finish: { type: "finish", reason: scenario.endsWith("tools") ? "tool_calls" : "stop" } } }])
    expect((await fixture.session.listMessages({ sessionId: fixture.execution.sessionId })).map((message) => message.role)).toEqual(["user"])
  })

  it("reopens the Store and reconciles uncertain effects without reinvocation or lost signatures", async () => {
    const fixture = await createStartedTurn(storage, { suffix: "recovery", modelEndpoint: endpoint })
    const initial = geminiFixture([[geminiChunk([call()], "STOP")]])
    const { tools, invoke } = toolsFor("ambiguous")
    const runner = new WanexAgentRunner({ session: fixture.session, provider: initial.provider, tools, toolPermissionPolicy: new AllowAllToolsPolicy() })
    expect((await runner.executeTurn({ execution: fixture.execution, heartbeat: async () => {} })).outcome).toBe("recovery_required")
    expect(invoke).toHaveBeenCalledTimes(1)
    await storage.dispose()
    storage = openStore()
    const session = new WanexSessionCore({ storage })
    const [execution] = await session.listToolExecutions()
    expect(execution).toMatchObject({ state: "recovery_required", recovery: { reconciliationRef: "remote-1" } })
    if (!execution) throw new Error("missing tool execution")
    expect(await session.claimJob({ workerId: "premature", leaseMs: 60_000, kinds: ["session.turn"] })).toBeNull()
    const content = jsonToolResultContent({ confirmed: true })
    await session.resolveToolExecutionRecovery({ executionId: execution.id, expectedRecoveryRevision: execution.recoveryRevision,
      decision: "confirm_succeeded", principalId: "reviewer", reason: "verified external outcome", idempotencyKey: "confirm",
      content, contentDigest: toolResultContentDigest(content) })
    const job = await session.claimJob({ workerId: "resumed", leaseMs: 60_000, kinds: ["session.turn"] })
    if (!job?.leaseToken) throw new Error("missing recovery lease")
    const started = await session.startTurnAttempt({ ...fixture.execution, workerId: "resumed", leaseToken: job.leaseToken })
    const [originalInvocation] = await storage.listProviderInvocations({ turnId: fixture.execution.turnId })
    if (!originalInvocation) throw new Error("missing original invocation")
    expect(await session.finishProviderInvocation({ ...fixture.execution, invocationId: originalInvocation.id,
      outcome: "ambiguous", error: { message: "stale owner" } })).toBeNull()
    const next = geminiFixture([[geminiChunk([{ text: "confirmed" }], "STOP")]])
    const resumed = new WanexAgentRunner({ session, provider: next.provider, tools, toolPermissionPolicy: new AllowAllToolsPolicy() })
    const completed = await resumed.executeTurn({ execution: { ...fixture.execution, workerId: "resumed", leaseToken: job.leaseToken,
      attemptId: started.attempt.id, recovery: started.turn.executionBinding.recovery }, heartbeat: async () => {} })
    expect(completed.outcome).toBe("succeeded")
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(initial.fetch).toHaveBeenCalledTimes(1)
    expect(next.fetch).toHaveBeenCalledTimes(1)
    const replay = JSON.parse(next.fetch.mock.calls[0]![1].body)
    expect(replay.contents.slice(-2)).toEqual([
      { role: "model", parts: [call()] },
      { role: "user", parts: [{ functionResponse: { name: "echo", id: "wire-1", response: { output: content } } }] }
    ])
    const messages = await session.listMessages({ sessionId: fixture.execution.sessionId })
    expect(messages.map((message) => message.role)).toEqual(["user", "assistant", "tool", "assistant"])
  })
})
