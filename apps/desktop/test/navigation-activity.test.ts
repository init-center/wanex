import { describe, expect, it } from "vite-plus/test";
import type { Snapshot } from "@wanex/assistant-ui";
import type { ClientEvent } from "@wanex/assistant-ui/client";
import { NavigationActivity } from "../src/renderer/assistant/navigation-activity.js";

const snapshot = (state: string, sequence: number, operationId = "one", streamId = "stream") => ({
  eventStreamId: streamId, eventCursor: sequence,
  conversation: { sessionId: "session", operationId, state, operation: { approvals: { items: [] } } },
}) as unknown as Snapshot;
const delta = (sequence: number, operationId = "one", streamId = "stream"): ClientEvent => ({
  kind: "assistant-part-delta", operationId, sessionId: "session", sequence, position: { streamId, sequence },
  attemptId: "attempt", invocationId: "invocation", partId: "part", partType: "text", text: "hi", at: 1,
});
const terminal = (sequence: number, state: "approval" | "completed" = "completed", operationId = "one"): ClientEvent => ({
  kind: "snapshot-invalidated", operationId, sessionId: "session", position: { streamId: "stream", sequence },
  cause: state === "approval" ? "execution_suspended" : "execution_settled", attention: { state, id: `${sequence}`, at: 1 },
});
describe("connection-local navigation activity", () => {
  it("keeps running after selecting elsewhere, admits approval, and clears the exact terminal operation", () => {
    const activity = new NavigationActivity(); activity.snapshot(snapshot("running", 1));
    activity.snapshot({ ...snapshot("idle", 2), conversation: { sessionId: "other", state: "idle" } } as unknown as Snapshot);
    expect(activity.read("session")).toBe("running");
    expect(activity.event(terminal(3, "approval"))).toBe(true); expect(activity.read("session")).toBe("approval");
    expect(activity.event(delta(4))).toBe(true); expect(activity.read("session")).toBe("running");
    expect(activity.event(terminal(5))).toBe(true); expect(activity.read("session")).toBeUndefined();
    expect(activity.event(delta(4))).toBe(false); expect(activity.read("session")).toBeUndefined();
  });
  it("does not let stale reads, old operations, or retired streams overwrite live evidence", () => {
    const activity = new NavigationActivity(); activity.snapshot(snapshot("running", 1)); activity.event(delta(4));
    activity.snapshot(snapshot("succeeded", 2)); expect(activity.read("session")).toBe("running");
    activity.snapshot({ ...snapshot("idle", 2), conversation: { sessionId: "session", state: "idle" } } as unknown as Snapshot);
    expect(activity.read("session")).toBe("running");
    activity.event(terminal(5)); activity.event(delta(6, "two"));
    activity.event(terminal(4)); expect(activity.read("session")).toBe("running");
    activity.snapshot(snapshot("waiting", 2, "new", "replacement"));
    expect(activity.read("session")).toBe("waiting"); activity.event(delta(100)); expect(activity.read("session")).toBe("waiting");
    activity.snapshot(snapshot("succeeded", 3, "new", "replacement")); expect(activity.read("session")).toBeUndefined();
  });
  it("does not guess background execution from generic invalidations, queues or a missing cursor", () => {
    const activity = new NavigationActivity();
    const event = delta(1); if (event.kind !== "assistant-part-delta") throw new Error("fixture");
    const { position: _, ...legacy } = event; expect(activity.event(legacy)).toBe(false);
    expect(activity.event({ kind: "snapshot-invalidated", sessionId: "session", operationId: "one", cause: "execution_progress" })).toBe(false);
    activity.snapshot(snapshot("waiting", 1)); expect(activity.read("session")).toBe("waiting");
    activity.snapshot({ ...snapshot("waiting", 2), conversation: { ...snapshot("waiting", 2).conversation, operation: { approvals: { items: [{}] } } } } as unknown as Snapshot);
    expect(activity.read("session")).toBe("approval");
    expect(new NavigationActivity().read("session")).toBeUndefined();
  });
});
