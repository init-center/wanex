import type { SessionMessageRecord } from "@wanex/protocol";

export const TRANSCRIPT_PAGE_BYTES = 2 * 1024 * 1024;

/** A contiguous suffix keeps the next cursor lossless, including inside one huge turn.
 * One atomic message is always retained, even when it alone exceeds the budget.
 */
export function transcriptWindow(messages: readonly SessionMessageRecord[], budget = TRANSCRIPT_PAGE_BYTES): readonly SessionMessageRecord[] {
  let bytes = 0;
  let start = messages.length;
  while (start > 0) {
    const size = Buffer.byteLength(JSON.stringify(messages[start - 1]), "utf8");
    if (start < messages.length && bytes + size > budget) break;
    bytes += size;
    start--;
  }
  return messages.slice(start);
}
