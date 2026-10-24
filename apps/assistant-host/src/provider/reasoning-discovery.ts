import { createHash } from "node:crypto"
import { normalizeModelReasoning, type ModelReasoning } from "@wanex/protocol"

export function reasoningDiscoveryScope(preset: string, baseUrl: string, credential?: string): string {
  return createHash("sha256").update(JSON.stringify([preset, baseUrl, credential ?? null])).digest("hex")
}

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

export class ReasoningDiscoveryCache {
  private readonly entries = new Map<string, { readonly expires: number; readonly models: ReadonlyMap<string, ModelReasoning | null> }>()
  remember(scope: string, models: ReadonlyMap<string, ModelReasoning | null>): void {
    this.entries.delete(scope)
    this.entries.set(scope, { expires: Date.now() + 600_000, models: new Map(models) })
    while (this.entries.size > 16) this.entries.delete(this.entries.keys().next().value!)
  }
  has(scope: string): boolean {
    const entry = this.entries.get(scope)
    if (entry === undefined || entry.expires < Date.now()) { this.entries.delete(scope); return false }
    return true
  }
  read(scope: string, modelId: string): ModelReasoning | null | undefined {
    const entry = this.entries.get(scope)
    if (entry === undefined || entry.expires < Date.now()) { this.entries.delete(scope); return undefined }
    return entry.models.get(modelId)
  }
}
