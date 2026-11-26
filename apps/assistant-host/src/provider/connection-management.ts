import { createHash } from "node:crypto"
import type { ProviderConnectionCommand, ProviderConnectionCommandResult, ProviderModelInventory } from "@wanex/assistant/provider-configuration"
import type { ConversationModelResolver, Shell } from "@wanex/assistant"
import { resolveConnectionModel } from "./connection-model.js"
import type { WanexAppProviderModelConfiguration } from "@wanex/app"
import { effectiveProviderModel, providerModelConfigurationDigest, normalizeProviderModelConfigurations, readProviderConnectionSnapshot, readProviderModelConfigurations, type WanexAppProviderMutationCoordinator } from "@wanex/app/provider-mutation"
import type { ModelEndpoint, ProviderConnection } from "@wanex/protocol"
import { assertConversationModelSupported, providerConnectionDigest } from "@wanex/runtime/provider"
import type { CoreStore } from "@wanex/storage"
import type { LocalProviderModelDiscoveryRequest, LocalProviderModelList } from "../model.js"
import { parseProviderModelDiscoveryRequest, ProviderModelDiscoveryError } from "./model-discovery-input.js"

type ModelConfiguration = WanexAppProviderModelConfiguration
export function createProviderConnectionManagement(options: {
  readonly shell: Shell
  readonly storage: Pick<CoreStore, "getConfigEntry">
  readonly mutationCoordinator: WanexAppProviderMutationCoordinator
  readonly modelResolver: ConversationModelResolver
  readonly discoverModels: (request: LocalProviderModelDiscoveryRequest) => Promise<LocalProviderModelList>
}) {
  const read = async (connectionId: string): Promise<ProviderModelInventory> => {
    const snapshot = await readProviderConnectionSnapshot(options.storage, connectionId)
    if (snapshot === null) throw new Error("provider connection is not configured")
    const inventory = await readProviderModelConfigurations(options.storage, connectionId)
    return { connectionId, connectionRevision: snapshot.revision, modelsDigest: inventory.digest, models: inventory.models ?? [] }
  }
  async function commit(connection: ProviderConnection, models: readonly ModelConfiguration[], modelsDigest: string | null, previousDigest: string | null, credential?: string) {
    models = normalizeProviderModelConfigurations(models)
    const currentEndpoints = (await options.shell.modelEndpoints.listModelEndpoints()).endpoints
    const endpoints: ModelEndpoint[] = models.filter(model => model.enabled).map(model => {
        const effective = effectiveProviderModel(model)
        if (effective.operations.includes("conversation")) assertConversationModelSupported(model.protocol.id, effective)
        const selected = currentEndpoints.find(endpoint => endpoint.id === model.endpointId)?.reasoningOptionId
        return { id: model.endpointId, connection, protocol: model.protocol, model: effective,
          ...(selected === undefined || !effective.reasoning?.options.some(option => option.id === selected) ? {} : { reasoningOptionId: selected }) }
      })
    return await options.mutationCoordinator.replace({ connectionId: connection.id, connection, modelEndpoints: endpoints,
        modelConfigurations: models, expectedModelConfigurationDigest: modelsDigest,
        expectedConnectionDigest: previousDigest,
        ...(credential === undefined ? {} : { credential }) })
  }
  return {
    readModelInventory: read,
    async refreshCatalog() {
      for (const connection of await options.shell.modelEndpoints.listProviderConnections()) {
        const previous = await readProviderConnectionSnapshot(options.storage, connection.id)
        if (previous === null) throw new Error("Provider connection changed during catalog refresh")
        const inventory = await readProviderModelConfigurations(options.storage, connection.id)
        if (inventory.models === null) continue
        const models = inventory.models.map(current => {
          const next = resolveConnectionModel(connection.providerId, current.catalogModel.id, options.modelResolver,
            current.catalogModel.operations.includes("image.generate") ? "image.generate" : "conversation",
            current.protocol.id === "openai-responses-image" ? "openai-responses-image" : undefined)
          if (next.protocol.id !== current.protocol.id || next.model.catalog.source === "custom") return current
          return { ...current, catalogModel: next.model }
        })
        if (providerModelConfigurationDigest(models) === inventory.digest) continue
        await commit(previous.connection, models, inventory.digest, providerConnectionDigest(previous.connection))
      }
    },
    async configureConnection(command: ProviderConnectionCommand): Promise<ProviderConnectionCommandResult> {
      if (command.action === "select-purpose") {
        await options.shell.modelEndpoints.setModelPurpose(command)
        return { kind: "assistant-host.provider-connection-updated", connectionId: "", credentialCleanupPending: false }
      }
      const previous = await readProviderConnectionSnapshot(options.storage, command.connectionId)
      const inventory = await readProviderModelConfigurations(options.storage, command.connectionId)
      let connection: ProviderConnection
      let models: readonly ModelConfiguration[] = inventory.models ?? []
      let credential: string | undefined
      let discoveryFailure: string | undefined
      if (command.action === "connect") {
        if (previous !== null) throw new Error("provider connection is already configured")
        const input = parseProviderModelDiscoveryRequest({ presetId: command.presetId, credential: command.credential, ...(command.baseUrl === undefined ? {} : { baseUrl: command.baseUrl }) })
        if (input.credential === undefined) throw new Error("new provider connection requires a credential")
        connection = { id: command.connectionId, providerId: input.presetId, baseUrl: input.baseUrl }
        credential = input.credential
        try {
          const discovered = await options.discoverModels({ presetId: input.presetId, credential, ...(input.presetId === "openai-compatible" ? { baseUrl: input.baseUrl } : {}) })
          models = mergeDiscovered(connection, [], discovered.models, options.modelResolver)
        } catch (error) {
          if (!(error instanceof ProviderModelDiscoveryError) || error.code === "provider_model_discovery_authentication_failed" || error.code === "invalid_provider_model_discovery") throw error
          // Preserve a usable manual-add path, while reporting that validation
          // did not succeed. Never display a failed discovery as verified.
          discoveryFailure = error.code
        }
      } else {
        if (previous === null) throw new Error("provider connection is not configured")
        if (inventory.digest !== command.expectedModelsDigest) throw new Error("provider models changed; refresh before editing")
        connection = previous.connection
        switch (command.action) {
          case "refresh-models": {
            const input = parseProviderModelDiscoveryRequest({ presetId: connection.providerId, connectionId: connection.id, ...(connection.providerId === "openai-compatible" ? { baseUrl: connection.baseUrl } : {}) })
            const discovered = await options.discoverModels({ presetId: input.presetId, connectionId: input.connectionId!, ...(input.presetId === "openai-compatible" ? { baseUrl: input.baseUrl } : {}) })
            models = mergeDiscovered(connection, models, discovered.models, options.modelResolver)
            break
          }
          case "add-model": {
            const modelId = normalizeModelId(command.modelId)
            const next = configuration(connection, modelId, options.modelResolver, true, command.operation, command.imageProtocol)
            if (models.some(model => model.catalogModel.id === modelId && model.protocol.id === next.protocol.id)) throw new Error("model is already configured")
            models = [...models, next]
            break
          }
          case "configure-model": {
            const current = models.find(model => model.endpointId === command.endpointId)
            if (current === undefined) throw new Error("provider model is not configured")
            const { overrides: _old, ...base } = current
            const nextOverrides = command.overrides === undefined ? current.overrides : command.overrides === null ? undefined : command.overrides
            const next = { ...base, enabled: command.enabled ?? current.enabled, ...(nextOverrides === undefined ? {} : { overrides: nextOverrides }) }
            models = models.map(model => model.endpointId === command.endpointId ? next : model)
            break
          }
          case "change-credential":
            if (command.expectedConnectionRevision !== previous.revision) throw new Error("provider connection changed; refresh before editing")
            credential = command.credential
            break
        }
      }
      const result = await commit(connection, models, inventory.digest, previous === null ? null : providerConnectionDigest(previous.connection), credential)
      return { kind: "assistant-host.provider-connection-updated", connectionId: connection.id, credentialCleanupPending: result.credentialCleanupPending,
        ...(discoveryFailure === undefined ? {} : { discoveryFailure }) }
    }
  }
}

