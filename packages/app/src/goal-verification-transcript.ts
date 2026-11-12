import type { SessionMessageRecord } from "@wanex/protocol"

const MAX_TRANSCRIPT_BYTES = 63 * 1024
const MAX_MESSAGE_BYTES = 16 * 1024

/** Keeps complete recent records and marks bounded excerpts as incomplete evidence. */
export function goalVerificationTranscript(messages: readonly SessionMessageRecord[]) {
  const selected: Array<{ id: string; role: string; status: string; content: unknown; excerpted?: true }> = []
  let bytes = 2
  let omittedMessages = 0
  let excerptedMessages = 0
  for (const message of [...messages].sort((a, b) => b.sequence - a.sequence)) {
    const content = message.content.filter(part => part.type !== "reasoning" && part.visibility !== "provider_replay_only")
    let row: typeof selected[number] = {
      id: message.id, role: message.role, status: message.status, content,
    }
    const serialized = JSON.stringify(row)
    if (Buffer.byteLength(serialized, "utf8") > MAX_MESSAGE_BYTES) {
      // Excerpts are explicit strings, never malformed fragments of a JSON array.
      const text = Array.from(JSON.stringify(content))
      row = { ...row, content: { beginning: text.slice(0, 1000).join(""), ending: text.slice(-2000).join("") }, excerpted: true }
    }
    const size = Buffer.byteLength(JSON.stringify(row), "utf8") + 1
    if (bytes + size > MAX_TRANSCRIPT_BYTES) { omittedMessages++; continue }
    selected.push(row)
    bytes += size
    if (row.excerpted) excerptedMessages++
  }
  return { messages: selected.reverse(), omittedMessages, excerptedMessages, complete: omittedMessages === 0 && excerptedMessages === 0 }
}
