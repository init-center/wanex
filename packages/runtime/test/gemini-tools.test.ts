import { describe, expect, it } from "vite-plus/test"
import type { ToolResultMessagePart } from "@wanex/protocol"
import { consumeProviderStream, type PreparedProviderReplayMessage, type ProviderRequest } from "../src/provider/index.js"
import { echoDefinition, geminiChunk, geminiFixture, geminiToolModel } from "./gemini-tools-fixture.js"
import { toolResultContentDigest } from "../src/tools/index.js"

const request = { messages: [], tools: [echoDefinition] }
const call = (id?: string, text = "hello") => ({ functionCall: { name: "echo", args: { text }, ...(id === undefined ? {} : { id }) } })
const result = (toolCallId: string, isError = false): ToolResultMessagePart => ({
  type: "tool_result", id: `result_${toolCallId}`, toolCallId, isError, content: [{ type: "text", text: toolCallId }],
  contentDigest: toolResultContentDigest([{ type: "text", text: toolCallId }])
})

describe("Gemini tool request and complete-call streaming", () => {
  it.each(["42_echo", "_echo", "-echo"])("accepts the documented function name %s and omitted zero-argument input", async (name) => {
    const { provider, fetch } = geminiFixture([[geminiChunk([{ functionCall: { name } }], "STOP")]])
    const response = await consumeProviderStream({ provider, request: { messages: [],
      tools: [{ name, description: "No arguments", inputSchema: { type: "object" } }] } })
    expect(response.parts[0]).toMatchObject({ type: "tool_call", toolName: name, input: {} })
    expect(JSON.parse(fetch.mock.calls[0]![1].body).tools[0].functionDeclarations[0].name).toBe(name)
  })

  it("rejects conflicting signatures before a tool response can be accepted", async () => {
    const { provider } = geminiFixture([[geminiChunk([{ ...call("a"), thoughtSignature: "private-one" }]),
      geminiChunk([{ text: "", thoughtSignature: "private-two" }], "STOP")]])
    const error = await consumeProviderStream({ provider, request }).catch((error: unknown) => error)
    expect(error).toMatchObject({ detail: { outputObserved: true, retryable: false } })
    expect(JSON.stringify(error)).not.toContain("private-")
  })

  it.each([
    ["auto", "AUTO"], ["none", "NONE"], ["required", "ANY"], [{ name: "echo" }, "ANY"]
  ] as const)("projects choice %j without inventing a parallel-disable field", async (toolChoice, mode) => {
    const { provider, fetch } = geminiFixture([[geminiChunk(toolChoice === "none" ? [{ text: "done" }] : [call("wire-1")], "STOP")]])
    await consumeProviderStream({ provider, request: { ...request, toolChoice, parallelToolCalls: false } })
    const body = JSON.parse(fetch.mock.calls[0]![1].body)
    expect(body.tools).toEqual([{ functionDeclarations: [{ name: "echo", description: "Echo text", parametersJsonSchema: echoDefinition.inputSchema }] }])
    expect(body.toolConfig).toEqual({ functionCallingConfig: { mode, ...(typeof toolChoice === "object" ? { allowedFunctionNames: ["echo"] } : {}) } })
    expect(JSON.stringify(body)).not.toMatch(/parallel|streamFunctionCallArguments/)
  })

  it("emits canonical calls and exact signed state without exposing signatures", async () => {
    const { provider } = geminiFixture([[geminiChunk([
      { text: "checking" }, { ...call("wire-1"), thoughtSignature: "private-signature" }, call("wire-2", "other")
    ], "STOP")]])
    const observed: unknown[] = []
    const response = await consumeProviderStream({ provider, request, observe: (event) => { observed.push(event) } })
    expect(response.parts).toEqual([
      { type: "text", id: "gemini_0", text: "checking" },
      { type: "tool_call", id: "tool_call_1", toolCallId: "wire-1", toolName: "echo", input: { text: "hello" } },
      { type: "tool_call", id: "tool_call_2", toolCallId: "wire-2", toolName: "echo", input: { text: "other" } }
    ])
    expect(response.finish.reason).toBe("tool_calls")
    expect(response.providerState.map((state) => state.payload)).toEqual([
      { protocol: provider.protocol.id, partId: "tool_call_1", functionCallId: "wire-1", signature: "private-signature" },
      { protocol: provider.protocol.id, partId: "tool_call_2", functionCallId: "wire-2" }
    ])
    expect(JSON.stringify(observed)).not.toContain("private-signature")
  })

  it("uses unique local IDs when the wire omits IDs and binds empty-text signature tails", async () => {
    const { provider } = geminiFixture([
      [geminiChunk([call()]), geminiChunk([{ text: "", thoughtSignature: "tail" }], "STOP")],
      [geminiChunk([call()], "STOP")]
    ])
    const first = await consumeProviderStream({ provider, request })
    const second = await consumeProviderStream({ provider, request })
    expect(first.parts[0]).toMatchObject({ type: "tool_call", toolCallId: expect.stringMatching(/^gemini_/) })
    expect(first.parts[0]).not.toEqual(second.parts[0])
    expect(first.providerState.map((state) => state.payload)).toEqual([
      { protocol: provider.protocol.id, partId: "tool_call_0", functionCallId: null },
      { protocol: provider.protocol.id, partId: "tool_call_0", signature: "tail" }
    ])
    const toolCallId = first.parts[0]!.type === "tool_call" ? first.parts[0]!.toolCallId : "invalid"
    const replay = provider.buildReplayMessages([
      { role: "assistant", content: first.parts.filter((part) => part.type !== "image_candidate"), providerState: first.providerState },
      { role: "tool", content: [result(toolCallId)] }
    ])
    expect(replay).toEqual([
      { role: "model", parts: [{ ...call(), thoughtSignature: "tail" }] },
      { role: "user", parts: [{ functionResponse: { name: "echo", response: { output: [{ type: "text", text: toolCallId }] } } }] }
    ])
  })

  it.each([
    { functionCall: { name: "unknown", args: {} } },
    { functionCall: { name: "echo", args: [] } },
    { functionCall: { name: "echo", args: "private-args" } },
    { functionCall: { name: "echo", id: "", args: {} } },
    { functionCall: { name: "echo", partialArgs: [] } },
    { functionCall: { name: "echo", args: {}, willContinue: true } },
    { ...call("same"), text: "ambiguous" },
    { ...call("same"), thought: true }
  ])("rejects malformed or unauthorized calls without leaking arguments %#", async (part) => {
    const { provider } = geminiFixture([[geminiChunk([part], "STOP")]])
    const error = await consumeProviderStream({ provider, request }).catch((error: unknown) => error)
    expect(error).toMatchObject({ detail: { outputObserved: true, retryable: false } })
    expect(JSON.stringify(error)).not.toContain("private-")
  })

  it.each(["MAX_TOKENS", "SAFETY", "OTHER", undefined])("does not settle calls after incomplete finish %s", async (finish) => {
    const { provider } = geminiFixture([[geminiChunk([call("a")], finish)]])
    if (finish === undefined) await expect(consumeProviderStream({ provider, request })).rejects.toMatchObject({ detail: { outputObserved: true } })
    else await expect(consumeProviderStream({ provider, request })).resolves.toMatchObject({ parts: [], finish: { reason: finish === "MAX_TOKENS" ? "length" : finish === "SAFETY" ? "content_filter" : "other" } })
  })

  it.each([
    { parts: [call("same"), call("same")], options: {} },
    { parts: [call("a"), call("b")], options: { parallelToolCalls: false } },
    { parts: [call("a")], options: { toolChoice: "none" as const } },
    { parts: [{ text: "done" }], options: { toolChoice: "required" as const } }
  ])("enforces whole-response tool constraints before execution %#", async ({ parts, options }) => {
    const { provider } = geminiFixture([[geminiChunk(parts, "STOP")]])
    await expect(consumeProviderStream({ provider, request: { ...request, ...options } })).rejects.toThrow()
  })

  it("rejects tools without model capability and invalid choices before network I/O", async () => {
    for (const [features, input] of [
      [[], request],
      [["tool_calling"], { ...request, parallelToolCalls: true }],
      [geminiToolModel.features, { ...request, tools: [echoDefinition, echoDefinition] }],
      [geminiToolModel.features, { ...request, toolChoice: { name: "missing" } }],
      [geminiToolModel.features, { messages: [], toolChoice: "required" }]
    ] as const) {
      const { provider, fetch } = geminiFixture([], { ...geminiToolModel, features })
      await expect(consumeProviderStream({ provider, request: input as ProviderRequest })).rejects.toThrow()
      expect(fetch).not.toHaveBeenCalled()
    }
  })
})

