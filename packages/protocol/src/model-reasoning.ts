/** A bounded, declarative wire contract, never executable provider expressions. */
export interface ModelReasoning {
  readonly source?: "provider" | "custom"
  readonly kind: "disabled" | "openai-effort" | "deepseek-effort" | "anthropic-effort" | "anthropic-budget" | "gemini-level" | "gemini-budget"
  readonly options: readonly { readonly id: string; readonly value: string | number }[]
}

export function normalizeModelReasoning(value: unknown): ModelReasoning {
  const source = record(value, ["kind", "options", "source"], 2)
  if (source.source !== undefined && source.source !== "provider" && source.source !== "custom") throw new Error("invalid reasoning source")
  if (source.kind === "disabled") {
    if (source.source !== "custom" || !Array.isArray(source.options) || source.options.length !== 0) throw new Error("invalid disabled reasoning declaration")
    return { kind: "disabled", options: [], source: "custom" }
  }
  if (!["openai-effort", "deepseek-effort", "anthropic-effort", "anthropic-budget", "gemini-level", "gemini-budget"].includes(String(source.kind))) throw new Error("invalid reasoning kind")
  if (!Array.isArray(source.options) || source.options.length < 1 || source.options.length > 16) throw new Error("reasoning requires 1 to 16 options")
  const kind = source.kind as ModelReasoning["kind"]
  const seen = new Set<string>()
  const values = new Set<string | number>()
  const options = source.options.map(value => {
    const option = record(value, ["id", "value"])
    if (typeof option.id !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(option.id) || option.id === "default" || seen.has(option.id)) throw new Error("invalid or duplicate reasoning option ID")
    seen.add(option.id)
    const wire = option.value
    if (kind.endsWith("budget")) {
      if (typeof wire !== "number" || !Number.isSafeInteger(wire) || wire < (kind === "anthropic-budget" ? 1024 : 0) || wire > 1048576) throw new Error("invalid reasoning budget")
    } else if (typeof wire !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(wire)) throw new Error("invalid reasoning effort")
    if (values.has(wire as string | number)) throw new Error("duplicate reasoning wire value")
    values.add(wire as string | number)
    return { id: option.id, value: wire as string | number }
  })
  return { kind, options, ...(source.source === undefined ? {} : { source: source.source as "provider" | "custom" }) }
}

export function validateModelReasoningSelection(model: { readonly reasoning?: ModelReasoning }, protocol: string, selection?: string): void {
  const capability = model.reasoning
  if (capability !== undefined && capability.kind !== "disabled") {
    const allowed =
      capability.kind === "openai-effort"
        ? protocol === "openai-chat-completions" || protocol === "openai-responses"
        : capability.kind === "deepseek-effort"
          ? protocol === "openai-chat-completions"
          : capability.kind.startsWith("anthropic-")
            ? protocol === "anthropic-messages"
            : protocol === "gemini-generate-content"
    if (!allowed) throw new Error("reasoning capability does not match provider protocol")
  }
  if (selection !== undefined && !capability?.options.some(option => option.id === selection)) throw new Error("reasoning option is not supported by this model")
}

function record(value: unknown, keys: readonly string[], min = keys.length): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value) || (Object.keys(value).length < min || Object.keys(value).length > keys.length) || Object.keys(value).some(key => !keys.includes(key))) throw new Error("invalid reasoning declaration")
  return value as Record<string, unknown>
}
