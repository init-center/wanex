import { expect, it } from "vite-plus/test"
import type { SessionTurnRecord } from "@wanex/protocol"
import { statisticsBinding } from "./statistics-fixture.js"
import { conversationTermination, conversationTurnState } from "../src/conversation-termination.js"
import { projectWanexAppConversationOperationError } from "../src/conversation-operation-error.js"
import { projectWanexAppSessionTranscriptReadModel } from "../src/read-model.js"

it("projects historical succeeded/length as unfinished without rewriting its immutable records", () => {
  const turn: SessionTurnRecord = { id: "turn", sessionId: "session", primaryInputId: "input", jobId: "job", state: "succeeded",
    executionBinding: statisticsBinding(), maxSteps: 32, createdAt: 0, updatedAt: 200, finishedAt: 200, result: { finishReason: "length", steps: 7 } }
  const original = JSON.stringify(turn)
  expect(conversationTermination(turn)).toBe("output_limit")
  expect(conversationTurnState(turn)).toBe("failed")
  expect(projectWanexAppConversationOperationError(turn)).toMatchObject({ code: "output_limit" })
  const transcript = projectWanexAppSessionTranscriptReadModel("session", { inputs: [], turns: [turn], messages: [{
    id: "message", sessionId: "session", turnId: "turn", inputId: "input", sequence: 1, role: "assistant", status: "completed", outputPhase: "partial_answer",
    content: [{ type: "reasoning", id: "thinking", text: "Unfinished thought" }], executionBindingDigest: turn.executionBinding.digest, createdAt: 100, updatedAt: 200
  }] })
  expect(transcript.rows[0]?.process).toMatchObject({ state: "failed", termination: "output_limit", finishedAt: 200 })
  expect(JSON.stringify(turn)).toBe(original)
  expect(conversationTurnState({ ...turn, result: { finishReason: "stop" } })).toBe("succeeded")
})
