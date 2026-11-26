import { describe, expect, it } from "vite-plus/test"
import type { ProviderConnection } from "@wanex/protocol"
import { modelEndpointDigest, modelEndpointToJson, providerConnectionDigest } from "@wanex/runtime/provider"
import { InMemoryResolvedSecret, type SecretStorePort } from "@wanex/runtime/secrets"
import { createStorageTestStore } from "@wanex/storage/testing"
import { createWanexApp } from "../src/internal-index.js"
import { createWanexAppProviderMutationCoordinator, WANEX_APP_PROVIDER_MUTATION_INTENT_KEY, WANEX_APP_CREDENTIAL_RETIREMENT_KEY } from "../src/provider-mutation.js"
import { APP_PROVIDER_CONNECTIONS_KEY, readProviderConnection } from "../src/provider-connections.js"
import type { WanexAppModelEndpointCommands } from "../src/types-model-endpoint.js"
import { createStoreDir, serviceBin } from "./helpers.js"
import { appTestModelEndpoint } from "./model-endpoint-fixture.js"

const connection: ProviderConnection = { id: "custom", providerId: "openai-compatible", baseUrl: "https://provider.invalid/v1" }
class Secrets implements SecretStorePort {
  readonly scheme = "test-secret"
  readonly values = new Map<string, string>()
  async put(input: { readonly ref: string; readonly value: string }) { this.values.set(input.ref, input.value) }
  async delete(ref: string) { this.values.delete(ref) }
  async resolve(ref: string) {
    const value = this.values.get(ref)
    if (value === undefined) throw new Error("missing test credential")
    return new InMemoryResolvedSecret({ ref, provider: "test", value })
  }
}
async function fixture() {
  const storeDir = await createStoreDir()
  const app = await createWanexApp({ storage: { kind: "local-system-service", storeDir }, artifacts: { explicitPath: serviceBin } })
  const storage = createStorageTestStore({ kind: "local-system-service", storeDir, mode: "oneshot", serviceBin })
  const secrets = new Secrets()
  let revision = 0
  const coordinator = (commands: WanexAppModelEndpointCommands = app.commands) => createWanexAppProviderMutationCoordinator({
    storage, modelEndpoints: commands, credentialStore: secrets,
    credentialPolicy: { scheme: secrets.scheme, createRef: ({ connectionId, revisionId }) => `test-secret://host/${connectionId}/${revisionId}`, ownsRef: ref => ref.startsWith("test-secret://host/") },
    createRevisionId: () => `r${++revision}`
  })
  return { app, storage, secrets, coordinator, storeDir, async dispose() { await storage.dispose(); await app.dispose() } }
}

