import { createHash } from "node:crypto"
import { normalizeModelReasoning, validateModelReasoningSelection, type JsonValue, type ModelDescriptor, type ModelEndpoint, type ProviderProtocolDescriptor } from "@wanex/protocol"
import { modelDescriptorToJson, normalizeModelDescriptor } from "@wanex/runtime/provider"
import type { CoreStore } from "@wanex/storage"

export const PROVIDER_MODEL_LIMIT = 512

import type { WanexAppModelOverrides, WanexAppProviderModelConfiguration } from "./types-model-endpoint.js"
export type { WanexAppModelOverrides, WanexAppProviderModelConfiguration } from "./types-model-endpoint.js"

export function providerModelsKey(connectionId: string): string {
  return `wanex-app.providerModels.${createHash("sha256").update(connectionId).digest("hex")}`
}

export function normalizeProviderModelConfigurations(models: readonly WanexAppProviderModelConfiguration[]): readonly WanexAppProviderModelConfiguration[] {
  if (!Array.isArray(models) || models.length > PROVIDER_MODEL_LIMIT) throw new Error("provider model inventory must contain at most 512 models")
  const result = models.map(normalizeConfiguration).sort((a, b) => (a.endpointId < b.endpointId ? -1 : a.endpointId > b.endpointId ? 1 : 0))
  if (new Set(result.map(model => model.endpointId)).size !== result.length ||
      new Set(result.map(model => JSON.stringify([model.protocol.id, model.protocol.version, model.catalogModel.id]))).size !== result.length) {
    throw new Error("provider model inventory identities must be unique")
  }
  return result
}

export function providerModelConfigurationsJson(models: readonly WanexAppProviderModelConfiguration[]): JsonValue {
  return { version: 1, models: normalizeProviderModelConfigurations(models).map(model => ({
    endpointId: model.endpointId, protocol: { ...model.protocol }, catalogModel: modelDescriptorToJson(model.catalogModel), enabled: model.enabled,
    ...(model.providerReasoning === undefined ? {} : { providerReasoning: model.providerReasoning === null ? null : { ...model.providerReasoning, options: model.providerReasoning.options.map(option => ({ ...option })) } }),
    ...(model.overrides === undefined ? {} : { overrides: overridesJson(model.overrides) })
  })) }
}

export function providerModelConfigurationDigest(models: readonly WanexAppProviderModelConfiguration[]): string {
  return createHash("sha256").update(JSON.stringify(providerModelConfigurationsJson(models))).digest("hex")
}

export async function readProviderModelConfigurations(storage: Pick<CoreStore, "getConfigEntry">, connectionId: string) {
  const entry = await storage.getConfigEntry(providerModelsKey(connectionId))
  if (entry === null) return { revision: null, models: null, digest: null } as const
  const value = entry.value
  if (!record(value) || value.version !== 1 || !Array.isArray(value.models)) throw new Error("provider model inventory is invalid")
  const models = normalizeProviderModelConfigurations(value.models as unknown as readonly WanexAppProviderModelConfiguration[])
  return { revision: entry.revision, models, digest: providerModelConfigurationDigest(models) }
}

export function effectiveProviderModel(configuration: WanexAppProviderModelConfiguration): ModelDescriptor {
  const model = normalizeModelDescriptor(configuration.catalogModel)
  const overrides = normalizeOverrides(configuration.overrides)
  if (!model.operations.includes("conversation") && (overrides?.toolCalling !== undefined || overrides?.reasoning !== undefined || overrides?.contextWindowTokens !== undefined)) {
    throw new Error("conversation capabilities cannot be applied to an image model")
  }
  const { reasoning: _reasoning, behavior, ...base } = model
  const reasoning = overrides?.reasoning === null ? undefined : overrides?.reasoning ?? (configuration.providerReasoning === null ? undefined : configuration.providerReasoning ?? model.reasoning)
  const features = new Set(model.features)
  if (overrides?.toolCalling === false) { features.delete("tool_calling"); features.delete("parallel_tool_calls") }
  else if (overrides?.toolCalling === true) features.add("tool_calling")
  if (overrides?.reasoning !== undefined || configuration.providerReasoning !== undefined) {
    if (reasoning === undefined || reasoning.kind === "disabled") features.delete("reasoning")
    else features.add("reasoning")
  }
  const modalities = new Set(model.inputModalities)
  if (overrides?.vision === false) modalities.delete("image")
  else if (overrides?.vision === true) modalities.add("image")
  const effective = normalizeModelDescriptor({ ...base,
    inputModalities: [...modalities], features: [...features],
    ...(reasoning === undefined ? {} : { reasoning }),
    ...(features.has("reasoning") && behavior !== undefined ? { behavior } : {}),
    ...(model.limits === undefined && overrides?.contextWindowTokens === undefined && overrides?.maxOutputTokens === undefined ? {} : {
      limits: { ...model.limits,
        ...(overrides?.contextWindowTokens === undefined ? {} : { contextWindowTokens: overrides.contextWindowTokens }),
        ...(overrides?.maxOutputTokens === undefined ? {} : { maxOutputTokens: overrides.maxOutputTokens })
      }
    })
  })
  validateModelReasoningSelection(effective, configuration.protocol.id)
  return effective
}

export function modelConfigurationFromEndpoint(endpoint: ModelEndpoint): WanexAppProviderModelConfiguration {
  return { endpointId: endpoint.id, protocol: endpoint.protocol, catalogModel: endpoint.model, enabled: true }
}

