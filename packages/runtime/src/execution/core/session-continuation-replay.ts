import type { ProviderInvocationRecord, SessionMessageRecord } from "@wanex/protocol"
import type { ProviderReplayMessage } from "../../provider/index.js"
import { canonicalJson } from "../../provider/replay.js"
import type { WanexSessionCore } from "../../sessions/index.js"
import { OUTPUT_CONTINUATION_INSTRUCTION, TOOL_CORRECTION_INSTRUCTION } from "./incomplete-response.js"

/** Reconstruct runtime instructions from immutable receipts, never write history. */
export async function completeSessionContinuationReplay(
  session: Pick<WanexSessionCore, "listProviderInvocations">,
  sessionId: string,
  sources: readonly SessionMessageRecord[],
  messages: readonly ProviderReplayMessage[]
): Promise<ProviderReplayMessage[]> {
  const candidates = sources.filter(source => source.sessionId === sessionId && source.role === "assistant")
  if (!candidates.some(source => source.status === "partial")) return [...messages]
  const byContent = new Map<SessionMessageRecord["content"], SessionMessageRecord[]>()
  for (const source of candidates) {
    const group = byContent.get(source.content) ?? []
    group.push(source)
    byContent.set(source.content, group)
  }
  let byCanonicalContent: Map<string, SessionMessageRecord[]> | undefined
  const turns = new Map<string, Promise<readonly ProviderInvocationRecord[]>>()
  const replay: ProviderReplayMessage[] = []
  for (const message of messages) {
    if (message.role !== "assistant") { replay.push(message); continue }
    let matches = byContent.get(message.content)
    if (matches === undefined) {
      // Custom compilers may clone content. Include completed sources in this
      // fallback so identical text cannot inherit another message's correction.
      if (byCanonicalContent === undefined) {
        byCanonicalContent = new Map()
        for (const source of candidates) {
          const key = canonicalJson(source.content)
          const group = byCanonicalContent.get(key) ?? []
          group.push(source)
          byCanonicalContent.set(key, group)
        }
      }
      matches = byCanonicalContent.get(canonicalJson(message.content)) ?? []
    }
    if (!matches.some(source => source.status === "partial")) { replay.push(message); continue }
    if (matches.length !== 1) throw new Error("continuation replay has no unambiguous source message")
    const source = matches[0]!
    let pending = turns.get(source.turnId)
    if (pending === undefined) {
      pending = session.listProviderInvocations({ turnId: source.turnId })
      turns.set(source.turnId, pending)
    }
    const receipts = (await pending).filter(invocation => invocation.assistantMessageId === source.id)
    if (receipts.length === 0) { replay.push(message); continue }
    if (receipts.length !== 1) throw new Error("continuation replay has conflicting invocation receipts")
    const invocation = receipts[0]!
    const response = invocation.responseCheckpoint
    if (invocation.sessionId !== sessionId || invocation.turnId !== source.turnId || invocation.state !== "succeeded" ||
        response === undefined || canonicalJson(response.parts) !== canonicalJson(source.content) ||
        canonicalJson(response.providerState) !== canonicalJson(source.providerState ?? [])) {
      throw new Error("continuation replay does not match its immutable source checkpoint")
    }
    const instruction = response.rejectedToolCall !== undefined ? TOOL_CORRECTION_INSTRUCTION
      : response.finish.reason === "length" ? OUTPUT_CONTINUATION_INSTRUCTION : undefined
    // Older rejected receipts erased reasoning. Do not invent it or replay an
    // invalid assistant envelope. Keep the canonical transcript and correction.
    const erasedRejectedState = response.rejectedToolCall !== undefined && response.providerState.length === 0 &&
      !response.parts.some(part => part.type === "reasoning" && part.providerState !== undefined)
    if (!erasedRejectedState) replay.push(message)
    if (instruction !== undefined) replay.push({ role: "user", content: [{
      type: "text", id: `continuation_${invocation.id}`, text: instruction
    }] })
  }
  return replay
}
