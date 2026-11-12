import { describe, expect, it } from "vite-plus/test";
import type { ProviderObservedEvent, ProviderRunEvent } from "@wanex/runtime/provider";
import { WanexAppConversationEventHub } from "../src/conversation-events.js";
import type { WanexAppConversationEvent } from "../src/types-events.js";

const run = (event: ProviderObservedEvent): ProviderRunEvent => ({
  sessionId: "session", inputId: "input", turnId: "turn", jobId: "job",
  attemptId: "attempt", invocationId: "invocation", providerId: "provider", modelId: "model", event,
});

describe("public conversation content and progress", () => {
  it("reconciles a durably published incomplete response by exact invocation even after recovery", () => {
    const hub = new WanexAppConversationEventHub();
    const events: WanexAppConversationEvent[] = [];
    hub.subscribeConversationEvents(event => events.push(event));
    hub.observeExecutionStage({ kind: "wanex-runtime.execution-stage", stage: "provider_response_published",
      sessionId: "session", inputId: "input", turnId: "turn", jobId: "job", invocationId: "recovered-invocation" });
    expect(events).toEqual([expect.objectContaining({ cause: "execution_progress", completedInvocationId: "recovered-invocation" })]);
    hub.dispose();
  });
  it.each([undefined, "internal", "provider_replay_only"] as const)("never publishes %s reasoning", visibility => {
    const hub = new WanexAppConversationEventHub();
    const events: WanexAppConversationEvent[] = [];
    hub.subscribeConversationEvents(event => events.push(event));
    hub.observeProviderEvent(run({ type: "reasoning_delta", partId: "private",
      delta: "private reasoning", ...(visibility === undefined ? {} : { visibility }) }));
    expect(events).toEqual([]);
    hub.dispose();
  });

  it("publishes bounded public reasoning with exact attempt and invocation identity", () => {
    const hub = new WanexAppConversationEventHub();
    const events: WanexAppConversationEvent[] = [];
    hub.subscribeConversationEvents(event => events.push(event));
    hub.observeProviderEvent(run({ type: "reasoning_delta", partId: "reason", visibility: "assistant", delta: "r".repeat(17_000) }));
    expect(events).toEqual([expect.objectContaining({
      kind: "wanex-app.conversation.assistant-part-delta", partType: "reasoning",
      partId: "reason", invocationId: "invocation", attemptId: "attempt",
      text: "r".repeat(16_384), truncated: true,
    })]);
    expect(JSON.stringify(events)).not.toContain('"providerId"');
    hub.dispose();
  });

  it("invalidates only persisted execution milestones and releases observer state", () => {
    const hub = new WanexAppConversationEventHub();
    const events: WanexAppConversationEvent[] = [];
    hub.subscribeConversationEvents(event => events.push(event));
    const source = run({ type: "text_delta", partId: "text", delta: "reply" });
    hub.observeProviderEvent(source);
    const stage = { kind: "wanex-runtime.execution-stage" as const,
      sessionId: source.sessionId, inputId: source.inputId, turnId: source.turnId,
      jobId: source.jobId, attemptId: source.attemptId };
    hub.observeExecutionStage({ ...stage, stage: "tool_execution_begin_requested" });
    expect(events).toHaveLength(1);
    hub.observeExecutionStage({ ...stage, stage: "tool_execution_begin_completed" });
    expect(events[1]).toMatchObject({ cause: "execution_progress", completedInvocationId: "invocation" });
    hub.dispose();
    hub.observeExecutionStage({ ...stage, stage: "tool_execution_settled" });
    expect(events).toHaveLength(2);
  });
  it("invalidates only after a Turn attempt is durably started, before Provider output", () => {
    const hub = new WanexAppConversationEventHub();
    const events: WanexAppConversationEvent[] = [];
    hub.subscribeConversationEvents(event => events.push(event));
    const stage = {kind:"wanex-runtime.execution-stage" as const,sessionId:"s",inputId:"i",turnId:"t",jobId:"j"};
    hub.observeExecutionStage({...stage,stage:"worker_claimed"});expect(events).toEqual([]);
    hub.observeExecutionStage({...stage,stage:"turn_attempt_started",attemptId:"a"});
    expect(events).toEqual([expect.objectContaining({cause:"execution_progress",reference:{sessionId:"s",inputId:"i",turnId:"t",jobId:"j"}})]);
    hub.dispose();
  });
  it("invalidates applied context compaction through the existing exact execution reference", () => {
    const hub = new WanexAppConversationEventHub();
    const events: WanexAppConversationEvent[] = [];
    hub.subscribeConversationEvents(event => events.push(event));
    hub.observeExecutionStage({kind:"wanex-runtime.execution-stage",stage:"context_compaction_applied",sessionId:"session",inputId:"input",turnId:"turn",jobId:"job",attemptId:"attempt"});
    expect(events).toEqual([expect.objectContaining({kind:"wanex-app.conversation.operation-invalidated",cause:"execution_progress",reference:{sessionId:"session",inputId:"input",turnId:"turn",jobId:"job"}})]);
    hub.dispose();
  });
});

it("projects one bounded reconnect event with the exact failed invocation and attempt", () => {
  const hub = new WanexAppConversationEventHub()
  const events: WanexAppConversationEvent[] = []
  hub.subscribeConversationEvents(event => events.push(event))
  hub.observeExecutionStage({ kind: "wanex-runtime.execution-stage", stage: "provider_reconnecting", sessionId: "s", inputId: "i", turnId: "t", jobId: "j", attemptId: "a", invocationId: "failed", retryCount: 2, maxRetries: 5 })
  expect(events).toEqual([expect.objectContaining({ completedInvocationId: "failed", reconnect: { attemptId: "a", retryCount: 2, maxRetries: 5 } })])
  hub.observeExecutionStage({ kind: "wanex-runtime.execution-stage", stage: "provider_reconnecting", sessionId: "s", inputId: "i", turnId: "t", jobId: "j", retryCount: 99, maxRetries: 5 })
  expect(events).toHaveLength(1)
  hub.dispose()
})
