import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { createHash } from "node:crypto"
import { afterEach, expect, it } from "vite-plus/test"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import { canonicalJson } from "../src/provider/replay.js"
import { WanexSessionCore } from "../src/sessions/index.js"
import { WanexAgentRunner } from "../src/execution/core/runner.js"
import { AgentRunnerExecutionContext } from "../src/execution/core/runner-context.js"
import { handleIncompleteResponse, TOOL_CORRECTION_INSTRUCTION } from "../src/execution/core/incomplete-response.js"
import { buildSessionReplayMessages } from "../src/execution/core/session-replay.js"
import { completeSessionContinuationReplay } from "../src/execution/core/session-continuation-replay.js"
import { OpenAICompatibleAdapter, type ProviderFetch } from "../src/provider/index.js"
import { AllowAllToolsPolicy, createToolRuntimeBinding, jsonToolResultContent, ToolRegistry } from "../src/tools/index.js"
import { SemanticContextCompiler } from "../src/context/memory/index.js"
import { prepareProviderReplayResources } from "../src/resources/index.js"
import { createStartedTurn } from "./durable-turn-test-fixture.js"
import { testModelEndpoint } from "./model-endpoint-fixture.js"

const stores: StorageTestStore[] = []
const directories: string[] = []
const endpoint = testModelEndpoint({ endpointId: "deepseek-continuation", protocolId: "openai-chat-completions",
  providerId: "deepseek", modelId: "deepseek-flash", behavior: { reasoningReplay: "required" } })
afterEach(async () => {
  await Promise.all(stores.splice(0).map(store => store.dispose()))
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "wanex-deepseek-continuation-"))
  directories.push(directory)
  const options = { kind: "local-system-service", mode: "persistent", storeDir: directory,
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") } as const
  const storage = createStorageTestStore(options)
  stores.push(storage)
  const turn = await createStartedTurn(storage, { suffix: "deepseek_continuation", modelEndpoint: endpoint, maxSteps: 8 })
  const effects = join(directory, "effects.txt")
  const tools = new ToolRegistry()
  tools.register({ name: "write_report", description: "Record an isolated report step", inputSchema: { type: "object", properties: { stage: { type: "string" } }, required: ["stage"] },
    risk: "mutating", idempotent: false, concurrency: "exclusive", resultMode: "immediate",
    runtimeBinding: createToolRuntimeBinding({ implementationId: "wanex.test.deepseek.continuation", implementationRevision: "1" }),
    presentCall: () => ({ summary: "Write report" }), presentResult: () => ({ summary: "Saved report" }),
    async invoke(request) {
      const input = request.input
      if (typeof input !== "object" || input === null || Array.isArray(input) || !("stage" in input) || typeof input.stage !== "string") throw new Error("fixture requires stage")
      await appendFile(effects, `${input.stage}\n`)
      return { outcome: "succeeded", toolCallId: request.toolCallId, content: jsonToolResultContent({ saved: input.stage }) }
    } })
  return { directory, options, storage, turn, tools, effects }
}

