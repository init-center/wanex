import { describe, expect, it } from "vite-plus/test"
import { normalizeModelDescriptor, normalizeModelReasoning, type ModelReasoning } from "@wanex/protocol"
import { modelEndpointDigest, modelEndpointExecutionBinding, modelEndpointFromExecutionBinding, modelEndpointFromJson, modelEndpointToJson, normalizeModelEndpoint } from "../src/provider/model-endpoint.js"
import { OpenAICompatibleAdapter } from "../src/provider/adapters/openai-compatible.js"
import { AnthropicAdapter } from "../src/provider/adapters/anthropic.js"
import { GeminiAdapter } from "../src/provider/adapters/gemini.js"
import { testModelEndpoint } from "./model-endpoint-fixture.js"
import { reasoningRequestFields } from "../src/provider/reasoning.js"

const model = (reasoning: ModelReasoning) => ({ ...testModelEndpoint({ endpointId: "fixture", protocolId: "openai-chat-completions", providerId: "fixture", modelId: "fixture" }).model, features: ["reasoning" as const], reasoning })
const effort = { kind: "openai-effort", options: [{ id: "low", value: "low" }, { id: "high", value: "high" }] } as const

describe("model reasoning contract and wire fidelity", () => {
  it("validates bounded, distinct options without inventing a universal enum", () => {
    expect(normalizeModelReasoning({ kind: "openai-effort", options: [{ id: "future", value: "future" }] }).options[0]?.value).toBe("future")
    for (const value of [ { ...effort, extra: true }, { ...effort, options: [] }, { ...effort, options: [...effort.options, effort.options[0]] }, { ...effort, options: [{ id: "default", value: "high" }] }, { kind: "anthropic-budget", options: [{ id: "low", value: 100 }] }, { kind: "gemini-budget", options: [{ id: "low", value: 1.5 }] } ]) expect(() => normalizeModelReasoning(value)).toThrow()
    expect(() => normalizeModelDescriptor({ ...model(effort), features: [] })).toThrow(/reasoning/)
  })
  it("persists and freezes selection; selection and capability changes invalidate the digest", () => {
    const endpoint = normalizeModelEndpoint({ ...testModelEndpoint({ endpointId: "fixture", protocolId: "openai-chat-completions", providerId: "fixture", modelId: "fixture" }), model: model(effort), reasoningOptionId: "high" })
    expect(modelEndpointFromJson(modelEndpointToJson(endpoint))).toEqual(endpoint)
    const frozen = modelEndpointExecutionBinding(endpoint)
    expect(modelEndpointFromExecutionBinding(frozen).reasoningOptionId).toBe("high")
    expect(modelEndpointDigest({ ...endpoint, reasoningOptionId: "low" })).not.toBe(frozen.endpointDigest)
    expect(() => modelEndpointFromExecutionBinding({ ...frozen, reasoningOptionId: "low" })).toThrow(/digest/)
    expect(() => normalizeModelEndpoint({ ...endpoint, reasoningOptionId: "max" })).toThrow(/not supported/)
    expect(() => normalizeModelEndpoint({ ...endpoint, protocol: { id: "anthropic-messages" } })).toThrow(/protocol/)
  })
  it.each([
    ["openai-effort", "high", "openai-chat-completions", { reasoning_effort: "high" }],
    ["deepseek-effort", "high", "openai-chat-completions", { thinking: { type: "enabled" }, reasoning_effort: "high" }],
    ["deepseek-effort", "none", "openai-chat-completions", { thinking: { type: "disabled" } }],
    ["anthropic-effort", "max", "anthropic-messages", { thinking: { type: "adaptive" }, output_config: { effort: "max" } }],
    ["anthropic-budget", 2048, "anthropic-messages", { thinking: { type: "enabled", budget_tokens: 2048 } }],
    ["gemini-level", "low", "gemini-generate-content", { thinkingConfig: { thinkingLevel: "low" } }],
    ["gemini-budget", 0, "gemini-generate-content", { thinkingConfig: { thinkingBudget: 0 } }],
  ] as const)("serializes %s through the actual adapter", async (kind, value, protocol, fields) => {
    const descriptor = model({ kind, options: [{ id: "chosen", value }] })
    let body: Record<string, any> = {}
    const fetch = async (_url: string, init: { body?: string }) => { body = JSON.parse(init.body!); return { ok: true, status: 200, statusText: "OK", text: async () => "", body: (async function* () { yield `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }] })}\n\n` })() } }
    const options = { providerId: "fixture", model: descriptor, baseUrl: "https://fixture.invalid/v1", apiKey: "fixture", reasoningOptionId: "chosen", fetch }
    const adapter = protocol === "anthropic-messages" ? new AnthropicAdapter(options) : protocol === "gemini-generate-content" ? new GeminiAdapter(options) : new OpenAICompatibleAdapter(options)
    for await (const _ of adapter.stream({ messages: [], maxOutputTokens: 4096 })) { /* capture only */ }
    expect(protocol === "gemini-generate-content" ? body.generationConfig : body).toMatchObject(fields)
    expect(JSON.stringify(body)).not.toContain("reasoningOptionId")
  })
  it("model default omits control parameters and invalid budgets never make a request", () => {
    expect(reasoningRequestFields(model(effort), "openai-chat-completions")).toEqual({})
    expect(() => reasoningRequestFields(model({ kind: "anthropic-budget", options: [{ id: "high", value: 4096 }] }), "anthropic-messages", "high", 4096)).toThrow(/below/)
  })
})