describe("Gemini ordered result replay", () => {
  it("preserves mixed image/text/call ordering and projects tool resources as descriptors", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64")
    const inlineData = { mimeType: "image/png", data: png.toString("base64") }
    const { provider } = geminiFixture([[geminiChunk([
      { text: "before" }, { inlineData, thoughtSignature: "image-signature" },
      { ...call("a"), thoughtSignature: "call-signature" }
    ], "STOP")]])
    const response = await consumeProviderStream({ provider, request: { ...request, outputModalities: ["text", "image"] } })
    expect(response.parts.map((part) => part.type)).toEqual(["text", "image_candidate", "tool_call"])
    const resource = { type: "resource" as const, resourceId: "image-resource", kind: "image" as const, mediaType: "image/png", sizeBytes: png.length, sha256: "a".repeat(64), bytes: png }
    const replay = provider.buildReplayMessages([
      { role: "user", content: [{ ...resource, id: "input-image" }] },
      { role: "assistant", content: response.parts.map((part) => part.type === "image_candidate" ? { ...resource, id: part.id } : part), providerState: response.providerState },
      { role: "tool", content: [{ ...result("a"), content: [resource] }] }
    ])
    expect(replay).toEqual([
      { role: "user", parts: [{ inlineData }] },
      { role: "model", parts: [{ text: "before" }, { inlineData, thoughtSignature: "image-signature" }, { ...call("a"), thoughtSignature: "call-signature" }] },
      { role: "user", parts: [{ functionResponse: { name: "echo", id: "a", response: { output: [{ type: "resource", resourceId: "image-resource", kind: "image", mediaType: "image/png", sizeBytes: png.length, sha256: "a".repeat(64) }] } } }] }
    ])
  })

  async function history() {
    const { provider } = geminiFixture([[geminiChunk([
      { ...call("a"), thoughtSignature: "signature-first" }, call("b", "second")
    ], "STOP")]])
    const response = await consumeProviderStream({ provider, request })
    const assistant: PreparedProviderReplayMessage = { role: "assistant", content: response.parts.filter((part) => part.type !== "image_candidate"), providerState: response.providerState }
    return { provider, assistant }
  }

  it("correlates same-name calls by ID and groups out-of-order results in original order", async () => {
    const { provider, assistant } = await history()
    expect(provider.buildReplayMessages([assistant,
      { role: "tool", content: [result("b", true)] }, { role: "tool", content: [result("a")] }
    ])).toEqual([
      { role: "model", parts: [{ ...call("a"), thoughtSignature: "signature-first" }, call("b", "second")] },
      { role: "user", parts: [
        { functionResponse: { id: "a", name: "echo", response: { output: [{ type: "text", text: "a" }] } } },
        { functionResponse: { id: "b", name: "echo", response: { error: [{ type: "text", text: "b" }] } } }
      ] }
    ])
  })

  it("preserves sequential call rounds and scopes state by provider/model/protocol", async () => {
    const { provider, assistant } = await history()
    const results: PreparedProviderReplayMessage = { role: "tool", content: [result("a"), result("b")] }
    const replay = provider.buildReplayMessages([assistant, results, assistant, results])
    expect(replay).toHaveLength(4)
    expect(replay[0]).toEqual(replay[2])
    for (const override of [{ providerId: "other" }, { modelId: "other" }, { payload: { protocol: "other" } }]) {
      const foreign = { ...assistant, providerState: assistant.providerState!.map((state) => ({ ...state, ...override })) }
      const serialized = JSON.stringify(provider.buildReplayMessages([foreign, results]))
      expect(serialized).not.toContain("signature-first")
      expect(serialized).not.toContain('"id":')
    }
  })

  it.each(["missing", "orphan", "duplicate", "interrupted"])("rejects %s result associations", async (kind) => {
    const { provider, assistant } = await history()
    const messages: PreparedProviderReplayMessage[] = [assistant, { role: "tool", content: [result("a")] }]
    if (kind === "orphan") messages.push({ role: "tool", content: [result("unknown")] })
    if (kind === "duplicate") messages.push({ role: "tool", content: [result("a")] })
    if (kind === "interrupted") messages.push({ role: "user", content: [{ type: "text", id: "u", text: "next" }] })
    expect(() => provider.buildReplayMessages(messages)).toThrow()
  })
})
