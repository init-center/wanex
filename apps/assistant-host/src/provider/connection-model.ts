import { unresolvedConversationModel, resolveMediaProviderEndpoint, type ConversationModelResolver, type MediaProviderPresetId } from "@wanex/assistant"
import { PROVIDER_CONNECTION_PRESETS } from "@wanex/assistant/provider-configuration"
import type { ModelDescriptor, ProviderProtocolDescriptor } from "@wanex/protocol"
import { imageGenerationOptionCatalog, imageGenerationOptionModelIds } from "@wanex/runtime/media-generation"

const mediaPresets = { openai: ["openai-images", "openai-images"], google: ["gemini-image", "gemini-image"], volcengine: ["volcengine-seedream", "volcengine-seedream"] } as const

/** Exact bundled model evidence, independent of credential/account availability.
 * Unknown services never inherit official capabilities from a familiar ID. */
export function knownImageModel(providerId: string, modelId: string): { readonly protocol: ProviderProtocolDescriptor; readonly model: ModelDescriptor } | undefined {
  const preset = mediaPresets[providerId as keyof typeof mediaPresets]
  if (!preset || !imageGenerationOptionModelIds(preset[1]).includes(modelId)) return undefined
  const { endpoint } = resolveMediaProviderEndpoint({ presetId: preset[0] as MediaProviderPresetId, modelId })
  return { protocol: endpoint.protocol, model: endpoint.model }
}

export function resolveConnectionModel(providerId: string, modelId: string, resolver: ConversationModelResolver, operation?: "conversation" | "image.generate", imageProtocol?: "openai-images" | "openai-responses-image") {
  if (imageProtocol !== undefined && (operation !== "image.generate" || !["openai", "openai-compatible"].includes(providerId))) throw new Error("image protocol is not supported by this provider")
  if (imageProtocol === "openai-responses-image") return { protocol: { id: imageProtocol }, model: {
    id: modelId, operations: ["image.generate"] as const, inputModalities: ["text", "image"] as const, outputModalities: ["image"] as const, features: [],
    generationOptions: imageGenerationOptionCatalog(imageProtocol, modelId), catalog: { source: "custom" as const, catalogId: "openai.responses.image-tool", revision: "1" }
  } }
  const image = knownImageModel(providerId, modelId)
  if (image) {
    if (operation === "conversation") throw new Error("image model cannot be configured as a conversation model")
    return image
  }
  if (operation === "image.generate") {
    const presetId = providerId === "google" ? "gemini-image" : providerId === "volcengine" ? "volcengine-seedream" : providerId === "openrouter" ? "openrouter-images" : providerId === "openai" || providerId === "openai-compatible" ? "openai-images" : undefined
    if (!presetId) throw new Error("provider has no supported image generation protocol")
    const { endpoint } = resolveMediaProviderEndpoint({ presetId, connectionId: "manual", modelId, acceptsReferenceImages: false })
    return { protocol: endpoint.protocol, model: endpoint.model }
  }
  const preset = PROVIDER_CONNECTION_PRESETS[providerId as keyof typeof PROVIDER_CONNECTION_PRESETS]
  const protocol: ProviderProtocolDescriptor = providerId === "anthropic" ? { id: "anthropic-messages", version: "2023-06-01" } : { id: preset?.protocol ?? "openai-chat-completions" }
  const model = preset !== undefined
    ? resolver.resolveConversationModel(providerId as keyof typeof PROVIDER_CONNECTION_PRESETS, modelId) : unresolvedConversationModel(providerId, modelId)
  return { protocol, model }
}
