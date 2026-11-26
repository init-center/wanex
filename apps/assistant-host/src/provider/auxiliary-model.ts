import { APP_LIGHTWEIGHT_MODEL_ENDPOINT_KEY } from "@wanex/app/provider-mutation"
import type { ModelEndpoint } from "@wanex/protocol"
import type { CoreStore } from "@wanex/storage"
import { assertConversationModelSupported, modelEndpointConfigKey, modelEndpointFromJson } from "@wanex/runtime/provider"

/** Capture the explicit lightweight route, otherwise the conversation's own route. No failover. */
export async function resolveAuxiliaryModel(storage: CoreStore, conversationEndpointId: string, frozenConversationEndpoint?: ModelEndpoint) {
  const selection = await storage.getConfigEntry(APP_LIGHTWEIGHT_MODEL_ENDPOINT_KEY)
  if (selection !== null && selection.value !== null && (typeof selection.value !== "string" || !selection.value)) throw new Error("Auxiliary model selection is invalid")
  if (typeof selection?.value !== "string" && frozenConversationEndpoint !== undefined) {
    return { endpoint: frozenConversationEndpoint, revision: null, selectionRevision: selection?.revision ?? null }
  }
  const endpointId = typeof selection?.value === "string" ? selection.value : conversationEndpointId
  const entry = await storage.getConfigEntry(modelEndpointConfigKey(endpointId))
  if (entry === null) {
    if (typeof selection?.value === "string") throw new Error("Selected auxiliary model is unavailable")
    return undefined
  }
  const endpoint = modelEndpointFromJson(entry.value)
  if (endpoint.id !== endpointId) throw new Error("Auxiliary model identity changed")
  assertConversationModelSupported(endpoint.protocol.id, endpoint.model)
  return { endpoint, revision: entry.revision, selectionRevision: selection?.revision ?? null }
}
