import { validateModelReasoningSelection, type ModelDescriptor } from "@wanex/protocol"

/** Resolves only admitted declarations. Default is omission, never a guessed tier. */
export function reasoningRequestFields(model: ModelDescriptor, protocol: string, selection?: string, maxOutputTokens?: number): Record<string, unknown> {
  validateModelReasoningSelection(model, protocol, selection)
  if (selection === undefined) return {}
  const capability = model.reasoning!
  const value = capability.options.find(option => option.id === selection)!.value
  switch (capability.kind) {
    case "disabled": throw new Error("reasoning selection is disabled")
    case "openai-effort":
      return protocol === "openai-responses"
        ? { reasoning: { effort: value, summary: "auto" } }
        : { reasoning_effort: value }
    case "deepseek-effort": return value === "none" ? { thinking: { type: "disabled" } } : { thinking: { type: "enabled" }, reasoning_effort: value }
    case "anthropic-effort": return { thinking: { type: "adaptive" }, output_config: { effort: value } }
    case "anthropic-budget":
      if (typeof value !== "number" || (maxOutputTokens === undefined || value >= maxOutputTokens)) throw new Error("thinking budget must be below max output tokens")
      return { thinking: { type: "enabled", budget_tokens: value } }
    case "gemini-level": return { thinkingConfig: { thinkingLevel: value } }
    case "gemini-budget": return { thinkingConfig: { thinkingBudget: value } }
  }
}
