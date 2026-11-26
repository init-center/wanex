import type { ProviderConnectionCommand, ProviderModelOverrides } from "@wanex/assistant/provider-configuration"
import { normalizeModelReasoning } from "@wanex/protocol"
import { isProviderConnectionPresetId } from "@wanex/assistant/provider-configuration"
import { isRecord, WebHostHttpError } from "../web-host/http-error.js"

export function parseProviderConnectionCommand(value: unknown): ProviderConnectionCommand {
  if (!isRecord(value)) throw invalid()
  const action = value.action
  if (action === "select-purpose") {
    if (Object.keys(value).some(key => !["action", "purpose", "endpointId", "expectedEndpointId"].includes(key)) ||
        !["default", "vision", "image-generation", "lightweight"].includes(value.purpose as string)) throw invalid()
    return { action, purpose: value.purpose as "default" | "vision" | "image-generation" | "lightweight",
      endpointId: value.endpointId === null ? null : text(value.endpointId, 256),
      expectedEndpointId: value.expectedEndpointId === null ? null : text(value.expectedEndpointId, 256) }
  }
  const fields = action === "connect" ? ["action", "connectionId", "presetId", "credential", "baseUrl"]
    : action === "refresh-models" ? ["action", "connectionId", "expectedModelsDigest"]
    : action === "add-model" ? ["action", "connectionId", "expectedModelsDigest", "modelId", "operation", "imageProtocol"]
    : action === "configure-model" ? ["action", "connectionId", "expectedModelsDigest", "endpointId", "enabled", "overrides"]
    : action === "change-credential" ? ["action", "connectionId", "expectedModelsDigest", "expectedConnectionRevision", "credential"] : undefined
  if (fields === undefined || Object.keys(value).some(key => !fields.includes(key))) throw invalid()
  const connectionId = text(value.connectionId, 256)
  if (action === "connect") {
    if (typeof value.presetId !== "string" || !isProviderConnectionPresetId(value.presetId) || value.baseUrl !== undefined && value.presetId !== "openai-compatible") throw invalid()
    return { action, connectionId, presetId: value.presetId, credential: text(value.credential, 16_384),
      ...(value.baseUrl === undefined ? {} : { baseUrl: text(value.baseUrl, 2048) }) }
  }
  const digest = value.expectedModelsDigest
  if (digest !== null && (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest))) throw invalid()
  const base = { connectionId, expectedModelsDigest: digest as string | null }
  if (action === "refresh-models") return { action, ...base }
  if (action === "add-model") {
    if (value.operation !== undefined && value.operation !== "conversation" && value.operation !== "image.generate") throw invalid()
    if (value.imageProtocol !== undefined && (value.operation !== "image.generate" || !["openai-images", "openai-responses-image"].includes(value.imageProtocol as string))) throw invalid()
    return { action, ...base, ...(value.imageProtocol === undefined ? {} : { imageProtocol: value.imageProtocol as "openai-images" | "openai-responses-image" }), modelId: text(value.modelId, 256), ...(value.operation === undefined ? {} : { operation: value.operation }) }
  }
  if (action === "change-credential") {
    if (!Number.isSafeInteger(value.expectedConnectionRevision) || (value.expectedConnectionRevision as number) < 1) throw invalid()
    return { action, ...base, expectedConnectionRevision: value.expectedConnectionRevision as number, credential: text(value.credential, 16_384) }
  }
  if (action !== "configure-model" || value.enabled === undefined && value.overrides === undefined || value.enabled !== undefined && typeof value.enabled !== "boolean") throw invalid()
  return { action, ...base, endpointId: text(value.endpointId, 256),
    ...(value.enabled === undefined ? {} : { enabled: value.enabled as boolean }),
    ...(value.overrides === undefined ? {} : { overrides: parseOverrides(value.overrides) }) }
}

function parseOverrides(value: unknown): ProviderModelOverrides | null {
  if (value === null) return null
  if (!isRecord(value) || Object.keys(value).some(key => !["displayName", "contextWindowTokens", "maxOutputTokens", "vision", "toolCalling", "reasoning"].includes(key)) ||
      [value.vision, value.toolCalling].some(flag => flag !== undefined && typeof flag !== "boolean") ||
      [value.contextWindowTokens, value.maxOutputTokens].some(limit => limit !== undefined && (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 100_000_000))) throw invalid()
  let reasoning: ProviderModelOverrides["reasoning"]
  if (value.reasoning !== undefined) {
    try { reasoning = value.reasoning === null ? null : normalizeModelReasoning(value.reasoning) } catch { throw invalid() }
  }
  return {
    ...(value.displayName === undefined ? {} : { displayName: text(value.displayName, 256) }),
    ...(value.contextWindowTokens === undefined ? {} : { contextWindowTokens: value.contextWindowTokens as number }),
    ...(value.maxOutputTokens === undefined ? {} : { maxOutputTokens: value.maxOutputTokens as number }),
    ...(value.vision === undefined ? {} : { vision: value.vision as boolean }),
    ...(value.toolCalling === undefined ? {} : { toolCalling: value.toolCalling as boolean }),
    ...(reasoning === undefined ? {} : { reasoning })
  }
}
function text(value: unknown, max: number): string {
  if (typeof value !== "string" || value.trim().length === 0 || Buffer.byteLength(value, "utf8") > max || /[\x00-\x1f\x7f]/.test(value)) throw invalid()
  return value.trim()
}
function invalid() { return new WebHostHttpError(400, "invalid_provider_mutation", "Provider configuration request is invalid") }
