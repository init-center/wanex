import { describe, expect, it, vi } from "vite-plus/test"
import type { ContextEpochRecord, MessagePart, SessionMessageRecord, SessionTurnRecord, ToolCallMessagePart, ToolExecutionRecord } from "@wanex/protocol"
import { SemanticContextCompiler, contextTextDigest } from "../src/context/memory/index.js"
import { buildSessionReplayMessages } from "../src/execution/core/session-replay.js"
import { completeSessionToolReplay } from "../src/execution/core/session-tool-replay.js"
import { createTurnExecutionBinding } from "../src/execution/turn-binding.js"
import type { ProviderReplayMessage } from "../src/provider/index.js"
import type { WanexSessionCore } from "../src/sessions/index.js"
import { jsonToolResultContent, toolResultPart } from "../src/tools/index.js"
import { fakeModelEndpoint } from "./model-endpoint-fixture.js"

const call: ToolCallMessagePart = { type: "tool_call", id: "part_call", toolCallId: "call_1", toolName: "edit", input: { target: "file" } }
const binding = createTurnExecutionBinding({ modelEndpoint: fakeModelEndpoint("replay"), createdAt: 1 })

describe("historical tool replay evidence", () => {
  it("keeps complete history unchanged without execution or turn lookups", async () => {
    const { session, lookup, turns } = readSession()
    const sources = [message(1, "assistant", [call]), message(2, "tool", [toolResultPart(call.toolCallId, jsonToolResultContent({ applied: true }), false)]), message(3, "user", [text("next")])]
    const replay = asReplay(sources)
    expect(await completeSessionToolReplay(session, "ses_replay", sources, replay)).toEqual(replay)
    expect(lookup).not.toHaveBeenCalled()
    expect(turns).not.toHaveBeenCalled()
  })

  it("preserves captured partial results and restores only missing durable results, including resource evidence", async () => {
    const second = { ...call, id: "part_second", toolCallId: "call_2" }
    const recorded = toolResultPart(second.toolCallId, [{ type: "resource", resourceId: "res_immutable", sha256: "a".repeat(64), sizeBytes: 42, kind: "artifact" }], false)
    const { session, lookup, turns } = readSession({ ...execution(), toolCallId: second.toolCallId, content: recorded.content, contentDigest: recorded.contentDigest })
    const sources = [message(1, "assistant", [call, second]), message(2, "tool", [toolResultPart(call.toolCallId, jsonToolResultContent({ first: true }), false)]), message(3, "user", [text("next")])]
    const replay = await completeSessionToolReplay(session, "ses_replay", sources, asReplay(sources))
    expect(replay[1]?.content).toBe(sources[1]?.content)
    expect(replay[2]).toEqual({ role: "tool", content: [recorded] })
    expect(replay[3]?.content).toBe(sources[2]?.content)
    expect(lookup).toHaveBeenCalledExactlyOnceWith({ turnId: "turn_1", sourceMessageId: "msg_1", toolCallId: "call_2" })
    expect(turns).not.toHaveBeenCalled()
  })

  it.each(["succeeded", "failed", "denied"] as const)("reuses the exact %s result without interpreting it as a new invocation", async state => {
    const result = toolResultPart(call.toolCallId, jsonToolResultContent({ original: state }), state !== "succeeded")
    const { session, turns } = readSession({ ...execution(), state, content: result.content, contentDigest: result.contentDigest, isError: result.isError })
    const source = message(1, "assistant", [call])
    const replay = await completeSessionToolReplay(session, "ses_replay", [source], asReplay([source]))
    expect(replay[1]?.content).toEqual([result])
    expect(turns).not.toHaveBeenCalled()
  })

  it.each([
    { state: null, turnState: "failed", status: "result_unavailable", effects: "unknown" },
    { state: "running", turnState: "failed", status: "result_unavailable", effects: "unknown" },
    { state: "running", turnState: "running", status: "in_progress", effects: "unknown" },
    { state: "recovery_required", turnState: "recovery_required", status: "recovery_required", effects: "unknown" },
    { state: "cancelled", turnState: "cancelled", status: "cancelled", effects: "unknown" },
    { state: "approved", turnState: "failed", status: "not_started", effects: "not_started" },
    { state: "approved", turnState: "running", status: "approved", effects: "not_started" },
    { state: "approval_required", turnState: "waiting", status: "approval_required", effects: "not_started" },
  ] as const)("projects $state/$turnState truthfully without fabricated success", async ({ state, turnState, status, effects }) => {
    const record = state === null ? null : withoutResult(execution({ state, attemptCount: state === "approved" || state === "approval_required" ? 0 : 1 }))
    const { session } = readSession(record, turnState)
    const source = message(1, "assistant", [call])
    const replay = await completeSessionToolReplay(session, "ses_replay", [source], asReplay([source]))
    expect(replay[1]?.content).toMatchObject([{ type: "tool_result", isError: true, content: [{ type: "json", value: { kind: "tool_replay_status", status, effects, turnState } }] }])
  })

  it("scopes reused call and part IDs to their original turn and source message", async () => {
    const { session, lookup } = readSession()
    const sources = [message(1, "assistant", [call]), message(2, "user", [text("next")]), message(3, "assistant", [structuredClone(call)], "turn_2")]
    lookup.mockImplementation(async request => execution({ turnId: request.turnId, sourceMessageId: request.sourceMessageId, ...resultFields(request.turnId) }))
    const replay = await completeSessionToolReplay(session, "ses_replay", sources, asReplay(sources))
    expect(replay[1]?.content).toMatchObject([{ content: [{ value: "turn_1" }] }])
    expect(replay[4]?.content).toMatchObject([{ content: [{ value: "turn_2" }] }])
  })

  it("supports unique cloned compiler content but rejects ambiguous provenance", async () => {
    const { session } = readSession()
    const source = message(1, "assistant", [call])
    const clone = structuredClone(asReplay([source]))
    await expect(completeSessionToolReplay(session, "ses_replay", [source], clone)).resolves.toHaveLength(2)
    await expect(completeSessionToolReplay(session, "ses_replay", [source, message(2, "assistant", [structuredClone(call)], "turn_2")], clone)).rejects.toThrow("unambiguous source")
    await expect(completeSessionToolReplay(session, "ses_replay", [source, message(2, "assistant", source.content, "turn_2")], asReplay([source]))).rejects.toThrow("unambiguous source")
  })

  it.each([
    { sessionId: "other_session" }, { turnId: "other_turn" }, { sourceMessageId: "other_message" },
    { toolCallId: "other_call" }, { toolName: "other_tool" }, { input: { target: "other_file" } },
    { contentDigest: "0".repeat(64) }, { isError: true },
  ])("rejects mismatched or damaged durable evidence %j", async change => {
    const { session } = readSession(execution(change))
    const source = message(1, "assistant", [call])
    await expect(completeSessionToolReplay(session, "ses_replay", [source], asReplay([source]))).rejects.toThrow()
  })

  it("rejects a settled execution whose required result is missing", async () => {
    const { session } = readSession(withoutResult(execution()))
    const source = message(1, "assistant", [call])
    await expect(completeSessionToolReplay(session, "ses_replay", [source], asReplay([source]))).rejects.toThrow("no canonical result")
  })

  it("rejects duplicate and orphan results before contacting a Provider", async () => {
    const { session } = readSession()
    const result = toolResultPart(call.toolCallId, jsonToolResultContent("ok"), false)
    for (const sources of [
      [message(1, "tool", [result])],
      [message(1, "assistant", [call, call])],
      [message(1, "assistant", [call]), message(2, "tool", [result, result])],
      [message(1, "assistant", [call]), message(2, "tool", [toolResultPart("other_call", result.content, false)])]
    ]) await expect(completeSessionToolReplay(session, "ses_replay", sources, asReplay(sources))).rejects.toThrow()
  })

  it("does not conceal storage errors as an unavailable result", async () => {
    const { session, lookup } = readSession()
    lookup.mockRejectedValue(new Error("storage unavailable"))
    const source = message(1, "assistant", [call])
    await expect(completeSessionToolReplay(session, "ses_replay", [source], asReplay([source]))).rejects.toThrow("storage unavailable")
  })

  it("compiles the original epoch boundaries before completing only the retained history", async () => {
    const { session, lookup } = readSession(execution({ sourceMessageId: "msg_4", turnId: "turn_2" }))
    const sources = [message(1, "user", [text("old")]), message(2, "assistant", [call]), message(3, "user", [text("recent")], "turn_2"), message(4, "assistant", [structuredClone(call)], "turn_2")]
    const canonical = structuredClone(sources)
    const summary = "Previous work was interrupted"
    const epoch: ContextEpochRecord = {
      id: "epoch_replay", sessionId: "ses_replay", jobId: "job_epoch", state: "active", generationState: "succeeded", generationAttempt: 1, maxProviderAttempts: 1,
      sourceHeadSequence: 4, sourceHeadMessageId: "msg_4", cutSequence: 2, cutMessageId: "msg_2", retainedFromSequence: 3, retainedFromMessageId: "msg_3",
      sourceDigest: "1".repeat(64), policy: { algorithm: "semantic-summary" }, policyDigest: "2".repeat(64), modelEndpoint: binding.modelEndpoint, requestDigest: "3".repeat(64),
      summary, summaryDigest: contextTextDigest(summary), tokenEstimateBefore: 100, tokenEstimateAfter: 50, tokenSavings: 50, createdAt: 1, updatedAt: 2, activatedAt: 2
    }
    const contextCompiler = new SemanticContextCompiler({ epochStore: { getActiveContextEpoch: async () => epoch } })
    const replay = await buildSessionReplayMessages({ session, sessionId: "ses_replay", messages: sources, contextCompiler })
    expect(replay.map(item => item.role)).toEqual(["assistant", "user", "assistant", "tool"])
    expect(replay[0]?.content).toMatchObject([{ text: expect.stringContaining(summary) }])
    expect(lookup).toHaveBeenCalledExactlyOnceWith({ turnId: "turn_2", sourceMessageId: "msg_4", toolCallId: "call_1" })
    expect(sources).toEqual(canonical)
  })
})

