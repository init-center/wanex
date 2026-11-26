import { normalizeModelReasoning, type ModelReasoning } from "@wanex/protocol"

/** models.dev supplies effort values. Wire modes need provider-specific evidence. */
export function projectCatalogReasoning(provider: string, modelId: string, source: unknown): ModelReasoning | undefined {
  if (!Array.isArray(source) || source.length === 0) return undefined
  const effort = source.find(option => option?.type === "effort")
  if (provider === "google" && effort !== undefined) return normalizeModelReasoning({ kind: "gemini-level", options: effort.values.filter((value: string) => ["minimal", "low", "medium", "high"].includes(value)).map((value: string) => ({ id: value, value })) })
  if (provider === "openai" && effort !== undefined) return normalizeModelReasoning({ kind: "openai-effort", options: effort.values.map((value: unknown) => ({ id: value, value })) })
  if (provider === "deepseek" && effort !== undefined) return normalizeModelReasoning({ kind: "deepseek-effort", options: [...(source.some(option => option?.type === "toggle") ? [{ id: "none", value: "none" }] : []), ...effort.values.map((value: unknown) => ({ id: value, value }))] })
  // Adaptive thinking is not interchangeable with the older budget API.
  const adaptive = ["claude-opus-4-6", "claude-sonnet-4-6", "claude-opus-4-7", "claude-opus-4-8", "claude-sonnet-5", "claude-fable-5"]
  if (provider === "anthropic" && adaptive.includes(modelId) && effort !== undefined) {
    const supported = modelId === "claude-opus-4-6" || modelId === "claude-sonnet-4-6" ? ["low", "medium", "high", "max"] : ["low", "medium", "high", "xhigh", "max"]
    return normalizeModelReasoning({ kind: "anthropic-effort", options: effort.values.filter((value: string) => supported.includes(value)).map((value: string) => ({ id: value, value })) })
  }
  const budget = source.find(option => option?.type === "budget_tokens")
  if (provider === "anthropic" && budget?.min === 1024) return normalizeModelReasoning({ kind: "anthropic-budget", options: [{ id: "budget_1024", value: 1024 }, { id: "budget_2048", value: 2048 }] })
  return undefined
}
