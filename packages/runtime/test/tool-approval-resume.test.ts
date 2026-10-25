import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import { WanexAgentRunner } from "../src/execution/core/index.js"
import { FakeProviderAdapter } from "../src/provider/index.js"
import { WanexSessionCore } from "../src/sessions/index.js"
import { createToolRuntimeBinding, jsonToolResultContent, ToolRegistry, type ToolPermissionPolicy } from "../src/tools/index.js"
import { createStartedTurn } from "./durable-turn-test-fixture.js"

const serviceBin = join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`)
const stores: StorageTestStore[] = []
const directories: string[] = []
afterEach(async () => {
  await Promise.all(stores.splice(0).map(store => store.dispose()))
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe("approval resumes a partially settled batch through the real system service", () => {
  it.each([
    { outcome: "succeeded", presentation: true, decision: "approve_once" },
    { outcome: "failed", presentation: true, decision: "approve_once" },
    { outcome: "succeeded", presentation: false, decision: "approve_once" },
    { outcome: "succeeded", presentation: true, decision: "deny" },
  ] as const)("reuses $outcome evidence (presentation=$presentation, decision=$decision)", async scenario => {
    const directory = await mkdtemp(join(tmpdir(), "wanex-approval-resume-"))
    directories.push(directory)
    const storeOptions = { kind: "local-system-service", mode: "persistent", storeDir: directory, serviceBin } as const
    let storage = createStorageTestStore(storeOptions)
    stores.push(storage)
    const fixture = await createStartedTurn(storage, { suffix: "batch_resume" })
    const effects = join(directory, "effects.txt")
    const calls = ["first", "approved"].map(name => ({ type: "tool_call" as const, id: `part_${name}`, toolCallId: `call_${name}`, toolName: name, input: {} }))
    const invocation = await fixture.session.beginProviderInvocation({ ...fixture.execution, inputResources: [], step: 1, invocationNumber: 1, requestDigest: "batch-resume" })
    await fixture.session.finishProviderInvocation({ ...fixture.execution, invocationId: invocation.id, outcome: "succeeded", assistantMessage: calls })
    let resumed = false
    const buildTools = () => {
      const tools = new ToolRegistry()
      for (const name of ["first", "approved"]) tools.register({
        name, description: name, inputSchema: { type: "object", additionalProperties: false },
        risk: "mutating", idempotent: false, concurrency: "exclusive", resultMode: "immediate",
        runtimeBinding: createToolRuntimeBinding({ implementationId: `wanex.test.resume.${name}`, implementationRevision: "1" }),
        ...(scenario.presentation || resumed ? {
          presentCall: () => { if (resumed) throw new Error("must preserve admitted presentation, including absence"); return { summary: `Start ${name}` } },
          presentResult: () => ({ summary: `Finished ${name}` }),
        } : {}),
        async invoke(request) {
          await appendFile(effects, `${name}\n`)
          return { outcome: name === "first" ? scenario.outcome : "succeeded", toolCallId: request.toolCallId, content: jsonToolResultContent({ name }) }
        },
      })
      return tools
    }
    const authorize = vi.fn<ToolPermissionPolicy["authorize"]>(async request => request.call.toolName === "first"
      ? { status: "allow", reason: "first_allowed" }
      : { status: "approval_required", reason: "needs_review", presentation: { summary: "Approve second action" } })
    const policy: ToolPermissionPolicy = { snapshot: () => createToolRuntimeBinding({ implementationId: "wanex.test.resume.policy", implementationRevision: "1" }), authorize }
    const provider = new FakeProviderAdapter({ responseText: "Finished after approval" })
    const runner = new WanexAgentRunner({ session: fixture.session, provider, tools: buildTools(), toolPermissionPolicy: policy })
    expect(await runner.executeTurn({ execution: fixture.execution, heartbeat: async () => {} })).toMatchObject({ outcome: "suspended" })
    const before = await storage.listToolExecutions({ turnId: fixture.execution.turnId })
    const first = before.find(item => item.toolName === "first")!
    const pending = before.find(item => item.toolName === "approved")!
    expect(first.state).toBe(scenario.outcome)
    expect(pending).toMatchObject({ state: "approval_required", attemptCount: 0 })
    expect(await readFile(effects, "utf8")).toBe("first\n")
    await fixture.session.resolveToolExecutionApproval({ executionId: pending.id, expectedApprovalRevision: pending.approvalRevision, decision: scenario.decision, principalId: fixture.execution.principalId, reason: "reviewed", idempotencyKey: "resume-decision" })

    // Close the native process and reconstruct the storage client and runner.
    await storage.dispose()
    stores.splice(stores.indexOf(storage), 1)
    storage = createStorageTestStore(storeOptions)
    stores.push(storage)
    const session = new WanexSessionCore({ storage })
    const workerId = "resumed_worker"
    const job = await session.claimJob({ workerId, leaseMs: 60_000, kinds: ["session.turn"] })
    if (job?.leaseToken === undefined) throw new Error("missing resumed lease")
    const attempt = await session.startTurnAttempt({ ...fixture.execution, workerId, leaseToken: job.leaseToken })
    resumed = true
    authorize.mockClear()
    const finalProvider = new FakeProviderAdapter({ responseText: "Finished after approval" })
    const stream = vi.spyOn(finalProvider, "stream")
    const resumedRunner = new WanexAgentRunner({ session, provider: finalProvider, tools: buildTools(), toolPermissionPolicy: policy })
    const result = await resumedRunner.executeTurn({ execution: { ...fixture.execution, attemptId: attempt.attempt.id, workerId, leaseToken: job.leaseToken }, heartbeat: async () => {} })
    expect(result).toMatchObject({ outcome: "succeeded", steps: 2 })
    expect(authorize).not.toHaveBeenCalled()
    expect(stream).toHaveBeenCalledTimes(1)
    expect(await readFile(effects, "utf8")).toBe(scenario.decision === "approve_once" ? "first\napproved\n" : "first\n")
    expect(await storage.getToolExecution(first.id)).toEqual(first)
    expect(await storage.listToolExecutionAttempts({ executionId: first.id })).toHaveLength(1)
    expect(await storage.getToolExecution(pending.id)).toMatchObject({ state: scenario.decision === "approve_once" ? "succeeded" : "denied", attemptCount: scenario.decision === "approve_once" ? 1 : 0 })
    const messages = await session.listMessages({ sessionId: fixture.execution.sessionId })
    expect(messages.filter(message => message.role === "tool")).toMatchObject([{ content: [{ toolCallId: "call_first", isError: scenario.outcome === "failed" }, { toolCallId: "call_approved", isError: scenario.decision === "deny" }] }])
    expect(messages.at(-1)?.content).toMatchObject([{ type: "text", text: "Finished after approval" }])
  })
})
