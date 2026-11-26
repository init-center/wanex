import { expect, it } from "vite-plus/test"
import { LocalModelCatalogResolver } from "../src/provider/catalog/resolver.js"
import { projectCatalogReasoning } from "../src/provider/catalog/reasoning.js"
import { discoveredReasoning } from "../src/provider/reasoning-discovery.js"

it("uses exact declarations; reasoning flags and familiar model names do not establish selectable tiers", () => {
  const resolver = new LocalModelCatalogResolver()
  expect(resolver.resolveConversationModel("openai", "gpt-5.2").reasoning?.options.map(option => option.id)).toEqual(["none", "low", "medium", "high", "xhigh"])
  expect(resolver.resolveConversationModel("openai", "private-gpt-5.2").reasoning).toBeUndefined()
  expect(discoveredReasoning({ id: "gpt-5.2", reasoning: true }, "openai-compatible")).toBeUndefined()
  expect(discoveredReasoning({ supported_reasoning_efforts: ["low", "high"] }, "openai-compatible")).toEqual({ source: "provider", kind: "openai-effort", options: [{ id: "low", value: "low" }, { id: "high", value: "high" }] })
  expect(() => discoveredReasoning({ supported_reasoning_efforts: ["low", "low"] }, "openai-compatible")).toThrow(/duplicate/)
  expect(() => discoveredReasoning({ wanex_reasoning: { kind: "anthropic-effort", options: [{ id: "high", value: "high" }] } }, "openai-compatible")).toThrow(/incompatible/)
})

it("keeps adaptive Claude modes distinct from legacy budgets and preserves the supported effort order", () => {
  const metadata = [{ type: "effort", values: ["low", "medium", "high", "max"] }, { type: "budget_tokens", min: 1024 }]
  expect(projectCatalogReasoning("anthropic", "claude-sonnet-4-6", metadata)).toEqual({ kind: "anthropic-effort", options: ["low", "medium", "high", "max"].map(value => ({ id: value, value })) })
  expect(projectCatalogReasoning("anthropic", "claude-opus-4-6", metadata)?.options.at(-1)?.id).toBe("max")
  expect(projectCatalogReasoning("anthropic", "claude-sonnet-4-5", metadata)?.kind).toBe("anthropic-budget")
  expect(projectCatalogReasoning("deepseek", "anything", undefined)).toBeUndefined()
  expect(discoveredReasoning({ effort: { supported_levels: ["low", "high", "max"], default_level: "high" } }, "deepseek")?.options.map(option => option.id)).toEqual(["none", "low", "high", "max"])
})