// Enforces the external API's documented wire contract, including assistant text
// without tool_calls. It never accesses a real provider or executes model text.
interface WireMessage {
  readonly role: string
  readonly content?: unknown
  readonly reasoning_content?: unknown
  readonly tool_calls?: readonly { readonly id: string }[]
  readonly tool_call_id?: string
}
function providerFixture(initialCall = 0) {
  const requests: { readonly messages: readonly WireMessage[] }[] = []
  const fetch: ProviderFetch = async (_url, init) => {
    const body = JSON.parse(init.body) as { readonly messages: readonly WireMessage[] }
    requests.push(body)
    const pending = new Set<string>()
    let valid = true
    for (const message of body.messages) {
      if (message.role === "assistant") {
        valid &&= Object.hasOwn(message, "reasoning_content") && typeof message.reasoning_content === "string"
        for (const call of message.tool_calls ?? []) pending.add(call.id)
      } else if (message.role === "tool") valid &&= pending.delete(message.tool_call_id ?? "")
      else valid &&= pending.size === 0
    }
    valid &&= pending.size === 0
    const number = requests.length + initialCall
    const tool = (id: string, stage: string) => ({ index: 0, id, function: { name: "write_report", arguments: JSON.stringify({ stage }) } })
    const delta = number === 1 ? { reasoning_content: "Read current state first", tool_calls: [tool("initial", "initial")] }
      : number === 2 ? { reasoning_content: "Correct report layout", content: "I will correct the layout.", tool_calls: [
          tool("rejected_sibling", "must_not_execute"), { index: 1, id: "malformed", function: { name: "write_report", arguments: '{"stage":' } }] }
      : number === 3 ? { reasoning_content: "Corrected the invalid arguments", tool_calls: [tool("corrected", "corrected")] }
      : number === 4 ? { tool_calls: [tool("regenerate", "regenerated")] }
      : { reasoning_content: number === 5 ? "All report steps are complete" : "Follow-up with existing report", content: "Report complete" }
    return { ok: valid, status: valid ? 200 : 400, statusText: valid ? "OK" : "Bad Request",
      text: async () => JSON.stringify({ error: { message: "The reasoning_content in thinking mode must be passed back" } }),
      body: valid ? (async function* () {
        yield `data: ${JSON.stringify({ choices: [{ delta, finish_reason: number <= 4 ? "tool_calls" : "stop" }], usage: { prompt_tokens: 20, completion_tokens: 10 } })}\n\n`
        yield "data: [DONE]\n\n"
      })() : null }
  }
  const adapter = () => new OpenAICompatibleAdapter({ providerId: "deepseek", model: endpoint.model,
    baseUrl: "https://fixture.invalid", apiKey: "local-fixture", fetch })
  return { requests, adapter }
}

it.each([false, true])("completes corrected tool work and a follow-up with process replacement=%s", async restart => {
  const f = await fixture()
  const wire = providerFixture()
  let storage = f.storage
  let session = f.turn.session
  let execution = f.turn.execution
  const options = () => ({ session, provider: wire.adapter(), tools: f.tools,
    toolPermissionPolicy: new AllowAllToolsPolicy(), contextCompiler: new SemanticContextCompiler({ epochStore: storage }) })
  if (restart) {
    // Simulate a crash after correction has been published and its tool result
    // committed, before another provider request. The prior write must survive.
    let stopped = false
    await expect(new WanexAgentRunner({ ...options(), observeExecutionStage: event => {
      if (event.stage === "tool_result_persisted" && event.step === 3) stopped = true
    } }).executeTurn({ execution, heartbeat: async () => {
      if (stopped) throw new Error("fixture interrupted after corrected tool result")
    } })).resolves.toMatchObject({ outcome: "failed" })
    // A terminal failure continues via a new user turn after service replacement.
    await storage.dispose()
    stores.splice(stores.indexOf(storage), 1)
    storage = createStorageTestStore(f.options); stores.push(storage)
    const next = await createStartedTurn(storage, { suffix: "continue_corrected", sessionId: execution.sessionId, modelEndpoint: endpoint, maxSteps: 8 })
    session = next.session; execution = next.execution
  }
  const result = await new WanexAgentRunner(options()).executeTurn({ execution, heartbeat: async () => {} })
  expect(result, JSON.stringify(result)).toMatchObject({ outcome: "succeeded" })
  expect(wire.requests).toHaveLength(5)
  expect(await readFile(f.effects, "utf8")).toBe("initial\ncorrected\nregenerated\n")
  for (const request of wire.requests.slice(2)) {
    const correction = request.messages.findIndex(message => message.role === "user" && message.content === TOOL_CORRECTION_INSTRUCTION)
    expect(correction).toBeGreaterThan(0)
    expect(request.messages[correction - 1]).toMatchObject({ role: "assistant", content: "I will correct the layout.", reasoning_content: "Correct report layout" })
    expect(request.messages.filter(message => message.content === TOOL_CORRECTION_INSTRUCTION)).toHaveLength(1)
    expect(JSON.stringify(request.messages)).not.toContain("rejected_sibling")
  }
  const original = await storage.listProviderInvocations({ turnId: f.turn.execution.turnId })
  const rejected = original[1]!
  expect(rejected.responseCheckpoint).toMatchObject({ rejectedToolCall: { index: 1, code: "invalid_json" },
    usage: { inputTokens: 20, outputTokens: 10 }, providerState: [{ payload: { reasoning_content: "Correct report layout" } }] })
  for (const invocation of original) {
    expect(invocation.responseDigest).toBe(createHash("sha256").update(canonicalJson(invocation.responseCheckpoint)).digest("hex"))
  }
  const oldTools = await storage.listToolExecutions({ turnId: f.turn.execution.turnId })
  expect(oldTools.some(tool => tool.toolCallId === "malformed" || tool.toolCallId === "rejected_sibling")).toBe(false)
  const next = await createStartedTurn(storage, { suffix: "followup", sessionId: execution.sessionId, modelEndpoint: endpoint })
  expect(await new WanexAgentRunner({ ...options(), session: next.session }).executeTurn({ execution: next.execution, heartbeat: async () => {} }))
    .toMatchObject({ outcome: "succeeded" })
  expect(wire.requests).toHaveLength(6)
  expect(wire.requests[5]!.messages).toContainEqual(expect.objectContaining({ role: "assistant", content: "Report complete", reasoning_content: "All report steps are complete" }))
  expect(wire.requests[4]!.messages).toContainEqual(expect.objectContaining({ role: "assistant", reasoning_content: "", tool_calls: [expect.objectContaining({ id: "regenerate" })] }))
  expect(await storage.listToolExecutions({ turnId: f.turn.execution.turnId })).toEqual(oldTools)
  expect(await readFile(f.effects, "utf8")).toBe("initial\ncorrected\nregenerated\n")
})

