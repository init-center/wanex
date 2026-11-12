import { describe, expect, it } from "vite-plus/test";
import { appendAssistantPart, checkpointAssistantStream, mergeAssistantStreams, reconnectAssistantStream, shouldDiscardAssistantStream } from "../src/application/conversation/stream.js";

const delta = (sequence = 1) => ({ attemptId: "attempt-a", invocationId: "invocation-a", partId: "reason",
  partType: "reasoning" as const, text: "thinking", sequence, at: sequence });

describe("assistant public Part stream", () => {
  it("reconciles checkpointed incomplete terminal output while preserving an uncommitted transport failure", () => {
    for (const code of ["output_limit", "content_filter", "incomplete_response", "empty_response"]) {
      expect(shouldDiscardAssistantStream("failed", code)).toBe(true);
      expect(shouldDiscardAssistantStream("running", code)).toBe(false);
    }
    expect(shouldDiscardAssistantStream("failed", "provider_failed")).toBe(false);
  });
  it("discards uncommitted content after cancellation, interruption and completed publication", () => {
    for (const state of ["succeeded","cancelled","interrupted"]) expect(shouldDiscardAssistantStream(state)).toBe(true);
    for (const state of ["running","cancel_requested","waiting","failed","recovery_required"]) expect(shouldDiscardAssistantStream(state)).toBe(false);
  });
  it("preserves text/reasoning boundaries and ignores duplicate or out-of-order deltas", () => {
    const first = appendAssistantPart(undefined, delta());
    expect(appendAssistantPart(first, delta())).toBe(first);
    expect(appendAssistantPart(first, { ...delta(), sequence: 0 })).toBe(first);
    const next = appendAssistantPart(first, { ...delta(2), partType: "text", partId: "answer", text: "answer" });
    expect(next.parts.map(part => [part.type, part.text])).toEqual([["reasoning", "thinking"], ["text", "answer"]]);
  });

  it("fences checkpointed invocations without dropping a newer model call", () => {
    const first = appendAssistantPart(undefined, delta());
    const next = appendAssistantPart(first, { ...delta(3), invocationId: "invocation-b", text: "new thought" });
    const checkpoint = checkpointAssistantStream(next, "invocation-a", 2, 2)!;
    expect(checkpoint.parts.map(part => part.text)).toEqual(["new thought"]);
    expect(appendAssistantPart(checkpoint, { ...delta(4), text: "late" })).toBe(checkpoint);
    expect(mergeAssistantStreams(next, checkpoint)?.parts.map(part => part.text)).toEqual(["new thought"]);
  });

  it("does not append contents from a previous attempt", () => {
    const first = appendAssistantPart(undefined, delta());
    const retry = appendAssistantPart(first, { ...delta(2), attemptId: "attempt-b", text: "retried" });
    expect(retry.parts.map(part => part.text)).toEqual(["retried"]);
    expect(retry.attemptId).toBe("attempt-b");
  });

  it("bounds both accumulated content and number of Parts", () => {
    let current = appendAssistantPart(undefined, { ...delta(), text: "r".repeat(100_000) });
    expect(current.parts.reduce((total, part) => total + part.text.length, 0)).toBe(65_536);
    for (let index = 2; index < 100; index += 1) current = appendAssistantPart(current, { ...delta(index), partId: `part-${index}` });
    expect(current.parts.length).toBe(64);
    expect(current.parts.reduce((total, part) => total + part.text.length, 0)).toBeLessThanOrEqual(65_536);
  });
});


it("fences interrupted deltas, retains other parts, and clears reconnect on fresh output", () => {
  const current = appendAssistantPart(appendAssistantPart(undefined, delta()), { ...delta(2), invocationId: "other", partType: "text", text: "retained" });
  const reconnect = reconnectAssistantStream(current, { attemptId: "attempt-a", retryCount: 1, maxRetries: 5 }, "invocation-a", 3, 3);
  expect(reconnect.phase).toBe("reconnecting");
  expect(reconnect.parts.map(part => part.text)).toEqual(["retained"]);
  expect(appendAssistantPart(reconnect, { ...delta(4), text: "late" })).toBe(reconnect);
  expect(mergeAssistantStreams(current, reconnect)?.phase).toBe("reconnecting");
  const recovered = appendAssistantPart(reconnect, { ...delta(5), invocationId: "new", partType: "text", text: "recovered" });
  expect(recovered.reconnect).toBeUndefined(); expect(recovered.phase).toBe("text");
  expect(recovered.parts.map(part => part.text)).toEqual(["retained", "recovered"]);
  expect(shouldDiscardAssistantStream("failed", "provider_connection_lost")).toBe(true);
});
