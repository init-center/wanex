import type { ModelDescriptor } from "@wanex/protocol"

/** Protocol defaults are route facts, never inferred from a model name. */
export function automaticOutputLimit(options: {
  readonly protocol: string
  readonly baseUrl: string
  readonly model: ModelDescriptor
  readonly reasoningOptionId?: string
}): number | undefined {
  const url = new URL(options.baseUrl)
  if (options.protocol === "gemini-generate-content" ||
    ((options.protocol === "openai-chat-completions" || options.protocol === "openai-responses") && url.protocol === "https:" &&
      (url.hostname === "api.openai.com" || url.hostname === "api.deepseek.com"))) return undefined
  const model = options.model
  const reasoning = model.reasoning
  const budget = reasoning?.kind === "anthropic-budget"
    ? reasoning.options.find(option => option.id === options.reasoningOptionId)?.value : undefined
  // Required Messages limits and unknown compatible endpoints need an explicit fallback.
  // This is a fallback, not a claim about the remote model's capability.
  const declared = model.limits?.maxOutputTokens
  const fallback = Math.max(32_768, typeof budget === "number" ? budget + 8192 : 0)
  return Math.min(declared ?? fallback, (model.limits?.contextWindowTokens ?? Infinity) - 1)
}

export function feasibleOutputLimit(limit: number | undefined, contextWindow: number | undefined, inputTokens: number): number | undefined {
  if (limit === undefined || contextWindow === undefined) return limit
  return Math.min(limit, Math.max(1, contextWindow - inputTokens))
}

/** Local compaction headroom is independent of the model's entire output capacity. */
export function outputHeadroom(model: ModelDescriptor, explicit?: number, reasoningOptionId?: string): number {
  if (explicit !== undefined) return explicit
  const ordinary = Math.max(1, Math.min(8192, model.limits?.maxOutputTokens ?? Infinity,
    Math.floor((model.limits?.contextWindowTokens ?? 81_920) / 10)))
  const budget = model.reasoning?.kind === "anthropic-budget"
    ? model.reasoning.options.find(option => option.id === reasoningOptionId)?.value : undefined
  return typeof budget === "number" ? Math.min(model.limits?.maxOutputTokens ?? Infinity,
    Math.max(ordinary, budget + 8192)) : ordinary
}