it("reconstructs correction from a published checkpoint after lease takeover without replaying it", async () => {
  const f = await fixture()
  const wire = providerFixture(1)
  const context = new AgentRunnerExecutionContext({ session: f.turn.session, provider: wire.adapter() })
  const completion = await context.runProviderCompletion(() => context.buildReplayMessages(f.turn.execution.sessionId), undefined, f.turn.execution, 1, async () => {})
  await handleIncompleteResponse(context, f.turn.execution, 1, completion)
  const before = await f.storage.listProviderInvocations({ turnId: f.turn.execution.turnId })
  const messages = await f.turn.session.listMessages({ sessionId: f.turn.execution.sessionId })
  await f.turn.session.heartbeatJob({ jobId: f.turn.execution.jobId, workerId: f.turn.execution.workerId, leaseToken: f.turn.execution.leaseToken, leaseMs: 1 })
  await f.storage.dispose(); stores.splice(stores.indexOf(f.storage), 1)
  await delay(15)
  const reopened = createStorageTestStore(f.options); stores.push(reopened)
  const session = new WanexSessionCore({ storage: reopened })
  const job = await session.claimJob({ workerId: "replacement", leaseMs: 60_000, kinds: ["session.turn"] })
  expect(job?.leaseToken).toBeDefined()
  const started = await session.startTurnAttempt({ ...f.turn.execution, workerId: "replacement", leaseToken: job!.leaseToken! })
  const replay = await buildSessionReplayMessages({ session, sessionId: f.turn.execution.sessionId })
  expect(replay.at(-1)?.content).toContainEqual(expect.objectContaining({ text: TOOL_CORRECTION_INSTRUCTION }))
  expect(await session.listMessages({ sessionId: f.turn.execution.sessionId })).toEqual(messages)
  expect(await session.listProviderInvocations({ turnId: f.turn.execution.turnId })).toEqual(before)
  expect(wire.requests).toHaveLength(1)
  expect(await new WanexAgentRunner({ session, provider: wire.adapter(), tools: f.tools, toolPermissionPolicy: new AllowAllToolsPolicy() })
    .executeTurn({ execution: { ...f.turn.execution, attemptId: started.attempt.id, workerId: "replacement", leaseToken: job!.leaseToken! }, heartbeat: async () => {} }))
    .toMatchObject({ outcome: "succeeded" })
  expect(wire.requests).toHaveLength(4)
  expect((await session.listProviderInvocations({ turnId: f.turn.execution.turnId }))[0]).toEqual(before[0])
  expect(await readFile(f.effects, "utf8")).toBe("corrected\nregenerated\n")
})

