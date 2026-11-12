import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import { runEphemeralSideQuery, WanexAgentRunner } from "../src/execution/core/index.js"
import { runToolBatch } from "../src/execution/core/tool-execution.js"
import { OpenAICompatibleAdapter, type ProviderFetch } from "../src/provider/index.js"
import { createToolRuntimeBinding, jsonToolResultContent, ToolRegistry } from "../src/tools/index.js"
import { SemanticContextCompiler } from "../src/context/memory/index.js"
import { createStartedTurn } from "./durable-turn-test-fixture.js"
import { testModelEndpoint } from "./model-endpoint-fixture.js"

const serviceBin = join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`)
const stores: StorageTestStore[] = []
const directories: string[] = []
afterEach(async () => {
  await Promise.all(stores.splice(0).map(store => store.dispose()))
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe("incomplete historical tool batches", () => {
  it.each(["failed", "cancelled", "interrupted"] as const)("continues the same conversation after a %s turn and service restart", async outcome => {
    const directory = await mkdtemp(join(tmpdir(), "wanex-history-replay-"))
    directories.push(directory)
    const options = { kind: "local-system-service", mode: "persistent", storeDir: directory, serviceBin } as const
    let storage = createStorageTestStore(options)
    stores.push(storage)
    const modelEndpoint = testModelEndpoint({
      endpointId: "endpoint_strict_replay", protocolId: "openai-chat-completions",
      providerId: "deepseek", modelId: "strict-replay", behavior: { reasoningReplay: "required" }
    })
    const fetch = strictOpenAIFetch()
    const provider = new OpenAICompatibleAdapter({ providerId: "deepseek", model: modelEndpoint.model, baseUrl: "https://fixture.invalid", apiKey: "test", fetch })
    const fixture = await createStartedTurn(storage, { suffix: "broken_history", modelEndpoint })
    const effects = join(directory, "effects.txt")
    const tools = new ToolRegistry()
    for (const name of ["first", "pending"]) tools.register({
      name, description: name, inputSchema: { type: "object" }, risk: "mutating", idempotent: false,
      concurrency: "exclusive", resultMode: "immediate",
      runtimeBinding: createToolRuntimeBinding({ implementationId: `wanex.test.history.${name}`, implementationRevision: "1" }),
      presentCall: () => ({ summary: `Start ${name}` }),
      presentResult: () => ({ summary: `Finished ${name}` }),
      async invoke(request) {
        await appendFile(effects, `${name}\n`)
        return { outcome: "succeeded", toolCallId: request.toolCallId, content: jsonToolResultContent({ applied: name }) }
      },
    })
    const calls = ["first", "pending"].map(name => ({ type: "tool_call" as const, id: `part_${name}`, toolCallId: `call_${name}`, toolName: name, input: {} }))
    const invocation = await fixture.session.beginProviderInvocation({ ...fixture.execution, inputResources: [], step: 1, invocationNumber: 1, requestDigest: "history-batch" })
    const completed = await fixture.session.finishProviderInvocation({
      ...fixture.execution, invocationId: invocation.id, outcome: "succeeded", assistantMessage: calls,
      providerState: [{ providerId: "deepseek", modelId: "strict-replay", stateKind: "reasoning", replayPolicy: "required", payload: { reasoning_content: "Reasoning before the tool batch" } }]
    })
    if (completed?.assistantMessage === undefined) throw new Error("missing source checkpoint")
    await expect(runToolBatch(tools, {
      ...fixture.execution, sourceMessageId: completed.assistantMessage.id, calls, storage,
      permissionPolicy: {
        snapshot: () => createToolRuntimeBinding({ implementationId: "wanex.test.history.policy", implementationRevision: "1" }),
        authorize: async request => request.call.toolName === "first"
          ? { status: "allow", reason: "allowed" }
          : { status: "approval_required", reason: "review", presentation: { summary: "Approve second action" } },
      },
      signal: undefined, timeoutMs: undefined, maxConcurrency: 1, budgetGrantId: undefined,
    })).rejects.toThrow("tool batch suspended for durable human approval")
    const waitingTools = await storage.listToolExecutions({ turnId: fixture.execution.turnId })
    const waitingMessages = await fixture.session.listMessages({ sessionId: fixture.execution.sessionId })
    const sideQuery = await runEphemeralSideQuery({
        accountingStore: storage, session: fixture.session, provider, modelEndpoint }, {
      sessionId: fixture.execution.sessionId, question: [{ type: "text", id: "side_question", text: "What is happening?" }]
    })
    expect(sideQuery.output).toMatchObject([{ type: "text", text: "Conversation continues" }])
    expect(JSON.parse(JSON.parse(fetch.mock.calls[0]![1].body).messages.at(-2).content)).toMatchObject([
      { value: { kind: "tool_replay_status", status: "approval_required", effects: "not_started", turnState: "waiting" } }
    ])
    expect(await storage.listToolExecutions({ turnId: fixture.execution.turnId })).toEqual(waitingTools)
    expect(await fixture.session.listMessages({ sessionId: fixture.execution.sessionId })).toEqual(waitingMessages)
    fetch.mockClear()
    const pending = (await storage.listToolExecutions({ turnId: fixture.execution.turnId })).find(item => item.toolName === "pending")!
    await fixture.session.resolveToolExecutionApproval({ executionId: pending.id, expectedApprovalRevision: 0, decision: "approve_once", principalId: fixture.execution.principalId, reason: "approved", idempotencyKey: "historical-approval" })
    const workerId = "history_resumed_worker"
    const job = await fixture.session.claimJob({ workerId, leaseMs: 60_000, kinds: ["session.turn"] })
    if (job?.leaseToken === undefined) throw new Error("missing approved lease")
    const started = await fixture.session.startTurnAttempt({ ...fixture.execution, workerId, leaseToken: job.leaseToken })
    await fixture.session.settleTurn({ ...fixture.execution, attemptId: started.attempt.id, workerId, leaseToken: job.leaseToken, outcome, reason: "interrupted before publishing the tool result batch" })
    const oldMessages = await fixture.session.listMessages({ sessionId: fixture.execution.sessionId })
    const oldTools = await storage.listToolExecutions({ turnId: fixture.execution.turnId })
    expect(oldMessages.filter(message => message.role === "tool")).toEqual([])

    await storage.dispose()
    stores.splice(stores.indexOf(storage), 1)
    storage = createStorageTestStore(options)
    stores.push(storage)
    const contextCompiler = new SemanticContextCompiler({ epochStore: storage })
    for (const suffix of ["next_question", "another_question"]) {
      const next = await createStartedTurn(storage, { suffix, sessionId: fixture.execution.sessionId, modelEndpoint })
      const runner = new WanexAgentRunner({ session: next.session, provider, contextCompiler })
      const result = await runner.executeTurn({ execution: next.execution, heartbeat: async () => {} })
      expect(result, JSON.stringify(result)).toMatchObject({ outcome: "succeeded" })
      expect((await next.session.listMessages({ sessionId: next.execution.sessionId })).at(-1)?.content).toMatchObject([{ type: "text", text: "Conversation continues" }])
    }
    expect(fetch).toHaveBeenCalledTimes(2)
    const body = JSON.parse(fetch.mock.calls[0]![1].body)
    expect(body.messages.find((message: { tool_calls?: unknown }) => message.tool_calls !== undefined).reasoning_content).toBe("Reasoning before the tool batch")
    const results = body.messages.filter((message: { role: string }) => message.role === "tool")
    expect(results).toHaveLength(2)
    expect(JSON.parse(results[0].content)).toEqual([{ type: "json", value: { applied: "first" } }])
    expect(JSON.parse(results[1].content)).toMatchObject([{ value: { kind: "tool_replay_status", status: "not_started", effects: "not_started", turnState: outcome } }])
    expect(await readFile(effects, "utf8")).toBe("first\n")
    expect(await storage.listToolExecutions({ turnId: fixture.execution.turnId })).toEqual(oldTools)
    expect((await storage.listSessionMessages({ sessionId: fixture.execution.sessionId })).slice(0, oldMessages.length)).toEqual(oldMessages)
  })
})

function strictOpenAIFetch() {
  return vi.fn<ProviderFetch>(async (_url, request) => {
    const body = JSON.parse(request.body)
    const pending = new Set<string>()
    let valid = true
    for (const message of body.messages) {
      if (message.role === "tool") {
        if (!pending.delete(message.tool_call_id)) valid = false
      } else {
        if (pending.size > 0) valid = false
        for (const call of message.tool_calls ?? []) pending.add(call.id)
      }
    }
    valid &&= pending.size === 0
    return {
      ok: valid, status: valid ? 200 : 400, statusText: valid ? "OK" : "Bad Request",
      text: async () => JSON.stringify({ error: { message: "tool_calls must be followed by all tool results" } }),
      body: valid ? (async function* () {
        yield `data: ${JSON.stringify({ choices: [{ delta: { content: "Conversation continues" }, finish_reason: null }] })}\n\n`
        yield `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`
        yield "data: [DONE]\n\n"
      })() : null,
    }
  })
}