function mergeDiscovered(connection: ProviderConnection, previous: readonly ModelConfiguration[], discovered: readonly { readonly id: string; readonly reasoning?: import("@wanex/protocol").ModelReasoning | null }[], resolver: ConversationModelResolver): readonly ModelConfiguration[] {
  const byModel = new Map(previous.map(model => [model.endpointId, model]))
  let recommended = previous.some(model => model.enabled)
  for (const candidate of discovered) {
    const prior = previous.find(model => model.catalogModel.id === candidate.id && model.protocol.id !== "openai-responses-image")
    let next = configuration(connection, candidate.id, resolver, prior?.enabled ?? false, prior?.catalogModel.operations.includes("image.generate") ? "image.generate" : undefined)
    if (prior !== undefined && next.protocol.id !== prior.protocol.id) next = { ...next, protocol: prior.protocol, catalogModel: prior.catalogModel }
    if (next.catalogModel.operations.includes("conversation")) {
      const declared = candidate.reasoning === undefined ? prior?.providerReasoning : candidate.reasoning
      if (declared !== undefined) next = { ...next, providerReasoning: declared }
    }
    const enable = prior?.enabled ?? (!recommended && next.catalogModel.catalog.source !== "custom")
    if (enable) recommended = true
    byModel.set(prior?.endpointId ?? next.endpointId, { ...next, ...(prior === undefined ? {} : { endpointId: prior.endpointId, protocol: prior.protocol }), enabled: enable,
      ...(prior?.overrides === undefined ? {} : { overrides: prior.overrides }) })
  }
  // Absence from /models is not proof of deletion: retain configured/manual
  // models and deliberate enablement rather than silently breaking assistants.
  return [...byModel.values()]
}

function configuration(connection: ProviderConnection, id: string, resolver: ConversationModelResolver, enabled: boolean, operation?: "conversation" | "image.generate", imageProtocol?: "openai-images" | "openai-responses-image"): ModelConfiguration {
  const modelId = normalizeModelId(id)
  const { protocol, model } = resolveConnectionModel(connection.providerId, modelId, resolver, operation, imageProtocol)
  return { endpointId: `model_${createHash("sha256").update(JSON.stringify([connection.id, protocol.id, modelId])).digest("hex")}`, protocol, catalogModel: model, enabled }
}
function normalizeModelId(value: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || Buffer.byteLength(value, "utf8") > 256 || /[\x00-\x1f\x7f]/.test(value)) throw new Error("invalid model ID")
  return value.trim()
}
