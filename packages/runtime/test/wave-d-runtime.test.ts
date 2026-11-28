import { describe, expect, it } from "vite-plus/test";
import { BoundedExecutionCapture } from "../src/execution/capture.js";

describe("Wave D runtime regression suite", () => {
  it("preserves exact head and tail bytes in BoundedExecutionCapture across many chunks", () => {
    const capture = new BoundedExecutionCapture(10);
    for (let i = 0; i < 26; i += 1) {
      capture.append(Buffer.from(String.fromCharCode(97 + i)));
    }
    const snap = capture.snapshot();
    expect(snap.observedBytes).toBe(26);
    expect(snap.retainedBytes).toBe(10);
    expect(snap.truncated).toBe(true);
    // head budget = ceil(10/2) = 5 ("abcde"), tail budget = 5 ("vwxyz")
    expect(snap.text).toBe("abcdevwxyz");
    expect(Buffer.from(snap.bytes).toString("utf8")).toBe("abcdevwxyz");
  });

  it("handles chunk boundaries spanning head into tail without truncation loss", () => {
    const capture = new BoundedExecutionCapture(8);
    capture.append(Buffer.from("123"));
    capture.append(Buffer.from("4567890"));
    const snap = capture.snapshot();
    expect(snap.observedBytes).toBe(10);
    expect(snap.retainedBytes).toBe(8);
    expect(snap.truncated).toBe(true);
    expect(snap.text).toBe("12347890");
  });

  it("does not mark truncated when total bytes equal the exact limit", () => {
    const capture = new BoundedExecutionCapture(6);
    capture.append(Buffer.from("ab"));
    capture.append(Buffer.from("cd"));
    capture.append(Buffer.from("ef"));
    const snap = capture.snapshot();
    expect(snap.observedBytes).toBe(6);
    expect(snap.retainedBytes).toBe(6);
    expect(snap.truncated).toBe(false);
    expect(snap.text).toBe("abcdef");
  });
});
