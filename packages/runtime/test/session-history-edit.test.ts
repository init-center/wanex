import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import { createHash } from "node:crypto"
import { AllowAllToolsPolicy, ToolRegistry, createToolRuntimeBinding, jsonToolResultContent } from "../src/tools/index.js"
import { WanexSessionCore } from "../src/sessions/index.js"
import { WanexAgentRunner } from "../src/execution/core/index.js"
import { buildSessionReplayMessages } from "../src/execution/core/session-replay.js"
import { FakeProviderAdapter } from "../src/provider/index.js"
import { SemanticContextCompiler } from "../src/context/memory/index.js"
import { createStartedTurn } from "./durable-turn-test-fixture.js"
import type { SubmitSessionTurnRequest } from "@wanex/protocol"

const stores: StorageTestStore[] = []
const dirs: string[] = []
afterEach(async () => {
  await Promise.all(stores.splice(0).map(store => store.dispose()))
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function setup(withTool = false) {
  const dir = await mkdtemp(join(tmpdir(), "wanex-history-edit-")); dirs.push(dir)
  const options = { kind: "local-system-service", mode: "persistent", storeDir: dir,
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") } as const
  const storage = createStorageTestStore(options); stores.push(storage)
  const first = await createStartedTurn(storage, { suffix: "edit_first" })
  const provider = new FakeProviderAdapter({ responseText: "old first reply" })
  const tools = new ToolRegistry()
  const invoke = vi.fn(async (request: import("../src/tools/index.js").ToolInvocation) => {
    await writeFile(join(dir, "effects.txt"), "real tool effect")
    return { outcome: "succeeded" as const, toolCallId: request.toolCallId, content: jsonToolResultContent({ applied: true }) }
  })
  tools.register({ name: "write_file", description: "write file", inputSchema: { type: "object" }, risk: "mutating", idempotent: false, concurrency: "exclusive", resultMode: "immediate", runtimeBinding: createToolRuntimeBinding({ implementationId: "test.history.write", implementationRevision: "1" }), invoke })
  if (withTool) {
    const invocation = await first.session.beginProviderInvocation({ ...first.execution, inputResources: [], step: 1, invocationNumber: 1, requestDigest: "history-write" })
    await first.session.finishProviderInvocation({ ...first.execution, invocationId: invocation.id, outcome: "succeeded", assistantMessage: [{ type: "tool_call", id: "write_part", toolCallId: "write_call", toolName: "write_file", input: {} }] })
  }
  await new WanexAgentRunner({ session: first.session, provider, tools, toolPermissionPolicy: new AllowAllToolsPolicy() }).executeTurn({ execution: first.execution, heartbeat: async () => {} })
  const second = await createStartedTurn(storage, { suffix: "edit_second", sessionId: first.execution.sessionId })
  await new WanexAgentRunner({ session: second.session, provider: new FakeProviderAdapter({ responseText: "old later reply" }) }).executeTurn({ execution: second.execution, heartbeat: async () => {} })
  const history = await first.session.readHistory(first.execution.sessionId)
  const messages = await first.session.listMessages({ sessionId: first.execution.sessionId })
  const request: SubmitSessionTurnRequest = {
    id: "input_edited", turnId: "turn_edited", jobId: "job_edited", sessionId: first.execution.sessionId,
    principalId: first.execution.principalId, idempotencyKey: "edit_once",
    executionBinding: first.submitted.turn.executionBinding,
    content: [{ type: "text", id: "edited_text", text: "replacement question" }],
    historyRevision: { sourceMessageId: messages[0]!.id, expectedLatestTurnId: history.latestTurnId! }
  }
  return { dir, options, storage, first, second, messages, request, invoke }
}

describe("editing durable session history", () => {
  it("replaces the suffix atomically, survives restart and preserves original records and files", async () => {
    const { dir, options, storage, first, messages, request } = await setup()
    const file = join(dir, "user-file.txt")
    await writeFile(file, "existing file and subsequent user edits")
    const receipt = await first.session.submitTurn(request)
    expect(receipt.turn.state).toBe("queued")
    expect(await first.session.submitTurn(request)).toEqual(receipt)
    expect(await first.session.listMessages({ sessionId: request.sessionId })).toEqual([])
    expect(await first.session.listMessages({ sessionId: request.sessionId, includeSuperseded: true })).toEqual(messages)
    expect((await first.session.readHistory(request.sessionId)).revisions).toHaveLength(1)
    await storage.dispose(); stores.splice(stores.indexOf(storage), 1)
    const reopened = createStorageTestStore(options); stores.push(reopened)
    const session = new WanexSessionCore({ storage: reopened })
    const job = await session.claimJob({ workerId: "edited_worker", leaseMs: 60_000, kinds: ["session.turn"] })
    expect(job?.id).toBe("job_edited")
    const identity = { sessionId: request.sessionId, turnId: receipt.turn.id, inputId: receipt.admission.inputId, jobId: receipt.job.id, workerId: "edited_worker", leaseToken: job!.leaseToken! }
    const started = await session.startTurnAttempt(identity)
    const provider = new FakeProviderAdapter({ responseText: "new answer" })
    const stream = vi.spyOn(provider, "stream")
    const result = await new WanexAgentRunner({ session, provider, contextCompiler: new SemanticContextCompiler({ epochStore: reopened }) }).executeTurn({
      execution: { ...identity, attemptId: started.attempt.id, principalId: request.principalId, maxSteps: 4, maxOutputTokens: 4096, recovery: started.turn.executionBinding.recovery }, heartbeat: async () => {}
    })
    expect(result).toMatchObject({ outcome: "succeeded" })
    const sent = JSON.stringify(stream.mock.calls[0]![0].messages)
    expect(sent).toContain("replacement question")
    expect(sent).not.toContain("old first reply")
    expect(sent).not.toContain("old later reply")
    expect(sent).toContain("have NOT been reverted")
    expect(await readFile(file, "utf8")).toBe("existing file and subsequent user edits")
    expect((await session.listMessages({ sessionId: request.sessionId, includeSuperseded: true })).slice(0, messages.length)).toEqual(messages)
    expect((await session.listMessages({ sessionId: request.sessionId })).map(message => message.role)).toEqual(["user", "assistant"])
  })

  it("preserves a completed tool's effects and evidence without invoking it again", async () => {
    const { first, storage, request, dir, invoke } = await setup(true)
    const executions = await storage.listToolExecutions({ turnId: first.execution.turnId })
    expect(executions).toMatchObject([{ state: "succeeded", attemptCount: 1 }])
    expect(invoke).toHaveBeenCalledTimes(1)
    await first.session.submitTurn(request)
    const replay = await buildSessionReplayMessages({ session: first.session, sessionId: request.sessionId })
    expect(replay.flatMap(message => message.content).filter(part => part.type === "text").map(part => part.text).join(" ")).toContain('"toolName":"write_file"')
    expect(replay.flatMap(message => message.content).filter(part => part.type === "text").map(part => part.text).join(" ")).toContain('"state":"succeeded"')
    expect(replay.flatMap(message => message.content).filter(part => part.type === "tool_call")).toEqual([])
    expect(await storage.listToolExecutions({ turnId: first.execution.turnId })).toEqual(executions)
    expect(await readFile(join(dir, "effects.txt"), "utf8")).toBe("real tool effect")
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it("retires old summaries, rejects their removed source boundaries and permits a fresh checkpoint across sequence gaps", async () => {
    const { first, storage, request, messages } = await setup()
    const job = await storage.enqueueJob({ id: "compaction_job", kind: "memory.compaction", principalId: "worker", payload: { evidence: { sessionId: request.sessionId } }, maxAttempts: 1 })
    const claimed = await storage.claimJob({ workerId: "summary_worker", leaseMs: 60_000, kinds: ["memory.compaction"] })
    const identity = { jobId: job.id, workerId: "summary_worker", leaseToken: claimed!.leaseToken! }
    const begin = {
      ...identity, id: "old_epoch", sessionId: request.sessionId, maxProviderAttempts: 1,
      sourceHeadSequence: messages.at(-1)!.sequence, sourceHeadMessageId: messages.at(-1)!.id,
      cutSequence: messages[1]!.sequence, cutMessageId: messages[1]!.id,
      retainedFromSequence: messages[2]!.sequence, retainedFromMessageId: messages[2]!.id,
      sourceDigest: "a".repeat(64), policy: { algorithm: "semantic-summary" }, policyDigest: "b".repeat(64),
      modelEndpoint: first.submitted.turn.executionBinding.modelEndpoint, requestDigest: "c".repeat(64), tokenEstimateBefore: 300,
    }
    await storage.beginContextEpoch(begin)
    await expect(first.session.submitTurn(request)).rejects.toThrow(/active|finish|resolve/)
    const dispatched = await storage.markContextEpochDispatched({ ...identity, epochId: begin.id })
    await storage.markContextEpochOutputObserved({ ...identity, epochId: begin.id, generationAttempt: dispatched.generationAttempt })
    const summary = "old summary includes replaced instructions"
    await storage.finishContextEpochGeneration({ ...identity, epochId: begin.id, generationAttempt: dispatched.generationAttempt, outcome: "succeeded", summary, summaryDigest: createHash("sha256").update(summary).digest("hex"), tokenEstimateAfter: 100, tokenSavings: 200 })
    await storage.activateContextEpoch({ ...identity, epochId: begin.id })
    await storage.completeJob({ jobId: job.id, workerId: identity.workerId, leaseToken: identity.leaseToken, result: {} })
    const edited = { ...request, principalId: "principal_edit_second", historyRevision: { ...request.historyRevision!, sourceMessageId: messages[2]!.id } }
    const receipt = await first.session.submitTurn(edited)
    expect(await storage.getActiveContextEpoch({ sessionId: request.sessionId })).toBeNull()
    expect(await storage.listContextEpochs({ sessionId: request.sessionId })).toMatchObject([{ id: begin.id, state: "superseded", summary }])
    const workerId = "edited_worker"
    const work = await first.session.claimJob({ workerId, leaseMs: 60_000, kinds: ["session.turn"] })
    const execution = { sessionId: request.sessionId, inputId: receipt.admission.inputId, turnId: receipt.turn.id, jobId: receipt.job.id, workerId, leaseToken: work!.leaseToken! }
    const attempt = await first.session.startTurnAttempt(execution)
    await new WanexAgentRunner({ session: first.session, provider: new FakeProviderAdapter({ responseText: "new answer" }) }).executeTurn({ execution: { ...execution, attemptId: attempt.attempt.id, principalId: edited.principalId, maxSteps: 4, maxOutputTokens: 4096, recovery: attempt.turn.executionBinding.recovery }, heartbeat: async () => {} })
    const retained = await first.session.listMessages({ sessionId: request.sessionId })
    const newJob = await storage.enqueueJob({ id: "new_compaction_job", kind: "memory.compaction", principalId: "worker", payload: { evidence: { sessionId: request.sessionId } }, maxAttempts: 1 })
    const newClaim = await storage.claimJob({ workerId: "new_summary_worker", leaseMs: 60_000, kinds: ["memory.compaction"] })
    const nextBegin = { ...begin, id: "new_epoch", jobId: newJob.id, workerId: "new_summary_worker", leaseToken: newClaim!.leaseToken!, sourceHeadSequence: retained.at(-1)!.sequence, sourceHeadMessageId: retained.at(-1)!.id, retainedFromSequence: retained[2]!.sequence, retainedFromMessageId: retained[2]!.id }
    await expect(storage.beginContextEpoch({ ...nextBegin, cutSequence: messages[3]!.sequence, cutMessageId: messages[3]!.id })).rejects.toThrow()
    await expect(storage.beginContextEpoch(nextBegin)).resolves.toMatchObject({ state: "building" })
    const replay = await buildSessionReplayMessages({ session: first.session, sessionId: request.sessionId, contextCompiler: new SemanticContextCompiler({ epochStore: storage }) })
    expect(JSON.stringify(replay)).not.toContain(summary)
  })

  it("rejects forged revision events through the generic event API", async () => {
    const { storage, first, request, messages } = await setup()
    await expect(storage.appendEvent({ id: "forged_revision", protocolVersion: 1, type: "session.history.revised", scope: { sessionId: request.sessionId }, occurredAt: Date.now(), payload: { fromSequence: 1, throughSequence: 1000 } })).rejects.toThrow("atomic turn admission")
    expect(await first.session.listMessages({ sessionId: request.sessionId })).toEqual(messages)
  })

  it("rejects stale, cross-session, unauthorized and changed requests without changing history", async () => {
    const { first, messages, request } = await setup()
    const invalid = [
      { ...request, historyRevision: { ...request.historyRevision!, expectedLatestTurnId: "stale" } },
      { ...request, principalId: "another_user" },
      { ...request, historyRevision: { ...request.historyRevision!, sourceMessageId: messages[1]!.id } },
      { ...request, maxSteps: 0 },
    ]
    for (const input of invalid) {
      await expect(first.session.submitTurn(input)).rejects.toThrow()
      expect(await first.session.listMessages({ sessionId: request.sessionId })).toEqual(messages)
      expect((await first.session.readHistory(request.sessionId)).revisions).toEqual([])
    }
    await first.session.submitTurn(request)
    await expect(first.session.submitTurn({ ...request, historyRevision: { ...request.historyRevision!, sourceMessageId: messages[2]!.id } })).rejects.toThrow()
    await expect(first.session.submitTurn({ ...request, id: "racing_input", turnId: "racing_turn", jobId: "racing_job", idempotencyKey: "racing" })).rejects.toThrow()
    expect((await first.session.readHistory(request.sessionId)).revisions).toHaveLength(1)
  })

  it("keeps preceding turns and uses durable sequence pagination after a revision", async () => {
    const { first, messages, request } = await setup()
    await first.session.submitTurn({ ...request, principalId: "principal_edit_second", historyRevision: { ...request.historyRevision!, sourceMessageId: messages[2]!.id } })
    expect(await first.session.listMessages({ sessionId: request.sessionId })).toEqual(messages.slice(0, 2))
    expect(await first.session.listMessages({ sessionId: request.sessionId, limit: 1 })).toEqual([messages[1]])
    expect(await first.session.listMessages({ sessionId: request.sessionId, beforeSequence: 2, limit: 1 })).toEqual([messages[0]])
    expect(await first.session.listMessages({ sessionId: request.sessionId, turnIds: ["turn_edit_second"] })).toEqual(messages.slice(2))
  })

  it("supports successive edits without bringing back either replaced suffix", async () => {
    const { first, request } = await setup()
    let receipt = await first.session.submitTurn(request)
    const settle = async () => {
      const workerId = "revision_worker"
      const job = await first.session.claimJob({ workerId, leaseMs: 60_000, kinds: ["session.turn"] })
      const identity = { sessionId: request.sessionId, turnId: receipt.turn.id, inputId: receipt.admission.inputId, jobId: receipt.job.id, workerId, leaseToken: job!.leaseToken! }
      const started = await first.session.startTurnAttempt(identity)
      await new WanexAgentRunner({ session: first.session, provider: new FakeProviderAdapter({ responseText: "revision reply" }) }).executeTurn({ execution: { ...identity, attemptId: started.attempt.id, principalId: request.principalId, maxSteps: 4, maxOutputTokens: 4096, recovery: started.turn.executionBinding.recovery }, heartbeat: async () => {} })
    }
    await settle()
    const current = await first.session.listMessages({ sessionId: request.sessionId })
    const history = await first.session.readHistory(request.sessionId)
    receipt = await first.session.submitTurn({ ...request, id: "second_edited_input", turnId: "second_edited_turn", jobId: "second_edited_job", idempotencyKey: "second_revision", content: [{ type: "text", id: "second_edited_text", text: "second revision question" }], historyRevision: {
      sourceMessageId: current[0]!.id, expectedLatestTurnId: history.latestTurnId!
    } })
    await settle()
    expect((await first.session.readHistory(request.sessionId)).revisions).toHaveLength(2)
    const final = await first.session.listMessages({ sessionId: request.sessionId })
    expect(final).toHaveLength(2)
    expect(final[0]!.content).toMatchObject([{ text: "second revision question" }])
    const all = await first.session.listMessages({ sessionId: request.sessionId, includeSuperseded: true })
    expect(all.length).toBeGreaterThan(final.length)
    expect(all.some(message => message.id === current[0]!.id)).toBe(true)
  })

  it("does not edit while later work is active", async () => {
    const { storage, first, request, messages } = await setup()
    await createStartedTurn(storage, { suffix: "active_later", sessionId: request.sessionId })
    const before = await first.session.readHistory(request.sessionId)
    await expect(first.session.submitTurn({ ...request, historyRevision: { ...request.historyRevision!, expectedLatestTurnId: before.latestTurnId! } })).rejects.toThrow()
    expect((await first.session.readHistory(request.sessionId)).revisions).toHaveLength(0)
    expect((await first.session.listMessages({ sessionId: request.sessionId })).slice(0, messages.length)).toEqual(messages)
  })
})