describe("independent provider connections", () => {
  it("retains zero-model credentials across restart, model changes, replacement and disconnect", async () => {
    const f = await fixture()
    try {
      const mutate = f.coordinator()
      await expect(mutate.replace({ connection, connectionId: connection.id, modelEndpoints: [], credential: "first" })).resolves.toEqual({ endpoints: [], credentialCleanupPending: false })
      await expect(f.app.commands.listProviderConnections()).resolves.toEqual([{ ...connection, credentialConfigured: true }])
      await expect(f.app.commands.listModelEndpoints()).resolves.toEqual({ endpoints: [] })
      expect(JSON.stringify(await f.app.commands.listProviderConnections())).not.toContain("test-secret")
      await f.app.dispose()
      const restarted = await createWanexApp({ storage: { kind: "local-system-service", storeDir: f.storeDir }, artifacts: { explicitPath: serviceBin } })
      try {
        const afterRestart = f.coordinator(restarted.commands)
        const endpoint = { ...appTestModelEndpoint({ endpointId: "custom-model" }), connection }
        await afterRestart.replace({ connection, connectionId: connection.id, modelEndpoints: [endpoint] })
        await expect(restarted.commands.readActiveModelEndpoint()).resolves.toMatchObject({ id: endpoint.id, credentialConfigured: true })
        await afterRestart.replace({ connection, connectionId: connection.id, modelEndpoints: [] })
        expect(f.secrets.values.size).toBe(1)
        await afterRestart.replace({ connection, connectionId: connection.id, modelEndpoints: [], credential: "replacement" })
        expect([...f.secrets.values.values()]).toEqual(["replacement"])
        await expect(afterRestart.remove({ connectionId: connection.id })).resolves.toMatchObject({ removedEndpointIds: [], credentialCleanupPending: false })
        expect(f.secrets.values.size).toBe(0)
        await expect(restarted.commands.listProviderConnections()).resolves.toEqual([])
      } finally { await restarted.dispose() }
    } finally { await f.dispose() }
  })

  it("does not mistake an empty failed replacement for a committed connection", async () => {
    const f = await fixture()
    try {
      const mutate = f.coordinator({ ...f.app.commands, async replaceConnectedModelEndpoints() { throw new Error("commit refused") } })
      await expect(mutate.replace({ connection, connectionId: connection.id, modelEndpoints: [], credential: "staged" })).rejects.toThrow("commit refused")
      expect(f.secrets.values.size).toBe(0)
      await expect(f.app.commands.listProviderConnections()).resolves.toEqual([])
      await expect(f.storage.getConfig(WANEX_APP_PROVIDER_MUTATION_INTENT_KEY)).resolves.toBeNull()
    } finally { await f.dispose() }
  })

  it("recovers an acknowledged-lost empty replacement and removal without repeating writes", async () => {
    const f = await fixture()
    let writes = 0
    try {
      const mutate = f.coordinator({ ...f.app.commands,
        async replaceConnectedModelEndpoints(request) { writes++; await f.app.commands.replaceConnectedModelEndpoints(request); throw new Error("lost reply") },
        async removeModelEndpointConnection(request) { writes++; await f.app.commands.removeModelEndpointConnection(request); throw new Error("lost reply") }
      })
      await expect(mutate.replace({ connection, connectionId: connection.id, modelEndpoints: [], credential: "staged" })).resolves.toMatchObject({ endpoints: [], credentialCleanupPending: false })
      expect(writes).toBe(1)
      expect([...f.secrets.values.values()]).toEqual(["staged"])
      await expect(mutate.remove({ connectionId: connection.id })).resolves.toMatchObject({ removedEndpointIds: [], credentialCleanupPending: false })
      expect(writes).toBe(2)
      expect(f.secrets.values.size).toBe(0)
    } finally { await f.dispose() }
  })

  it("fences zero-model credential CAS against another connection writer", async () => {
    const f = await fixture()
    try {
      await f.coordinator().replace({ connection, connectionId: connection.id, modelEndpoints: [], credential: "first" })
      const mutate = f.coordinator({ ...f.app.commands, async replaceConnectedModelEndpoints(request) {
        const current = await readProviderConnection(f.storage, connection.id)
        await f.app.commands.replaceConnectedModelEndpoints({ connection: { ...current!, baseUrl: "https://changed.invalid/v1" }, endpoints: [] })
        return f.app.commands.replaceConnectedModelEndpoints(request)
      } })
      await expect(mutate.replace({ connection, connectionId: connection.id, modelEndpoints: [], credential: "staged" })).rejects.toThrow("changed before credential commit")
      expect([...f.secrets.values.values()]).toEqual(["first"])
      await expect(f.app.commands.listProviderConnections()).resolves.toMatchObject([{ baseUrl: "https://changed.invalid/v1" }])
    } finally { await f.dispose() }
  })

  it("keeps a configured zero-model credential even if erroneously queued for retirement", async () => {
    const f = await fixture()
    try {
      const mutate = f.coordinator()
      await mutate.replace({ connection, connectionId: connection.id, modelEndpoints: [], credential: "retained" })
      await f.storage.putConfig(WANEX_APP_CREDENTIAL_RETIREMENT_KEY, { kind: "wanex-app.credential-retirement", refs: [...f.secrets.values.keys()] })
      await expect(mutate.reconcilePending()).resolves.toMatchObject({ credentialCleanupPending: true })
      expect([...f.secrets.values.values()]).toEqual(["retained"])
    } finally { await f.dispose() }
  })

  it("refuses ambiguous zero-model recovery without deleting its referenced credential", async () => {
    const f = await fixture()
    try {
      const mutate = f.coordinator()
      await mutate.replace({ connection, connectionId: connection.id, modelEndpoints: [], credential: "retained" })
      const stored = (await readProviderConnection(f.storage, connection.id))!
      await f.storage.putConfig(WANEX_APP_PROVIDER_MUTATION_INTENT_KEY, {
        kind: "wanex-app.provider-mutation.replace", connectionId: connection.id,
        connectionDigest: providerConnectionDigest({ ...stored, baseUrl: "https://other.invalid/v1" }),
        stagedSecretRef: stored.secretRef!, retiredSecretRefs: [], endpoints: []
      })
      await expect(mutate.reconcilePending()).rejects.toThrow("ambiguous")
      expect([...f.secrets.values.values()]).toEqual(["retained"])
      await expect(f.storage.getConfig(WANEX_APP_PROVIDER_MUTATION_INTENT_KEY)).resolves.not.toBeNull()
    } finally { await f.dispose() }
  })

  it("upgrades existing endpoint configuration without changing endpoint or binding bytes", async () => {
    const storeDir = await createStoreDir()
    const storage = createStorageTestStore({ kind: "local-system-service", storeDir, mode: "oneshot", serviceBin })
    const endpoint = { ...appTestModelEndpoint(), connection: { ...connection, secretRef: "env://LEGACY_KEY" } }
    await storage.putConfig(`model.endpoint.${endpoint.id}`, modelEndpointToJson(endpoint))
    await storage.putConfig("wanex-app.modelEndpoint.endpointIndex", [endpoint.id])
    const app = await createWanexApp({ storage: { kind: "local-system-service", storeDir }, artifacts: { explicitPath: serviceBin } })
    try {
      await expect(app.commands.listProviderConnections()).resolves.toEqual([{ ...connection, credentialConfigured: true }])
      expect(modelEndpointDigest(endpoint)).toBe(modelEndpointDigest({ ...endpoint, connection: (await readProviderConnection(storage, connection.id))! }))
      await expect(storage.getConfig(`model.endpoint.${endpoint.id}`)).resolves.toEqual(modelEndpointToJson(endpoint))
      const first = await storage.getConfigEntry(APP_PROVIDER_CONNECTIONS_KEY)
      await app.dispose()
      const restarted = await createWanexApp({ storage: { kind: "local-system-service", storeDir }, artifacts: { explicitPath: serviceBin } })
      try { expect(await storage.getConfigEntry(APP_PROVIDER_CONNECTIONS_KEY)).toEqual(first) } finally { await restarted.dispose() }
    } finally { await app.dispose(); await storage.dispose() }
  })
})
