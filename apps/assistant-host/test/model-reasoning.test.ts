import { expect, it, vi } from "vite-plus/test"
import { LocalModelCatalogResolver } from "../src/provider/catalog/resolver.js"
import { projectCatalogReasoning } from "../src/provider/catalog/reasoning.js"
import { discoveredReasoning, ReasoningDiscoveryCache, reasoningDiscoveryScope } from "../src/provider/reasoning-discovery.js"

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

it("isolates short-lived discovery by connection origin and credential and replaces removed capabilities", () => {
  vi.useFakeTimers()
  try {
    const cache = new ReasoningDiscoveryCache(), cap = discoveredReasoning({ supported_reasoning_efforts: ["high"] }, "openai-compatible")!
    const scope = (origin = "https://first.invalid/v1", credential = "first-key") => reasoningDiscoveryScope("openai-compatible", origin, credential)
    cache.remember(scope(), new Map([["model", cap]]))
    expect(cache.read(scope(), "model")).toEqual(cap)
    expect(cache.read(scope("https://second.invalid/v1"), "model")).toBeUndefined()
    expect(cache.read(scope(undefined, "changed-key"), "model")).toBeUndefined()
    expect(cache.read(scope(), "other-model")).toBeUndefined()
    expect(scope()).not.toContain("first-key")
    cache.remember(scope(), new Map()); expect(cache.read(scope(), "model")).toBeUndefined()
    cache.remember(scope(), new Map([["model", cap]])); vi.advanceTimersByTime(600_001); expect(cache.read(scope(), "model")).toBeUndefined()
  } finally { vi.useRealTimers() }
})
