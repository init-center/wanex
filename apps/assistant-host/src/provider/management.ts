import { createProviderConnectionManagement } from "./connection-management.js"
import { isProviderConnectionPresetId } from "@wanex/assistant/provider-configuration"
import { readProviderConnectionSnapshot, type WanexAppProviderMutationCoordinator } from "@wanex/app/provider-mutation"
import type { ProviderModelInventory } from "@wanex/assistant/provider-configuration"
import type { WanexAppProviderConnectionReadModel } from "@wanex/app"
import type { ConversationModelResolver, ModelEndpointReadModel, Shell } from "@wanex/assistant"
import { inferProviderPresetId } from "@wanex/assistant"
import type { LocalConfiguredProviderListReadModel, LocalConfiguredProviderReadModel, LocalProviderCommands } from "../model.js"
import { createProviderModelDiscovery } from "./model-discovery.js"
import { discoverLocalModelServers } from "./local-discovery.js"
import type { ProviderModelDiscoveryIdentityOwner } from "./model-discovery-connection.js"
import type { LocalModelCatalogResolver } from "./catalog/resolver.js"

export function createLocalProviderCommands(options: {
  readonly shell: Shell
  readonly modelResolver: ConversationModelResolver & Partial<Pick<LocalModelCatalogResolver, "isConversationModelCandidate">>
  readonly mutationCoordinator: WanexAppProviderMutationCoordinator
  readonly discovery?: Pick<ProviderModelDiscoveryIdentityOwner, "storage" | "secretResolver">
}): LocalProviderCommands {
  const listProviders = () => readConfiguredProviders(options.shell, options.discovery?.storage)
  return {
    ...(options.discovery === undefined ? {} : {
      ...createProviderConnectionManagement({ ...options, storage: options.discovery.storage,
        discoverModels: createProviderModelDiscovery({ ...options.discovery, includeMedia: true }) }),
      discoverModels: createProviderModelDiscovery({ ...options.discovery,
        ...(options.modelResolver.isConversationModelCandidate === undefined ? {} : { candidateCatalog: {
          isConversationModelCandidate: options.modelResolver.isConversationModelCandidate.bind(options.modelResolver)
        } }) }),
      discoverLocalServers: (discoverOptions) => discoverLocalModelServers(discoverOptions),
    }),
    listProviders,
    async removeProvider(request) {
      const connectionId = normalizeConnectionId(request.connectionId)
      const removed = await options.mutationCoordinator.remove({ connectionId })
      return {
        kind: "assistant-host.provider.removed", connectionId,
        removedEndpointIds: removed.removedEndpointIds,
        readiness: (await options.shell.readHome()).providerReadiness,
        credentialCleanupPending: removed.credentialCleanupPending
      }
    }
  }
}

export async function readConfiguredProviders(
  shell: Shell,
  storage?: Pick<import("@wanex/storage").CoreStore, "getConfigEntry">
): Promise<LocalConfiguredProviderListReadModel> {
  const [listed, connections] = await Promise.all([
    shell.modelEndpoints.listModelEndpoints(), shell.modelEndpoints.listProviderConnections()
  ])
  if (listed.endpoints.some(endpoint => !connections.some(connection => connection.id === endpoint.connection.id))) {
    throw new Error("provider configuration changed while reading connections")
  }
  const providers = await Promise.all(connections.map(async connection => {
    const inventory = storage === undefined ? undefined : await shell.modelEndpoints.readProviderModels({ connectionId: connection.id });
    const snapshot = storage === undefined ? null : await readProviderConnectionSnapshot(storage, connection.id);
    if (storage !== undefined && snapshot === null) throw new Error("provider configuration changed while reading connections");
    return projectConfiguredProvider(connection, listed.endpoints.filter(endpoint => endpoint.connection.id === connection.id),
      inventory === undefined || snapshot === null ? undefined : { connectionId: connection.id, connectionRevision: snapshot.revision, modelsDigest: inventory.digest, models: inventory.models });
  }));
  return { kind: "assistant-host.configured-provider-list", purposes: await shell.modelEndpoints.readModelPurposes(), providers: providers.sort((left, right) => left.connectionId.localeCompare(right.connectionId)) }

}

function projectConfiguredProvider(
  connection: WanexAppProviderConnectionReadModel,
  endpoints: readonly ModelEndpointReadModel[],
  inventory?: ProviderModelInventory
): LocalConfiguredProviderReadModel {
  if (endpoints.some(
    (endpoint) =>
      endpoint.connection.id !== connection.id ||
      endpoint.connection.providerId !== connection.providerId ||
      endpoint.connection.baseUrl !== connection.baseUrl
  )) {
    throw new Error("configured provider connection metadata is inconsistent")
  }
  const presetId = isProviderConnectionPresetId(connection.providerId) ? connection.providerId : inferProviderPresetId(connection)
  return {
    connectionId: connection.id,
    ...(inventory === undefined ? {} : { inventory }),
    providerId: connection.providerId,
    ...(presetId === undefined ? {} : { presetId }),
    ...(connection.baseUrl === undefined
      ? {}
      : { baseUrl: connection.baseUrl }),
    credentialConfigured: connection.credentialConfigured,
    active: endpoints.some((endpoint) => endpoint.active),
    endpoints: endpoints
      .map((endpoint) => ({
        id: endpoint.id,
        ...(endpoint.reasoningTemplate === undefined ? {} : { reasoningTemplate: endpoint.reasoningTemplate }),
        protocol: endpoint.protocol,
        model: endpoint.model,
        active: endpoint.active
      }))
      .sort((left, right) => left.id.localeCompare(right.id))
  }
}

function normalizeConnectionId(value: string): string {
  const normalized = value.trim()
  if (normalized.length === 0 || Buffer.byteLength(normalized, "utf8") > 256) {
    throw new Error("provider connection ID must contain 1 to 256 bytes")
  }
  return normalized
}
