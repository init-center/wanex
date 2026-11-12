import { expect, it, vi } from "vite-plus/test"
import type { EphemeralQueryRequest, SessionMessageRecord } from "@wanex/protocol"
import { goalVerificationTranscript } from "../src/goal-verification-transcript.js"
import { verifyGoalAttempt } from "../src/goal-verifier.js"

function message(sequence: number, text: string): SessionMessageRecord {
  return { id: `message_${sequence}`, sessionId: "session", turnId: "turn", role: "assistant", status: "completed",
    sequence, createdAt: sequence, updatedAt: sequence, executionBindingDigest: "binding", content: [{ id: `part_${sequence}`, type: "text", text }] }
}
it("keeps the latest completion evidence and explicit bounded, valid Unicode excerpts", () => {
  const messages = Array.from({ length: 100 }, (_, i) => message(i, "旧记录".repeat(1000)))
  messages.push(message(100, "开头" + "🌷".repeat(20000) + "末尾文件已核对"), message(101, "LATEST_COMPLETION_EVIDENCE"))
  const transcript = goalVerificationTranscript(messages)
  const text = JSON.stringify(transcript)
  expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(64 * 1024)
  expect(JSON.parse(text)).toEqual(transcript)
  expect(text).toContain("LATEST_COMPLETION_EVIDENCE")
  expect(text).toContain("末尾文件已核对")
  expect(text).not.toMatch(/\\ud[89ab][0-9a-f]{2}|\\ud[cdef][0-9a-f]{2}|�/iu)
  expect(transcript.complete).toBe(false)
  expect(transcript.omittedMessages).toBeGreaterThan(0)
  expect(transcript.excerptedMessages).toBe(1)
  expect(transcript.messages.at(-1)?.id).toBe("message_101")
  expect(goalVerificationTranscript([...messages].reverse())).toEqual(transcript)
})

it("omits private reasoning from the verifier evidence", () => {
  const source = message(1, "Visible result")
  const transcript = goalVerificationTranscript([{ ...source, content: [...source.content,
    { id: "reasoning", type: "reasoning", text: "PRIVATE_REASONING", visibility: "internal" },
    { id: "replay", type: "text", text: "PRIVATE_REPLAY", visibility: "provider_replay_only" },
  ] }])
  expect(JSON.stringify(transcript)).not.toMatch(/PRIVATE/)
  expect(transcript.complete).toBe(true)
})

it.each(["continue", "succeeded", "inconclusive"] as const)("requires affirmative complete evidence for %s and keeps accounting separate from replay", async disposition => {
  const runEphemeralQuery = vi.fn(async (_request: EphemeralQueryRequest) => ({
    output: [{ type: "text" as const, id: "result", text: JSON.stringify({ disposition, result: disposition === "continue" ? "failed" : disposition === "succeeded" ? "passed" : "inconclusive", reason: "Evidence checked" }) }],
    finishReason: "stop", evidence: { outputDigest: "evidence" },
  }))
  const options = {
    host: { runEphemeralQuery }, objective: { id: "goal", sessionId: "session", objective: "Write once", successCriteria: [], boundaries: [], constraints: [] },
    attempt: { id: "attempt", attemptNumber: 1, turnId: "turn" }, messages: [message(1, "long".repeat(20000))],
    modelEndpointId: "model", modelEndpointDigest: "frozen", signal: new AbortController().signal, operationId: "batch",
  } as unknown as Parameters<typeof verifyGoalAttempt>[0]
  const result = await verifyGoalAttempt(options)
  expect(result.disposition).toBe(disposition === "continue" ? "inconclusive" : disposition)
  expect(runEphemeralQuery).toHaveBeenCalledWith(expect.objectContaining({ toolPolicy: "none", persistence: "none", expectedModelEndpointDigest: "frozen",
    accounting: { scope: { sessionId: "session", turnId: "turn", objectiveId: "goal" }, purpose: "goal_verification", operationId: "batch" } }))
  expect(runEphemeralQuery.mock.calls[0]).toHaveLength(1)
  expect(runEphemeralQuery.mock.calls[0]![0]).not.toHaveProperty("sessionId")
})