function readSession(record: ToolExecutionRecord | null = execution(), state: SessionTurnRecord["state"] = "failed") {
  const lookup = vi.fn<WanexSessionCore["getToolExecutionByCall"]>().mockResolvedValue(record)
  const turns = vi.fn<WanexSessionCore["listTurns"]>().mockImplementation(async request => [{
    id: request.turnIds![0]!, sessionId: request.sessionId, primaryInputId: "input_1", jobId: "job_1", state,
    executionBinding: binding, maxSteps: 4, createdAt: 1, updatedAt: 2
  }])
  // A read-only test boundary: there are deliberately no mutation methods.
  const session = { getToolExecutionByCall: lookup, listTurns: turns, readHistory: async () => ({ sessionId: "ses_replay", revisions: [] }) } as unknown as WanexSessionCore
  return { session, lookup, turns }
}

function execution(change: Partial<ToolExecutionRecord> = {}): ToolExecutionRecord {
  return {
    id: "execution_1", sessionId: "ses_replay", turnId: "turn_1", inputId: "input_1", sourceMessageId: "msg_1", principalId: "principal_1",
    toolCallId: call.toolCallId, toolName: call.toolName, input: call.input, descriptor: {}, permission: {}, state: "succeeded", attemptCount: 1,
    idempotencyKey: "execution_1", approvalRevision: 0, recoveryRevision: 0, createdAt: 1, updatedAt: 2,
    ...resultFields("original"), ...change
  }
}

function resultFields(value: string) {
  const result = toolResultPart(call.toolCallId, jsonToolResultContent(value), false)
  return { content: result.content, contentDigest: result.contentDigest, isError: result.isError }
}

function withoutResult(record: ToolExecutionRecord): ToolExecutionRecord {
  const { content, contentDigest, isError, ...rest } = record
  return rest
}

function message(sequence: number, role: SessionMessageRecord["role"], content: readonly MessagePart[], turnId = "turn_1"): SessionMessageRecord {
  return { id: `msg_${sequence}`, sessionId: "ses_replay", turnId, sequence, role, status: "completed", content, executionBindingDigest: binding.digest, createdAt: sequence, updatedAt: sequence }
}

function asReplay(messages: readonly SessionMessageRecord[]): ProviderReplayMessage[] {
  return messages.map(({ role, content, providerState }) => ({ role, content, providerState }))
}

function text(value: string): MessagePart {
  return { type: "text", id: `text_${value}`, text: value }
}
