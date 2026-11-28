import type { JsonValue, ProviderConnection } from "@wanex/protocol"
import {
  modelEndpointConfigKey, modelEndpointFromJson, providerConnectionDigest,
  providerConnectionFromJson, providerConnectionToJson
} from "@wanex/runtime/provider"
import type { CoreStore } from "@wanex/storage"
import { prepareProviderModelsMutation, readProviderModelConfigurations } from "./provider-models.js"

export const APP_PROVIDER_CONNECTIONS_KEY = "wanex-app.providerConnections"
const ENDPOINT_INDEX_KEY = "wanex-app.modelEndpoint.endpointIndex"
const CONNECTION_LIMIT = 256

/** One atomically revisioned connection catalog, independent of model inventory. */
export async function readProviderConnectionCatalog(storage: Pick<CoreStore, "getConfigEntry">): Promise<{
  readonly revision: number | null
  readonly updatedAt: number | null
  readonly connections: readonly ProviderConnection[]
}> {
  const entry = await storage.getConfigEntry(APP_PROVIDER_CONNECTIONS_KEY)
  if (entry === null) return { revision: null, updatedAt: null, connections: [] }
  const value = entry.value
  if (!isRecord(value) ||
      value.version !== 1 || !Array.isArray(value.connections) ||
      value.connections.length > CONNECTION_LIMIT) throw new Error("provider connection catalog is invalid")
  const connections = value.connections.map(providerConnectionFromJson)
  if (new Set(connections.map(connection => connection.id)).size !== connections.length) {
    throw new Error("provider connection catalog IDs must be unique")
  }
  return { revision: entry.revision, updatedAt: entry.updatedAt, connections }
}

function isRecord(value: JsonValue): value is { readonly [key: string]: JsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function providerConnectionCatalogJson(connections: readonly ProviderConnection[]): JsonValue {
  if (connections.length > CONNECTION_LIMIT ||
      new Set(connections.map(connection => connection.id)).size !== connections.length) {
    throw new Error("provider connection catalog is full or has duplicate IDs")
  }
  return { version: 1, connections: [...connections].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(providerConnectionToJson) }
}

export async function readProviderConnection(storage: CoreStore, connectionId: string): Promise<ProviderConnection | null> {
  return (await readProviderConnectionCatalog(storage)).connections.find(connection => connection.id === connectionId) ?? null
}

export async function readProviderConnectionSnapshot(storage: Pick<CoreStore, "getConfigEntry">, connectionId: string) {
  const catalog = await readProviderConnectionCatalog(storage)
  const connection = catalog.connections.find(candidate => candidate.id === connectionId)
  return connection === undefined ? null : { connection, revision: catalog.revision!, updatedAt: catalog.updatedAt! }
}

/** Upgrade only current configuration. Frozen execution bindings keep their bytes. */
export async function initializeProviderConnectionCatalog(storage: CoreStore): Promise<void> {
  if ((await readProviderConnectionCatalog(storage)).revision !== null) return
  const index = await storage.getConfigEntry(ENDPOINT_INDEX_KEY)
  const ids = index?.value ?? []
  if (!Array.isArray(ids) || !ids.every(id => typeof id === "string" && id.length > 0)) {
    throw new Error("app model endpoint index must be a string array")
  }
  if (ids.length === 0) return
  const connections = new Map<string, ProviderConnection>()
  for (const id of ids) {
    const entry = await storage.getConfigEntry(modelEndpointConfigKey(id as string))
    if (entry === null) continue
    const { connection } = modelEndpointFromJson(entry.value)
    const previous = connections.get(connection.id)
    if (previous !== undefined && providerConnectionDigest(previous) !== providerConnectionDigest(connection)) {
      throw new Error("existing provider connection is ambiguous; no configuration was migrated")
    }
    connections.set(connection.id, connection)
  }
  // All App graph writes advance the endpoint-index revision. It fences the
  // complete snapshot without an unbounded native transaction condition list.
  const applied = await storage.compareAndApplyConfigMutations({
    conditions: [
      { key: APP_PROVIDER_CONNECTIONS_KEY, expectedRevision: null },
      { key: ENDPOINT_INDEX_KEY, expectedRevision: index?.revision ?? null }
    ],
    puts: [{ key: APP_PROVIDER_CONNECTIONS_KEY, value: providerConnectionCatalogJson([...connections.values()]) }],
    deletes: []
  })
  if (applied.kind !== "applied" && (await readProviderConnectionCatalog(storage)).revision === null) {
    throw new Error("provider configuration changed during connection upgrade; retry opening")
  }
}

export async function initializeProviderModelConfigurations(storage: CoreStore): Promise<void> {
  const catalog = await readProviderConnectionCatalog(storage)
  const index = await storage.getConfigEntry(ENDPOINT_INDEX_KEY)
  const ids = index?.value ?? []
  if (!Array.isArray(ids) || !ids.every(id => typeof id === "string" && id.length > 0)) throw new Error("app model endpoint index must be a string array")
  const endpoints = (await Promise.all(ids.map(id => storage.getConfigEntry(modelEndpointConfigKey(id as string))))).flatMap(entry => entry === null ? [] : [modelEndpointFromJson(entry.value)])
  for (const connection of catalog.connections) {
    if ((await readProviderModelConfigurations(storage, connection.id)).revision !== null) continue
    const inventory = await prepareProviderModelsMutation({ storage, connectionId: connection.id,
      endpoints: endpoints.filter(endpoint => endpoint.connection.id === connection.id), replace: true })
    const result = await storage.compareAndApplyConfigMutations({
      conditions: [
        { key: APP_PROVIDER_CONNECTIONS_KEY, expectedRevision: catalog.revision },
        { key: ENDPOINT_INDEX_KEY, expectedRevision: index?.revision ?? null },
        { key: inventory.key, expectedRevision: null }
      ],
      puts: [{ key: inventory.key, value: inventory.value }], deletes: []
    })
    if (result.kind !== "applied" && (await readProviderModelConfigurations(storage, connection.id)).revision === null) {
      throw new Error("provider models changed during configuration upgrade; retry opening")
    }
  }
}