it("projects an old erased-state rejection without fabricating reasoning, rewriting history or reviving compacted sources", async () => {
  const f = await fixture()
  const invocation = await f.turn.session.beginProviderInvocation({ ...f.turn.execution, inputResources: [], step: 1, invocationNumber: 1, requestDigest: "old-rejected-request" })
  const response = {
    parts: [{ type: "reasoning" as const, id: "old_thought", text: "Old thought with no saved replay state" },
      { type: "text" as const, id: "old_comment", text: "I will correct the layout." }],
    providerState: [], finish: { type: "finish" as const, reason: "tool_calls" as const },
    rejectedToolCall: { index: 0, code: "invalid_json" as const, inputBytes: 1, inputSha256: "a".repeat(64) }
  }
  await f.turn.session.checkpointProviderInvocation({ ...f.turn.execution, invocationId: invocation.id, response,
    responseDigest: createHash("sha256").update(canonicalJson(response)).digest("hex") })
  await f.turn.session.finishProviderInvocation({ ...f.turn.execution, invocationId: invocation.id, outcome: "succeeded",
    assistantMessage: response.parts, providerState: [] })
  const before = await f.turn.session.listMessages({ sessionId: f.turn.execution.sessionId })
  const receipts = await f.turn.session.listProviderInvocations({ turnId: f.turn.execution.turnId })
  await f.storage.dispose(); stores.splice(stores.indexOf(f.storage), 1)
  const reopened = createStorageTestStore(f.options); stores.push(reopened)
  const session = new WanexSessionCore({ storage: reopened })
  const completedDuplicate = { ...before[1]!, id: "completed_duplicate", status: "completed" as const,
    content: structuredClone(before[1]!.content) }
  const withDuplicate = [...before, completedDuplicate]
  const duplicateReplay = await completeSessionContinuationReplay(session, f.turn.execution.sessionId, withDuplicate,
    withDuplicate.map(message => ({ role: message.role, content: message.content, providerState: message.providerState })))
  expect(duplicateReplay.filter(message => message.content.some(part => part.type === "text" && part.text === TOOL_CORRECTION_INSTRUCTION))).toHaveLength(1)
  expect(duplicateReplay.at(-1)?.content).toBe(completedDuplicate.content)
  await expect(completeSessionContinuationReplay(session, f.turn.execution.sessionId, withDuplicate,
    withDuplicate.map(message => structuredClone({ role: message.role, content: message.content, providerState: message.providerState }))))
    .rejects.toThrow("unambiguous source message")
  for (const clone of [false, true]) {
    const replay = await buildSessionReplayMessages({ session, sessionId: f.turn.execution.sessionId,
      ...(clone ? { contextCompiler: { compile: async input => ({ sessionId: input.sessionId,
        messages: input.messages.map(message => structuredClone({ role: message.role, content: message.content, providerState: message.providerState })),
        stats: { tokenEstimateBefore: 0, tokenEstimateAfter: 0 } }) } } : {}) })
    const adapter = providerFixture().adapter()
    const prepared = await prepareProviderReplayResources(reopened, { protocol: adapter.protocol, inputModalities: adapter.model.inputModalities }, replay)
    const wire = adapter.buildReplayMessages(prepared)
    expect(wire).toHaveLength(2)
    expect(wire.at(-1)).toEqual({ role: "user", content: TOOL_CORRECTION_INSTRUCTION })
    expect(JSON.stringify(wire)).not.toMatch(/Old thought|old_comment|reasoning_content/)
  }
  const compiled = await buildSessionReplayMessages({ session, sessionId: f.turn.execution.sessionId,
    contextCompiler: { compile: async input => ({ sessionId: input.sessionId,
      messages: [{ role: "user", content: [{ type: "text", id: "summary", text: "Retained context" }] }],
      stats: { tokenEstimateBefore: 0, tokenEstimateAfter: 0 } }) } })
  expect(compiled).toHaveLength(1)
  expect(JSON.stringify(compiled)).not.toContain(TOOL_CORRECTION_INSTRUCTION)
  expect(await session.listMessages({ sessionId: f.turn.execution.sessionId })).toEqual(before)
  expect(await session.listProviderInvocations({ turnId: f.turn.execution.turnId })).toEqual(receipts)
  expect(await reopened.listToolExecutions({ turnId: f.turn.execution.turnId })).toEqual([])
})
