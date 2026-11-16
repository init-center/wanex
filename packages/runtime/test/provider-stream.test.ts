import { describe, expect, it } from "vite-plus/test"
import {
  FakeProviderAdapter,
  ProviderStreamError,
  consumeTextProviderStream,
  type ProviderAdapter,
  type ProviderObservedEvent,
  type ProviderEvent
} from "../src/provider/index.js"
import { testConversationModel } from "./model-endpoint-fixture.js"

describe("provider stream contract", () => {
  it("retains state-only thinking in order without emitting invented public text", async () => {
    const observed: ProviderObservedEvent[] = []
    const state = { providerId: "scripted", modelId: "fixture", stateKind: "thinking" as const,
      replayPolicy: "required" as const, payload: { thinking: "", signature: "private-signature" } }
    const result = await consumeTextProviderStream({ provider: scripted([
      { type: "provider_state", partId: "thought", state },
      { type: "text_delta", partId: "answer", delta: "Answer" },
      { type: "finish", reason: "stop" }
    ]), request: { messages: [] }, observe: event => observed.push(event) })
    expect(result.parts).toEqual([
      { type: "reasoning", id: "thought", text: "", visibility: "internal", providerState: state },
      { type: "text", id: "answer", text: "Answer" }
    ])
    expect(result.providerState).toEqual([state])
    expect(observed.map(event => event.type)).toEqual(["text_delta", "finish"])
  })
  it("preserves independent reasoning and signatures but removes call-bound state on rejected arguments", async () => {
    const state = (stateKind: "reasoning" | "thinking" | "response_id" | "tool_replay" | "opaque") => ({
      providerId: "scripted", modelId: "fixture", stateKind, replayPolicy: "required" as const,
      payload: { thinking: "Independent thought", signature: "signed-state" }
    })
    const result = await consumeTextProviderStream({ provider: scripted([
      { type: "reasoning_delta", partId: "thought", delta: "Independent thought" },
      { type: "provider_state", partId: "thought", state: state("thinking") },
      { type: "provider_state", state: state("reasoning") },
      { type: "provider_state", state: state("response_id") },
      { type: "provider_state", state: state("tool_replay") },
      { type: "provider_state", state: state("opaque") },
      { type: "tool_call_start", index: 0, toolCallId: "bad" },
      { type: "tool_call_delta", toolCallId: "bad", toolNameDelta: "write", inputJsonDelta: "{" },
      { type: "tool_call_end", toolCallId: "bad" },
      { type: "finish", reason: "tool_calls" }
    ]), request: { messages: [] } })
    expect(result.providerState).toEqual([state("thinking"), state("reasoning")])
    expect(result.parts).toMatchObject([{ type: "reasoning", providerState: state("thinking") }])
    expect(result.parts.some(part => part.type === "tool_call")).toBe(false)
    expect(result.rejectedToolCall?.code).toBe("invalid_json")
  })
  it("downgrades a declared final answer when the provider actually truncates it", async () => {
    const result = await consumeTextProviderStream({ provider: scripted([
      { type: "text_delta", partId: "answer", delta: "Unfinished answer", outputPhase: "final_answer" },
      { type: "finish", reason: "length" },
    ]), request: { messages: [] } });
    expect(result.parts).toEqual([{ type: "text", id: "answer", text: "Unfinished answer", outputPhase: "partial_answer" }]);
  })
  it("preserves explicit output phases and rejects reclassification within a part", async () => {
    const result = await consumeTextProviderStream({ provider: scripted([
      {type:"text_delta",partId:"comment",delta:"Inspecting",outputPhase:"commentary"},
      {type:"text_delta",partId:"answer",delta:"Answer",outputPhase:"partial_answer"},
      {type:"text_delta",partId:"answer",delta:" continued"},
      {type:"finish",reason:"stop"},
    ]), request:{messages:[]} });
    expect(result.parts).toEqual([
      {type:"text",id:"comment",text:"Inspecting",outputPhase:"commentary"},
      {type:"text",id:"answer",text:"Answer continued",outputPhase:"partial_answer"},
    ]);
    await expect(consumeTextProviderStream({ provider: scripted([
      {type:"text_delta",partId:"same",delta:"progress",outputPhase:"commentary"},
      {type:"text_delta",partId:"same",delta:"answer",outputPhase:"final_answer"},
    ]), request:{messages:[]} })).rejects.toMatchObject({detail:{category:"protocol",outputObserved:true}});
  })
  it("preserves an explicitly public reasoning visibility across its continuation deltas", async () => {
    const observed: ProviderObservedEvent[] = []
    const result = await consumeTextProviderStream({ provider: scripted([
      { type: "reasoning_delta", partId: "thought", delta: "public ", visibility: "assistant" },
      { type: "reasoning_delta", partId: "thought", delta: "continuation" },
      { type: "finish", reason: "stop" }
    ]), request: { messages: [] }, observe: event => observed.push(event) })
    expect(observed.filter(event => event.type === "reasoning_delta").map(event => event.visibility)).toEqual(["assistant", "assistant"])
    expect(result.parts).toMatchObject([{ type: "reasoning", text: "public continuation", visibility: "assistant" }])
  })

  it("rejects a private-to-public visibility change before exposing that delta", async () => {
    const observed: ProviderObservedEvent[] = []
    await expect(consumeTextProviderStream({ provider: scripted([
      { type: "reasoning_delta", partId: "thought", delta: "private" },
      { type: "reasoning_delta", partId: "thought", delta: "public", visibility: "assistant" },
      { type: "finish", reason: "stop" }
    ]), request: { messages: [] }, observe: event => observed.push(event) })).rejects.toMatchObject({
      detail: { category: "protocol", outputObserved: true }
    })
    expect(observed).toEqual([{ type: "reasoning_delta", partId: "thought", delta: "private", visibility: "internal" }])
  })

  it("assembles canonical text and terminal metadata", async () => {
    const events: ProviderObservedEvent[] = []
    const result = await consumeTextProviderStream({
      provider: new FakeProviderAdapter({ responseText: "hello" }),
      request: { messages: [] },
      observe: (event) => events.push(event)
    })

    expect(events.map((event) => event.type)).toEqual(["text_delta", "finish"])
    expect(result.parts).toEqual([{ type: "text", id: "text_0", text: "hello" }])
    expect(result.finish.reason).toBe("stop")
  })

  it("assembles tool calls only after a complete lifecycle", async () => {
    const result = await consumeTextProviderStream({
      provider: new FakeProviderAdapter({ responseText: "unused", toolName: "lookup" }),
      request: { messages: [] }
    })

    expect(result.parts).toEqual([
      {
        type: "tool_call",
        id: "tool_call_0",
        toolCallId: "call_fake_0",
        toolName: "lookup",
        input: { source: "fake-provider" }
      }
    ])
  })

  it("fails closed on missing and duplicate terminal events", async () => {
    await expect(consumeTextProviderStream({ provider: scripted([
      { type: "text_delta", partId: "text", delta: "partial" }
    ]), request: { messages: [] } })).rejects.toMatchObject({
      detail: { category: "protocol", outputObserved: true }
    })

    await expect(consumeTextProviderStream({ provider: scripted([
      { type: "finish", reason: "stop" },
      { type: "finish", reason: "stop" }
    ]), request: { messages: [] } })).rejects.toBeInstanceOf(ProviderStreamError)
  })

  it("reports structured failure after partial output", async () => {
    await expect(consumeTextProviderStream({ provider: scripted([
      { type: "text_delta", partId: "text", delta: "partial" },
      { type: "error", error: {
        category: "server",
        message: "upstream failed",
        retryable: true,
        providerId: "scripted",
        modelId: "fixture",
        phase: "stream",
        statusCode: 503
      } }
    ]), request: { messages: [] } })).rejects.toMatchObject({
      detail: { category: "server", outputObserved: true, statusCode: 503 }
    })
  })

  it("keeps incomplete calls uncertain but records fully received invalid JSON without execution", async () => {
    await expect(consumeTextProviderStream({ provider: scripted([
      { type: "tool_call_start", index: 0, toolCallId: "call_incomplete" },
      { type: "finish", reason: "tool_calls" }
    ]), request: { messages: [] } })).rejects.toMatchObject({
      detail: { category: "protocol", outputObserved: true }
    })

    await expect(consumeTextProviderStream({ provider: scripted([
      { type: "tool_call_start", index: 0, toolCallId: "call_invalid" },
      { type: "tool_call_delta", toolCallId: "call_invalid", toolNameDelta: "lookup", inputJsonDelta: "{" },
      { type: "tool_call_end", toolCallId: "call_invalid" },
      { type: "finish", reason: "tool_calls" }
    ]), request: { messages: [] } })).resolves.toMatchObject({
      parts: [], rejectedToolCall: { index: 0, code: "invalid_json", inputBytes: 1 }, finish: { reason: "tool_calls" }
    })
  })

  it("requires finish reason and assembled tool calls to agree", async () => {
    await expect(consumeTextProviderStream({ provider: scripted([
      { type: "finish", reason: "tool_calls" }
    ]), request: { messages: [] } })).rejects.toMatchObject({
      detail: {
        category: "protocol",
        message: "provider finished with tool_calls but emitted no tool call",
        outputObserved: false
      }
    })

    await expect(consumeTextProviderStream({ provider: scripted([
      { type: "tool_call_start", index: 0, toolCallId: "call_mismatch" },
      {
        type: "tool_call_delta",
        toolCallId: "call_mismatch",
        toolNameDelta: "lookup",
        inputJsonDelta: "{}"
      },
      { type: "tool_call_end", toolCallId: "call_mismatch" },
      { type: "finish", reason: "stop" }
    ]), request: { messages: [] } })).rejects.toMatchObject({
      detail: {
        category: "protocol",
        message: "provider emitted a tool call but finished with stop",
        outputObserved: true
      }
    })
  })

  it("normalizes an already-aborted request as a structured terminal error", async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(consumeTextProviderStream({
      provider: new FakeProviderAdapter({ responseText: "unused" }),
      request: { messages: [], signal: controller.signal }
    })).rejects.toMatchObject({
      detail: { category: "aborted", retryable: false, outputObserved: false }
    })
  })

  it("ignores observer failure without changing provider completion", async () => {
    const result = await consumeTextProviderStream({
      provider: new FakeProviderAdapter({ responseText: "durable" }),
      request: { messages: [] },
      observe() { throw new Error("detached UI") }
    })
    expect(result.parts).toMatchObject([{ type: "text", text: "durable" }])
  })

  it("rejects decreasing cumulative usage", async () => {
    await expect(consumeTextProviderStream({ provider: scripted([
      { type: "usage", usage: { outputTokens: 10 } },
      { type: "usage", usage: { outputTokens: 9 } },
      { type: "finish", reason: "stop" }
    ]), request: { messages: [] } })).rejects.toMatchObject({
      detail: { category: "protocol", outputObserved: false }
    })
  })
})

function scripted(events: readonly ProviderEvent[]): ProviderAdapter {
  return {
    protocol: { id: "fake" },
    outputModalities: ["text"],
    providerId: "scripted",
    model: testConversationModel("fixture"),
    async *stream() { yield* events },
    buildReplayMessages() { return [] }
  }
}
