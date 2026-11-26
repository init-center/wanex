import { isProviderConnectionPresetId, PROVIDER_CONNECTION_PRESETS } from "@wanex/assistant/provider-configuration"
import { normalizeProviderBaseUrl } from "@wanex/assistant"
import type {
  LocalProviderModelDiscoveryErrorCode,
  LocalProviderModelDiscoveryRequest
} from "../model.js"

export const PROVIDER_MODEL_BASE_URLS = Object.fromEntries(Object.entries(PROVIDER_CONNECTION_PRESETS).map(([id, preset]) => [id, preset.baseUrl])) as { readonly [K in keyof typeof PROVIDER_CONNECTION_PRESETS]: typeof PROVIDER_CONNECTION_PRESETS[K]["baseUrl"] }

const FAILURE_MESSAGES = {
  invalid_provider_model_discovery: "Provider model discovery request is invalid",
  provider_model_discovery_unavailable: "Provider model discovery is not available",
  provider_model_discovery_credential_required: "Provider model discovery requires a credential",
  provider_model_discovery_credential_unavailable: "Provider credential could not be resolved",
  provider_model_discovery_connection_mismatch: "Provider connection does not match the discovery request",
  provider_model_discovery_connection_changed: "Provider connection changed during model discovery",
  provider_model_discovery_timeout: "Provider model discovery timed out",
  provider_model_discovery_transport_failed: "Provider models could not be reached",
  provider_model_discovery_authentication_failed: "Provider rejected model discovery authentication",
  provider_model_discovery_unsupported: "Provider does not support model discovery",
  provider_model_discovery_unexpected_status: "Provider model discovery returned an unexpected status",
  provider_model_discovery_response_too_large: "Provider model response is too large",
  provider_model_discovery_malformed_response: "Provider model response is invalid",
  provider_model_discovery_model_limit_exceeded: "Provider model response contains too many models",
  provider_model_discovery_page_limit_exceeded: "Provider model response contains too many pages",
  provider_model_discovery_failed: "Provider model discovery failed"
} satisfies Record<LocalProviderModelDiscoveryErrorCode, string>

export class ProviderModelDiscoveryError extends Error {
  readonly statusCode: number
  constructor(readonly code: LocalProviderModelDiscoveryErrorCode) {
    super(FAILURE_MESSAGES[code])
    this.name = "ProviderModelDiscoveryError"
    this.statusCode = code === "invalid_provider_model_discovery" ? 400
      : code === "provider_model_discovery_unavailable" ? 404
      : code === "provider_model_discovery_connection_mismatch" ||
        code === "provider_model_discovery_connection_changed" ? 409
      : code === "provider_model_discovery_credential_required" ? 400
      : code === "provider_model_discovery_timeout" ? 504
      : 502
  }
}

export function parseProviderModelDiscoveryRequest(
  input: unknown
): LocalProviderModelDiscoveryRequest & { readonly baseUrl: string } {
  if (!isRecord(input) || Object.keys(input).some((key) =>
    !["presetId", "connectionId", "baseUrl", "credential"].includes(key)
  )) throw invalid()
  const presetId = optionalString(input.presetId, 64)
  if (presetId === undefined || !isProviderConnectionPresetId(presetId)) throw invalid()
  const connectionId = optionalString(input.connectionId, 256)
  const credential = optionalString(input.credential, 16_384)
  if (credential !== undefined && /[^\x20-\x7e]/.test(credential)) throw invalid()
  const suppliedUrl = optionalString(input.baseUrl, 2_048)
  let baseUrl: string
  if (presetId === "openai-compatible") {
    try {
      baseUrl = normalizeProviderBaseUrl(suppliedUrl)
    } catch {
      throw invalid()
    }
  } else {
    if (suppliedUrl !== undefined) throw invalid()
    baseUrl = PROVIDER_MODEL_BASE_URLS[presetId]
  }
  return {
    presetId, baseUrl,
    ...(connectionId === undefined ? {} : { connectionId }),
    ...(credential === undefined ? {} : { credential })
  }
}

function optionalString(value: unknown, maxBytes: number): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > maxBytes) {
    throw invalid()
  }
  const normalized = value.trim()
  return normalized.length === 0 ? undefined : normalized
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function invalid(): ProviderModelDiscoveryError {
  return new ProviderModelDiscoveryError("invalid_provider_model_discovery")
}
