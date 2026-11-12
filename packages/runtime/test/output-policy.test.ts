import { expect, it } from "vite-plus/test"
import { OpenAICompatibleAdapter, AnthropicAdapter } from "../src/provider/index.js"
import { automaticOutputLimit, feasibleOutputLimit, outputHeadroom } from "../src/provider/output-policy.js"
import { createTurnExecutionBinding } from "../src/execution/turn-binding.js"
import { testConversationModel, testModelEndpoint } from "./model-endpoint-fixture.js"
import { estimateContextCapacity } from "../src/context/capacity/index.js"

it.each(["https://api.openai.com/v1", "https://api.deepseek.com"])("omits the automatic output parameter on verified route %s", async baseUrl => {
  const bodies: Record<string, unknown>[] = []
  const adapter = new OpenAICompatibleAdapter({ providerId: "fixture", model: testConversationModel("model"), baseUrl, apiKey: "fixture",
    fetch: async (_url, init) => { bodies.push(JSON.parse(init.body!)); return { ok: true, status: 200, statusText: "OK", text: async () => "",
      body: (async function* () { yield 'data: {"choices":[{"delta":{"content":"Done"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' })() } } })
  for await (const _ of adapter.stream({ messages: [] })) { /* actual wire capture */ }
  expect(bodies[0]).not.toHaveProperty("max_tokens")
  expect(bodies[0]).not.toHaveProperty("max_completion_tokens")
  for await (const _ of adapter.stream({ messages: [], maxOutputTokens: 12345 })) { /* explicit caller cap */ }
  expect(bodies[1]).toHaveProperty("max_tokens", 12345)
})

it("uses model capability for required limits and fits a large thinking budget without silently lowering it", async () => {
  const bodies: Record<string, unknown>[] = []
  const model = { ...testConversationModel("claude", { limits: { maxOutputTokens: 64000, contextWindowTokens: 200000 } }),
    reasoning: { kind: "anthropic-budget" as const, options: [{ id: "high", value: 40000 }] } }
  const adapter = new AnthropicAdapter({ providerId: "anthropic", model, reasoningOptionId: "high", baseUrl: "https://api.anthropic.com/v1", apiKey: "fixture",
    fetch: async (_url, init) => { bodies.push(JSON.parse(init.body!)); return { ok: true, status: 200, statusText: "OK", text: async () => "",
      body: (async function* () { yield 'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\ndata: {"type":"message_stop"}\n\n' })() } } })
  for await (const _ of adapter.stream({ messages: [] })) { /* required wire limit */ }
  expect(bodies[0]).toMatchObject({ max_tokens: 64000, thinking: { type: "enabled", budget_tokens: 40000 } })
  await expect(async () => { for await (const _ of adapter.stream({ messages: [], maxOutputTokens: 4096 })) { /* invalid explicit cap */ } }).rejects.toThrow(/budget/)
  expect(bodies).toHaveLength(1)
  const messages = [{ role: "user" as const, content: [{ type: "text" as const, id: "long", text: "a".repeat(680_000) }] }]
  const ordinary = estimateContextCapacity({ model, tools: [], messages, maxOutputTokens: outputHeadroom(model) })
  expect(ordinary.decision).toBe("dispatch")
  expect(feasibleOutputLimit(adapter.defaultMaxOutputTokens, 200000, ordinary.inputTokens)).toBeLessThan(40000)
  // The selected thinking budget must trigger compaction before an invalid request,
  // rather than being clamped below 40000 or silently lowering reasoning strength.
  const selected = estimateContextCapacity({ model, tools: [], messages, maxOutputTokens: adapter.outputHeadroomTokens })
  expect(selected.decision).not.toBe("dispatch")
})

it("uses a declared compatible limit or a route fallback, without trusting lookalike domains", () => {
  const model = testConversationModel("alias")
  expect(automaticOutputLimit({ protocol: "openai-chat-completions", baseUrl: "https://api.deepseek.com.evil.test", model })).toBe(32768)
  expect(automaticOutputLimit({ protocol: "openai-chat-completions", baseUrl: "https://custom.test", model: { ...model, limits: { maxOutputTokens: 18000 } } })).toBe(18000)
  expect(createTurnExecutionBinding({ modelEndpoint: testModelEndpoint({ endpointId: "auto", protocolId: "fake", providerId: "fake", modelId: "auto" }) }).completion).toEqual({})
})

it("keeps request allowance separate from compaction headroom and clamps only an automatic request to remaining context", () => {
  const model = testConversationModel("large", { limits: { contextWindowTokens: 1000000, maxOutputTokens: 384000 } })
  const estimate = estimateContextCapacity({ model, maxOutputTokens: outputHeadroom(model), tools: [],
    messages: [{ role: "user", content: [{ type: "text", id: "large", text: "a".repeat(2_800_000) }] }] })
  expect(estimate.decision).toBe("dispatch")
  expect(estimate.inputTokenCeiling).toBe(991808)
  expect(feasibleOutputLimit(384000, 1000000, 800000)).toBe(200000)
  expect(outputHeadroom(model, 512)).toBe(512)
})

it("does not replay unsigned or empty Anthropic reasoning as an invalid assistant message", () => {
  const adapter = new AnthropicAdapter({ providerId: "anthropic", model: testConversationModel("claude"), baseUrl: "https://api.anthropic.com/v1", apiKey: "fixture" })
  expect(adapter.buildReplayMessages([{ role: "assistant", content: [{ type: "reasoning", id: "partial", text: "Unfinished", providerState: {
    providerId: "anthropic", modelId: "claude", replayPolicy: "optional", stateKind: "thinking", payload: { thinking: "Unfinished" }
  } }] }, { role: "user", content: [{ type: "text", id: "continue", text: "Continue" }] }])).toEqual([{ role: "user", content: "Continue" }])
})
