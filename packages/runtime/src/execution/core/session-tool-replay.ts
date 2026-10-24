import type {
  SessionMessageRecord,
  SessionTurnRecord,
  ToolCallMessagePart,
  ToolExecutionRecord,
  ToolResultMessagePart
} from "@wanex/protocol"
import type { ProviderReplayMessage } from "../../provider/index.js"
import { canonicalJson } from "../../provider/replay.js"
import type { WanexSessionCore } from "../../sessions/index.js"
import { jsonToolResultContent, toolResultPart } from "../../tools/parts.js"

/** Read projection only: never settle, invoke or rewrite historical work. */
export async function completeSessionToolReplay(
  session: WanexSessionCore,
  sessionId: string,
  sources: readonly SessionMessageRecord[],
  messages: readonly ProviderReplayMessage[]
): Promise<ProviderReplayMessage[]> {
  const replay: ProviderReplayMessage[] = []
  const turns = new Map<string, Promise<SessionTurnRecord>>()
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!
    if (message.role === "tool") {
      throw new Error("session replay contains an unmatched tool result")
    }
    replay.push(message)
    if (message.role !== "assistant") continue
    const calls = message.content.filter(
      (part): part is ToolCallMessagePart => part.type === "tool_call"
    )
    if (calls.length === 0) continue
    const callIds = new Set(calls.map(call => call.toolCallId))
    if (callIds.size !== calls.length) {
      throw new Error("session replay contains duplicate tool calls")
    }
    const results = new Set<string>()
    while (messages[index + 1]?.role === "tool") {
      const next = messages[++index]!
      for (const part of next.content) {
        if (part.type !== "tool_result" || !callIds.has(part.toolCallId) || results.has(part.toolCallId)) {
          throw new Error("session replay tool results do not match their source calls")
        }
        results.add(part.toolCallId)
      }
      replay.push(next)
    }
    const missing = calls.filter(call => !results.has(call.toolCallId))
    if (missing.length === 0) continue
    const source = replaySource(sessionId, sources, message)
    const content = await Promise.all(missing.map(async call => {
      const execution = await session.getToolExecutionByCall({
        turnId: source.turnId,
        sourceMessageId: source.id,
        toolCallId: call.toolCallId
      })
      if (execution !== null) assertExecutionIdentity(sessionId, source, call, execution)
      if (execution !== null && ["succeeded", "failed", "denied"].includes(execution.state)) {
        return recordedResult(call, execution)
      }
      let turn = turns.get(source.turnId)
      if (turn === undefined) {
        turn = readTurn(session, sessionId, source.turnId)
        turns.set(source.turnId, turn)
      }
      return unavailableResult(call, execution, await turn)
    }))
    // Insert before the next user/assistant message, after any captured partial
    // results. All adapters receive one complete contiguous result block.
    replay.push({ role: "tool", content })
  }
  return replay
}

function replaySource(
  sessionId: string,
  sources: readonly SessionMessageRecord[],
  message: ProviderReplayMessage
): SessionMessageRecord {
  const candidates = sources.filter(
    source => source.sessionId === sessionId && source.role === "assistant"
  )
  // Built-in compilers preserve content references, including after compaction.
  // A custom compiler may clone content, but ambiguous provenance cannot select
  // a different turn's result when a provider reuses call IDs or part IDs.
  const originals = candidates.filter(source => source.content === message.content)
  if (originals.length === 1) return originals[0]!
  const content = canonicalJson(message.content)
  const matches = candidates.filter(source => canonicalJson(source.content) === content)
  if (matches.length !== 1) {
    throw new Error("incomplete tool replay has no unambiguous source message")
  }
  return matches[0]!
}

function assertExecutionIdentity(
  sessionId: string,
  source: SessionMessageRecord,
  call: ToolCallMessagePart,
  execution: ToolExecutionRecord
): void {
  if (execution.sessionId !== sessionId || execution.turnId !== source.turnId ||
      execution.sourceMessageId !== source.id || execution.toolCallId !== call.toolCallId ||
      (source.inputId !== undefined && execution.inputId !== source.inputId) ||
      execution.toolName !== call.toolName || canonicalJson(execution.input) !== canonicalJson(call.input)) {
    throw new Error("historical tool result does not match its exact source call")
  }
}

function recordedResult(
  call: ToolCallMessagePart,
  execution: ToolExecutionRecord
): ToolResultMessagePart {
  if (execution.content === undefined || execution.contentDigest === undefined ||
      execution.isError === undefined) {
    throw new Error("settled historical tool execution has no canonical result")
  }
  if (execution.isError !== (execution.state !== "succeeded")) {
    throw new Error("historical tool result error flag does not match its state")
  }
  const result = toolResultPart(call.toolCallId, execution.content, execution.isError)
  if (result.contentDigest !== execution.contentDigest) {
    throw new Error("historical tool result content digest changed")
  }
  return result
}

async function readTurn(
  session: WanexSessionCore,
  sessionId: string,
  turnId: string
): Promise<SessionTurnRecord> {
  const [turn] = await session.listTurns({ sessionId, turnIds: [turnId] })
  if (turn?.id !== turnId || turn.sessionId !== sessionId) {
    throw new Error("historical tool source turn is missing")
  }
  return turn
}

function unavailableResult(
  call: ToolCallMessagePart,
  execution: ToolExecutionRecord | null,
  turn: SessionTurnRecord
): ToolResultMessagePart {
  const notStarted = execution !== null && execution.attemptCount === 0 &&
    (execution.state === "approved" || execution.state === "approval_required")
  const active = ["queued", "running", "waiting", "cancel_requested"].includes(turn.state)
  const status = execution?.state === "cancelled" ? "cancelled"
    : execution?.state === "recovery_required" ? "recovery_required"
    : notStarted ? active ? execution.state : "not_started"
    : active && execution !== null ? "in_progress" : "result_unavailable"
  return toolResultPart(call.toolCallId, jsonToolResultContent({
    kind: "tool_replay_status",
    status,
    turnState: turn.state,
    effects: notStarted ? "not_started" : "unknown",
    message: notStarted
      ? "This call has no invocation attempt. Approval does not mean it executed. This is a replay status, not a tool completion; do not execute historical work automatically."
      : "No completed result is recorded for this call. Its effects are unknown. This is a replay status, not a tool completion; verify current state and authorization before repeating any action."
  }), true)
}
