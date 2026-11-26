import type { JsonValue, ModelEndpoint } from "@wanex/protocol"
import { assertConversationModelSupported, modelEndpointConfigKey, modelEndpointFromJson, modelSupportsCapability, IMAGE_UNDERSTANDING_REQUIREMENT, createModelCapabilityRouteExecutionBinding } from "@wanex/runtime/provider"
import type { CoreStore } from "@wanex/storage"
import { APP_ACTIVE_MODEL_ENDPOINT_KEY } from "./model-endpoint.js"
import { APP_IMAGE_UNDERSTANDING_ENDPOINT_KEY } from "./image-understanding.js"
import { APP_MODEL_CAPABILITY_ROUTES_KEY, readWanexAppModelCapabilityRouteMap, wanexAppModelCapabilityRouteMapToJson } from "./model-capability-config.js"

import type { WanexAppModelPurpose, WanexAppModelPurposes } from "./types-model-endpoint.js"
export type { WanexAppModelPurpose, WanexAppModelPurposes } from "./types-model-endpoint.js"
export const APP_LIGHTWEIGHT_MODEL_ENDPOINT_KEY = "wanex-app.lightweight.endpointId"
const purposes = ["default", "vision", "image-generation", "lightweight"] as const
function configKey(purpose: WanexAppModelPurpose): string {
  return purpose === "default" ? APP_ACTIVE_MODEL_ENDPOINT_KEY : purpose === "vision" ? APP_IMAGE_UNDERSTANDING_ENDPOINT_KEY : purpose === "lightweight" ? APP_LIGHTWEIGHT_MODEL_ENDPOINT_KEY : APP_MODEL_CAPABILITY_ROUTES_KEY
}
export async function readWanexAppModelPurposes(storage: CoreStore): Promise<WanexAppModelPurposes> {
  const entries = await Promise.all(purposes.map(purpose => storage.getConfig(configKey(purpose))))
  const result: Partial<Record<WanexAppModelPurpose, string>> = {}
  for (const [index, purpose] of purposes.entries()) {
    const value = purpose === "image-generation" ? (await readWanexAppModelCapabilityRouteMap(storage))["image.generate"] : entries[index]
    if (value === null || value === undefined) continue
    if (typeof value !== "string" || value.length === 0) throw new Error("model purpose configuration is invalid")
    result[purpose] = value
  }
  return result
}

export async function setWanexAppModelPurpose(options: {
  readonly storage: CoreStore
  readonly purpose: WanexAppModelPurpose
  readonly endpointId: string | null
  readonly expectedEndpointId: string | null
  readonly isModelEndpointExecutable?: (endpoint: ModelEndpoint) => boolean
}): Promise<WanexAppModelPurposes> {
  if (!purposes.includes(options.purpose)) throw new Error("invalid model purpose")
  const key = configKey(options.purpose)
  const entry = await options.storage.getConfigEntry(key)
  const routes = options.purpose === "image-generation" ? await readWanexAppModelCapabilityRouteMap(options.storage) : undefined
  const current = routes === undefined ? entry?.value ?? null : routes["image.generate"] ?? null
  if (current !== options.expectedEndpointId) throw new Error("model purpose changed; refresh before selecting")
  const endpoint = options.endpointId === null ? null : await options.storage.getConfigEntry(modelEndpointConfigKey(options.endpointId))
  if (options.endpointId !== null) {
    if (endpoint === null) throw new Error("selected model is disabled or unavailable")
    const selected = modelEndpointFromJson(endpoint.value)
    assertPurpose(options.purpose, selected)
    if (options.purpose === "image-generation" && !options.isModelEndpointExecutable?.(selected)) throw new Error("image generation adapter is unavailable")
  }
  let value: JsonValue = options.endpointId
  if (routes !== undefined) {
    const { "image.generate": _old, ...rest } = routes
    value = wanexAppModelCapabilityRouteMapToJson({ ...rest, ...(options.endpointId === null ? {} : { "image.generate": options.endpointId }) })
  }
  const applied = await options.storage.compareAndApplyConfigMutations({
    conditions: [{ key, expectedRevision: entry?.revision ?? null }, ...(options.endpointId === null ? [] : [{ key: modelEndpointConfigKey(options.endpointId), expectedRevision: endpoint!.revision }])],
    puts: [{ key, value }], deletes: []
  })
  if (applied.kind !== "applied") throw new Error("model purpose changed during selection")
  return readWanexAppModelPurposes(options.storage)
}

export async function resolveWanexAppModelPurpose(options: { readonly storage: CoreStore; readonly purpose: WanexAppModelPurpose }) {
  const id = (await readWanexAppModelPurposes(options.storage))[options.purpose]
  if (id === undefined) return undefined
  const value = await options.storage.getConfig(modelEndpointConfigKey(id))
  if (value === null) throw new Error("selected model is disabled or unavailable")
  const endpoint = modelEndpointFromJson(value)
  assertPurpose(options.purpose, endpoint)
  return endpoint
}

export async function resolveWanexAppLightweightRoute(storage: CoreStore) {
  const endpoint = await resolveWanexAppModelPurpose({ storage, purpose: "lightweight" })
  return endpoint === undefined ? undefined : createModelCapabilityRouteExecutionBinding({ modelEndpoint: endpoint,
    requirement: { operation: "conversation", inputModalities: ["text"], outputModalities: ["text"], features: [] }, source: "configured" })
}
function assertPurpose(purpose: WanexAppModelPurpose, endpoint: ModelEndpoint): void {
  if (purpose === "image-generation") {
    if (!endpoint.model.operations.includes("image.generate")) throw new Error("model cannot generate images")
    return
  }
  assertConversationModelSupported(endpoint.protocol.id, endpoint.model)
  if (purpose === "vision" && !modelSupportsCapability(endpoint.model, IMAGE_UNDERSTANDING_REQUIREMENT)) throw new Error("model cannot read images")
}
