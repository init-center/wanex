import type { WanexAppModelOverrides, WanexAppProviderModelConfiguration } from "@wanex/app"
import type { ProviderPresetId } from "./setup.js"

/** Connection setup is independent of the operations exposed by its models. */
export type ProviderConnectionPresetId = ProviderPresetId | "google" | "volcengine" | "openrouter"
export const PROVIDER_CONNECTION_PRESETS = {
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", protocol: "openai-chat-completions" },
  anthropic: { label: "Anthropic", baseUrl: "https://api.anthropic.com/v1", protocol: "anthropic-messages" },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", protocol: "openai-chat-completions" },
  google: { label: "Google", baseUrl: "https://generativelanguage.googleapis.com/v1beta", protocol: "gemini-generate-content" },
  volcengine: { label: "Volcengine", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", protocol: "openai-chat-completions" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", protocol: "openai-chat-completions" },
} as const
export function isProviderConnectionPresetId(value: string): value is ProviderConnectionPresetId {
  return value === "openai-compatible" || Object.hasOwn(PROVIDER_CONNECTION_PRESETS, value)
}

export type { WanexAppModelPurpose as ModelPurpose, WanexAppModelPurposes as ModelPurposes } from "@wanex/app"

export type { WanexAppModelOverrides as ProviderModelOverrides, WanexAppProviderModelConfiguration as ProviderModelConfiguration } from "@wanex/app"

export type ProviderConnectionCommand = {
  readonly action: "select-purpose"
  readonly purpose: "default" | "vision" | "image-generation" | "lightweight"
  readonly endpointId: string | null
  readonly expectedEndpointId: string | null
} | {
  readonly action: "connect"
  readonly connectionId: string
  readonly presetId: ProviderConnectionPresetId
  readonly credential: string
  readonly baseUrl?: string
} | {
  readonly action: "refresh-models"
  readonly connectionId: string
  readonly expectedModelsDigest: string | null
} | {
  readonly action: "add-model"
  readonly connectionId: string
  readonly expectedModelsDigest: string | null
  readonly modelId: string
  readonly operation?: "conversation" | "image.generate"
  readonly imageProtocol?: "openai-images" | "openai-responses-image"
} | {
  readonly action: "configure-model"
  readonly connectionId: string
  readonly expectedModelsDigest: string | null
  readonly endpointId: string
  readonly enabled?: boolean
  readonly overrides?: WanexAppModelOverrides | null
} | {
  readonly action: "change-credential"
  readonly connectionId: string
  readonly expectedModelsDigest: string | null
  readonly expectedConnectionRevision: number
  readonly credential: string
}

export interface ProviderConnectionCommandResult {
  readonly kind: "assistant-host.provider-connection-updated"
  readonly connectionId: string
  readonly credentialCleanupPending: boolean
  readonly discoveryFailure?: string
}

export interface ProviderModelInventory {
  readonly connectionId: string
  readonly connectionRevision: number
  readonly modelsDigest: string | null
  readonly models: readonly WanexAppProviderModelConfiguration[]
}
