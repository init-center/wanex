import { expect, it } from "vite-plus/test";
import { transcriptWindow } from "../src/transcript-window.js";
import type { SessionMessageRecord } from "@wanex/protocol";
const message = (sequence: number, size = 10) => ({ sequence, text: "中".repeat(size) }) as unknown as SessionMessageRecord;
it("pages a huge turn as contiguous lossless byte-bounded windows", () => {
  const messages = Array.from({ length: 1000 }, (_, index) => message(index + 1));
  let remaining = messages; const collected: number[] = [];
  while (remaining.length) {
    const page = transcriptWindow(remaining, 500);
    expect(page.length).toBeGreaterThan(0); expect(page.length).toBeLessThan(20);
    expect(page.map(item => item.sequence)).toEqual(Array.from({ length: page.length }, (_, index) => page[0]!.sequence + index));
    expect(page.reduce((bytes, item) => bytes + Buffer.byteLength(JSON.stringify(item)), 0)).toBeLessThanOrEqual(500);
    collected.unshift(...page.map(item => item.sequence));
    remaining = remaining.filter(item => item.sequence < page[0]!.sequence);
  }
  expect(collected).toEqual(messages.map(item => item.sequence));
});
it("keeps an oversized immutable message whole without skipping older messages", () => {
  const huge = message(2, 2000); expect(transcriptWindow([message(1), huge], 500)).toEqual([huge]);
  expect(transcriptWindow([], 500)).toEqual([]);
});
