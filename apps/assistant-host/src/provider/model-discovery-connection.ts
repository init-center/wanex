import { normalizeProviderBaseUrl, type Shell } from "@wanex/assistant"
import type { ProviderConnection } from "@wanex/protocol"
import { modelEndpointConfigKey, modelEndpointFromJson } from "@wanex/runtime/provider"
import type { SecretResolverPort } from "@wanex/runtime/secrets"
import type { CoreStore } from "@wanex/storage"
import type { LocalProviderModelDiscoveryRequest } from "../model.js"
import { ProviderModelDiscoveryError } from "./model-discovery-input.js"

export interface ProviderModelDiscoveryIdentityOwner {
  readonly modelEndpoints: Pick<Shell["modelEndpoints"], "listModelEndpoints">
  readonly storage: Pick<CoreStore, "getConfigEntry">
  readonly secretResolver: SecretResolverPort
}

interface ConnectionSnapshot {
  readonly connection: ProviderConnection
  readonly endpoints: readonly { readonly id: string; readonly revision: number; readonly updatedAt: number }[]
}

export async function resolveModelDiscoveryIdentity(
  owner: ProviderModelDiscoveryIdentityOwner,
  request: LocalProviderModelDiscoveryRequest & { readonly baseUrl: string },
  signal: AbortSignal
): Promise<{
  readonly credential?: string
  readonly secretRef?: string
  readonly verify: () => Promise<void>
}> {
  signal.throwIfAborted()
  const snapshot = request.connectionId === undefined ? undefined
    : await readConnection(owner, request.connectionId)
  signal.throwIfAborted()
  if (snapshot !== undefined && !matchesRequest(snapshot.connection, request)) {
    throw new ProviderModelDiscoveryError("provider_model_discovery_connection_mismatch")
  }
  const verify = async () => {
    signal.throwIfAborted()
    if (snapshot === undefined) return
    const current = await readConnection(owner, snapshot.connection.id, true)
    signal.throwIfAborted()
    if (!sameSnapshot(snapshot, current)) {
      throw new ProviderModelDiscoveryError("provider_model_discovery_connection_changed")
    }
  }
  let credential = request.credential
  const secretRef = snapshot?.connection.secretRef
  if (credential === undefined && secretRef !== undefined) {
    try {
      const secret = await owner.secretResolver.resolve(secretRef, {
        ...(snapshot?.endpoints[0] === undefined ? {} : {
          modelEndpointId: snapshot.endpoints[0].id
        }),
        signal
      })
      try {
        signal.throwIfAborted()
        credential = secret.reveal()
      } finally {
        secret.dispose()
      }
    } catch {
      signal.throwIfAborted()
      throw new ProviderModelDiscoveryError("provider_model_discovery_credential_unavailable")
    }
  }
  await verify()
  if (credential === undefined && request.presetId !== "openai-compatible") {
    throw new ProviderModelDiscoveryError("provider_model_discovery_credential_required")
  }
  if (credential !== undefined && (
    credential.length === 0 || Buffer.byteLength(credential, "utf8") > 16_384 ||
    /[^\x20-\x7e]/.test(credential)
  )) throw new ProviderModelDiscoveryError("provider_model_discovery_credential_unavailable")
  return {
    ...(credential === undefined ? {} : { credential }),
    ...(secretRef === undefined ? {} : { secretRef }),
    verify
  }
}

async function readConnection(
  owner: ProviderModelDiscoveryIdentityOwner,
  connectionId: string,
  recheck = false
): Promise<ConnectionSnapshot> {
  const fail = () => new ProviderModelDiscoveryError(recheck
    ? "provider_model_discovery_connection_changed"
    : "provider_model_discovery_connection_mismatch")
  const listed = await owner.modelEndpoints.listModelEndpoints()
  const ids = listed.endpoints.filter((endpoint) =>
    endpoint.connection.id === connectionId
  ).map((endpoint) => endpoint.id).sort()
  if (ids.length === 0 || ids.length > 16) throw fail()
  const endpoints: { id: string; revision: number; updatedAt: number }[] = []
  let connection: ProviderConnection | undefined
  for (const id of ids) {
    const entry = await owner.storage.getConfigEntry(modelEndpointConfigKey(id))
    if (entry === null) throw fail()
    const endpoint = modelEndpointFromJson(entry.value)
    if (endpoint.id !== id || endpoint.connection.id !== connectionId) throw fail()
    if (connection !== undefined && !sameConnection(connection, endpoint.connection)) {
      throw fail()
    }
    connection = endpoint.connection
    endpoints.push({ id, revision: entry.revision, updatedAt: entry.updatedAt })
  }
  if (connection === undefined) throw fail()
  return { connection, endpoints }
}

function matchesRequest(
  connection: ProviderConnection,
  request: LocalProviderModelDiscoveryRequest & { readonly baseUrl: string }
): boolean {
  if (connection.providerId !== request.presetId) return false
  try {
    return normalizeProviderBaseUrl(connection.baseUrl) === request.baseUrl
  } catch {
    return false
  }
}

function sameConnection(left: ProviderConnection, right: ProviderConnection): boolean {
  return left.id === right.id && left.providerId === right.providerId &&
    left.baseUrl === right.baseUrl && left.secretRef === right.secretRef
}

function sameSnapshot(left: ConnectionSnapshot, right: ConnectionSnapshot): boolean {
  return sameConnection(left.connection, right.connection) &&
    left.endpoints.length === right.endpoints.length &&
    left.endpoints.every((endpoint, index) =>
      endpoint.id === right.endpoints[index]?.id &&
      endpoint.revision === right.endpoints[index]?.revision &&
      endpoint.updatedAt === right.endpoints[index]?.updatedAt
    )
}