function normalizeConfiguration(input: WanexAppProviderModelConfiguration): WanexAppProviderModelConfiguration {
  if (!record(input) || Object.keys(input).some(key => !["endpointId", "protocol", "catalogModel", "enabled", "overrides", "providerReasoning"].includes(key)) ||
      typeof input.endpointId !== "string" || input.endpointId.trim().length === 0 || Buffer.byteLength(input.endpointId, "utf8") > 256 || typeof input.enabled !== "boolean" ||
      !record(input.protocol) || typeof input.protocol.id !== "string" || input.protocol.id.trim().length === 0 ||
      input.protocol.version !== undefined && (typeof input.protocol.version !== "string" || input.protocol.version.trim().length === 0)) {
    throw new Error("provider model configuration is invalid")
  }
  const overrides = normalizeOverrides(input.overrides)
  const configuration = { endpointId: input.endpointId.trim(), protocol: { id: input.protocol.id.trim(), ...(input.protocol.version === undefined ? {} : { version: input.protocol.version.trim() }) },
    catalogModel: normalizeModelDescriptor(input.catalogModel), enabled: input.enabled,
    ...(input.providerReasoning === undefined ? {} : { providerReasoning: input.providerReasoning === null ? null : normalizeModelReasoning({ ...input.providerReasoning, source: "provider" }) }),
    ...(overrides === undefined ? {} : { overrides }) }
  if (configuration.providerReasoning !== undefined && !configuration.catalogModel.operations.includes("conversation")) throw new Error("Image models cannot declare conversation reasoning")
  effectiveProviderModel(configuration)
  return configuration
}

function normalizeOverrides(value: WanexAppModelOverrides | undefined): WanexAppModelOverrides | undefined {
  if (value === undefined) return undefined
  if (!record(value) || Object.keys(value).some(key => !["displayName", "contextWindowTokens", "maxOutputTokens", "vision", "toolCalling", "reasoning"].includes(key)) ||
      value.displayName !== undefined && (typeof value.displayName !== "string" || value.displayName.trim().length === 0 || Buffer.byteLength(value.displayName, "utf8") > 256) ||
      [value.contextWindowTokens, value.maxOutputTokens].some(limit => limit !== undefined && (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 100_000_000)) ||
      [value.vision, value.toolCalling].some(flag => flag !== undefined && typeof flag !== "boolean")) {
    throw new Error("model capability overrides are invalid")
  }
  return {
    ...(value.displayName === undefined ? {} : { displayName: (value.displayName as string).trim() }),
    ...(value.contextWindowTokens === undefined ? {} : { contextWindowTokens: value.contextWindowTokens as number }),
    ...(value.maxOutputTokens === undefined ? {} : { maxOutputTokens: value.maxOutputTokens as number }),
    ...(value.vision === undefined ? {} : { vision: value.vision as boolean }),
    ...(value.toolCalling === undefined ? {} : { toolCalling: value.toolCalling as boolean }),
    ...(value.reasoning === undefined ? {} : { reasoning: value.reasoning === null ? null : normalizeModelReasoning({ ...value.reasoning as object, source: "custom" }) })
  }
}

function overridesJson(overrides: WanexAppModelOverrides): JsonValue {
  const { reasoning, ...rest } = overrides
  return { ...rest, ...(reasoning === undefined ? {} : { reasoning: reasoning === null ? null : { ...reasoning, options: reasoning.options.map(option => ({ ...option })) } }) }
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export async function prepareProviderModelsMutation(options: {
  readonly storage: Pick<CoreStore, "getConfigEntry">
  readonly connectionId: string
  readonly endpoints: readonly ModelEndpoint[]
  readonly models?: readonly WanexAppProviderModelConfiguration[]
  readonly expectedDigest?: string | null
  readonly replace: boolean
}) {
  const current = await readProviderModelConfigurations(options.storage, options.connectionId)
  if (options.expectedDigest !== undefined && options.expectedDigest !== current.digest) throw new Error("provider models changed before configuration commit")
  const models = options.models === undefined ? normalizeProviderModelConfigurations([
    ...(current.models ?? []).filter(model => !options.endpoints.some(endpoint => endpoint.id === model.endpointId)).map(model => options.replace ? { ...model, enabled: false } : model),
    ...options.endpoints.map(endpoint => {
      const previous = current.models?.find(model => model.endpointId === endpoint.id)
      return previous !== undefined && sameEffectiveModel(previous, endpoint) ? { ...previous, enabled: true } : modelConfigurationFromEndpoint(endpoint)
    })
  ]) : normalizeProviderModelConfigurations(options.models)
  if (options.replace) {
    const enabled = models.filter(model => model.enabled)
    if (enabled.length !== options.endpoints.length || enabled.some(model => !options.endpoints.some(endpoint => endpoint.id === model.endpointId && sameEffectiveModel(model, endpoint)))) {
      throw new Error("enabled model inventory must match the exact executable endpoint set")
    }
  }
  return { key: providerModelsKey(options.connectionId), revision: current.revision, models, value: providerModelConfigurationsJson(models) }
}

function sameEffectiveModel(configuration: WanexAppProviderModelConfiguration, endpoint: ModelEndpoint): boolean {
  return configuration.protocol.id === endpoint.protocol.id && configuration.protocol.version === endpoint.protocol.version &&
    JSON.stringify(modelDescriptorToJson(effectiveProviderModel(configuration))) === JSON.stringify(modelDescriptorToJson(endpoint.model))
}
