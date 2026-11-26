import { normalizeModelReasoning, type ModelReasoning } from "@wanex/protocol"

/** Optional provider extension. Plain /models IDs never prove adjustable reasoning. */
export function discoveredReasoning(entry: Record<string, unknown>, preset: string): ModelReasoning | null | undefined {
  if (preset === "deepseek" && entry.effort !== undefined) {
    const effort = entry.effort as { supported_levels?: unknown; default_level?: unknown }
    if (effort === null || !Array.isArray(effort.supported_levels) || effort.default_level !== undefined && !effort.supported_levels.includes(effort.default_level)) throw new Error("invalid DeepSeek effort metadata")
    if (effort.supported_levels.length === 0) return null
    return normalizeModelReasoning({ source: "provider", kind: "deepseek-effort", options: [{ id: "none", value: "none" }, ...effort.supported_levels.map(value => ({ id: value, value }))] })
  }
  if (preset !== "openai-compatible") return undefined
  if (entry.wanex_reasoning === null || entry.reasoning === false) return null
  if (entry.wanex_reasoning !== undefined) {
    const capability = normalizeModelReasoning(entry.wanex_reasoning)
    if (capability.kind !== "openai-effort" && capability.kind !== "deepseek-effort") throw new Error("incompatible discovered reasoning protocol")
    return { ...capability, source: "provider" }
  }
  if (entry.supported_reasoning_efforts !== undefined) {
    if (!Array.isArray(entry.supported_reasoning_efforts)) throw new Error("invalid supported reasoning efforts")
    if (entry.supported_reasoning_efforts.length === 0) return null
    return normalizeModelReasoning({ source: "provider", kind: "openai-effort", options: entry.supported_reasoning_efforts.map(value => {
      const effort = typeof value === "string" ? value : value?.reasoning_effort
      return { id: effort, value: effort }
    }) })
  }
  return undefined
}
