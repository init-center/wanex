import type { ProviderUsage } from "./types.js"
import type { ProviderTokenCounts } from "@wanex/protocol"
export type { ProviderTokenCounts } from "@wanex/protocol"

/** Canonical counts derived from provider-native usage. Cache is a subset of input;
 * reasoning is a subset of output. Never infer missing counts from text. */
export function providerTokenCounts(usage: ProviderUsage | undefined, protocol: string): ProviderTokenCounts {
  if (usage === undefined) return {}
  const count = (value: unknown): number | undefined =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined
  const nested = (key: string, field: string) => {
    const value = usage.metadata?.[key]
    return value && typeof value === "object" && !Array.isArray(value) ? count((value as Record<string, unknown>)[field]) : undefined
  }
  const cacheRead =
    count(usage.cacheReadTokens) ??
    (protocol === "openai-chat-completions"
      ? nested("prompt_tokens_details", "cached_tokens")
      : protocol === "openai-responses"
        ? nested("input_tokens_details", "cached_tokens")
        : undefined)
  const cacheWrite = count(usage.cacheWriteTokens)
  const reasoning =
    count(usage.reasoningTokens) ??
    (protocol === "openai-chat-completions"
      ? nested("completion_tokens_details", "reasoning_tokens")
      : protocol === "openai-responses"
        ? nested("output_tokens_details", "reasoning_tokens")
        : undefined)
  let input = count(usage.inputTokens)
  let output = count(usage.outputTokens)
  if (protocol === "anthropic-messages" && input !== undefined) {
    input = count(input + (cacheRead ?? 0) + (cacheWrite ?? 0))
  }
  if (protocol === "gemini-generate-content" && output !== undefined) output = count(output + (reasoning ?? 0))
  // Contradictory subset reports cannot support a percentage or a truthful breakdown.
  const validCache = input !== undefined && (cacheRead ?? 0) + (cacheWrite ?? 0) <= input
  return {
    ...(input === undefined ? {} : { inputTokens: input }),
    ...(output === undefined ? {} : { outputTokens: output }),
    ...(reasoning === undefined || output === undefined || reasoning > output ? {} : { reasoningTokens: reasoning }),
    ...(!validCache || cacheRead === undefined ? {} : { cacheReadTokens: cacheRead }),
    ...(!validCache || cacheWrite === undefined ? {} : { cacheWriteTokens: cacheWrite }),
  }
}
