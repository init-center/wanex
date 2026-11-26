import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { afterEach, describe, expect, it } from "vite-plus/test"
import { InMemoryResolvedSecret, type SecretStorePort } from "@wanex/runtime/secrets"
import type { AssistantWebApp } from "../src/model.js"
import { startAssistantWebApp } from "../src/index.js"
import { browserAssets } from "./support/browser-assets.js"
import { createProviderConnectionManagement } from "../src/provider/connection-management.js"
import { parseProviderConnectionCommand } from "../src/provider/connection-input.js"
import { ProviderModelDiscoveryError } from "../src/provider/model-discovery-input.js"
import { createStorageTestStore } from "@wanex/storage/testing"
import { createWanexAppProviderMutationCoordinator } from "@wanex/app/provider-mutation"
import { LocalModelCatalogResolver } from "../src/provider/catalog/resolver.js"
import { readConfiguredProviders } from "../src/provider/management.js"

const serviceBin = join(import.meta.dirname, "../../../target/debug/wanex-system-service")
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose() })
class Secrets implements SecretStorePort {
  readonly scheme = "test-secret"
  readonly values = new Map<string, string>()
  async put(input: { readonly ref: string; readonly value: string }) { this.values.set(input.ref, input.value) }
  async delete(ref: string) { this.values.delete(ref) }
  async resolve(ref: string) { const value = this.values.get(ref); if (value === undefined) throw new Error("missing secret"); return new InMemoryResolvedSecret({ ref, provider: "test", value }) }
}
async function fixture() {
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-connection-test-"))
  cleanup.push(() => rm(storeDir, { recursive: true, force: true }))
  const secrets = new Secrets()
  const app: AssistantWebApp = await startAssistantWebApp({ browserAssets, storage: { kind: "store-dir", storeDir }, serviceBin, credentialStore: secrets, web: { hostname: "127.0.0.1" } })
  cleanup.push(() => app.close())
  const storage = createStorageTestStore({ kind: "local-system-service", storeDir, mode: "oneshot", serviceBin })
  cleanup.push(() => storage.dispose())
  let n = 0
  const mutationCoordinator = createWanexAppProviderMutationCoordinator({ storage, modelEndpoints: app.shell.modelEndpoints, credentialStore: secrets,
    credentialPolicy: { scheme: secrets.scheme, createRef: () => `test-secret://host/${++n}`, ownsRef: ref => ref.startsWith("test-secret://host/") } })
  return { app, secrets, storage, mutationCoordinator }
}

describe("provider connection flow", () => {
  it("saves a zero-model connection on discovery failure and supports manual model configuration", async () => {
    const f = await fixture()
    let requests = 0
    const commands = createProviderConnectionManagement({ shell: f.app.shell, storage: f.storage, mutationCoordinator: f.mutationCoordinator, modelResolver: new LocalModelCatalogResolver(),
      async discoverModels() { requests++; throw new ProviderModelDiscoveryError("provider_model_discovery_unsupported") } })
    const result = await commands.configureConnection({ action: "connect", connectionId: "gateway", presetId: "openai-compatible", baseUrl: "https://gateway.invalid/v1", credential: "secret-value" })
    expect(result.discoveryFailure).toBe("provider_model_discovery_unsupported")
    expect((await readConfiguredProviders(f.app.shell, f.storage)).providers).toMatchObject([{ connectionId: "gateway", credentialConfigured: true, endpoints: [], inventory: { models: [] } }])
    let inventory = await commands.readModelInventory("gateway")
    await commands.configureConnection({ action: "add-model", connectionId: "gateway", expectedModelsDigest: inventory.modelsDigest, modelId: "my-model" })
    inventory = await commands.readModelInventory("gateway")
    expect(inventory.models).toHaveLength(1)
    const model = inventory.models[0]!
    await commands.configureConnection({ action: "configure-model", connectionId: "gateway", expectedModelsDigest: inventory.modelsDigest, endpointId: model.endpointId, overrides: { vision: true, toolCalling: true, displayName: "My model" } })
    await expect(f.app.shell.modelEndpoints.readModelEndpoint({ endpointId: model.endpointId })).resolves.toMatchObject({ model: { inputModalities: ["text", "image"], features: ["tool_calling"] } })
    await expect(commands.configureConnection({ action: "configure-model", connectionId: "gateway", expectedModelsDigest: inventory.modelsDigest, endpointId: model.endpointId, enabled: false })).rejects.toThrow("changed")
    expect(requests).toBe(1)
    expect([...f.secrets.values.values()]).toEqual(["secret-value"])
  })

  it("does not persist a rejected credential or replace an existing connection on refresh failure", async () => {
    const f = await fixture()
    let failure: "provider_model_discovery_authentication_failed" | "provider_model_discovery_transport_failed" = "provider_model_discovery_authentication_failed"
    const commands = createProviderConnectionManagement({ shell: f.app.shell, storage: f.storage, mutationCoordinator: f.mutationCoordinator, modelResolver: new LocalModelCatalogResolver(),
      async discoverModels() { throw new ProviderModelDiscoveryError(failure) } })
    await expect(commands.configureConnection({ action: "connect", connectionId: "openai", presetId: "openai", credential: "bad-value" })).rejects.toThrow("authentication")
    expect(f.secrets.values.size).toBe(0)
    await expect(f.app.shell.modelEndpoints.listProviderConnections()).resolves.toEqual([])
    failure = "provider_model_discovery_transport_failed"
    await commands.configureConnection({ action: "connect", connectionId: "openai", presetId: "openai", credential: "saved-value" })
    const inventory = await commands.readModelInventory("openai")
    await expect(commands.configureConnection({ action: "refresh-models", connectionId: "openai", expectedModelsDigest: inventory.modelsDigest })).rejects.toThrow("reached")
    expect(await commands.readModelInventory("openai")).toEqual(inventory)
  })

  it("preserves enablement and overrides on discovery refresh and isolates identical IDs on two connections", async () => {
    const f = await fixture()
    const commands = createProviderConnectionManagement({ shell: f.app.shell, storage: f.storage, mutationCoordinator: f.mutationCoordinator, modelResolver: new LocalModelCatalogResolver(),
      async discoverModels() { return { kind: "assistant-host.provider-model-list", source: "provider", models: [{ id: "same-model" }] } } })
    for (const connectionId of ["gateway-a", "gateway-b"]) await commands.configureConnection({ action: "connect", connectionId, presetId: "openai-compatible", baseUrl: "https://gateway.invalid/v1", credential: `value-${connectionId}` })
    let a = await commands.readModelInventory("gateway-a")
    const b = await commands.readModelInventory("gateway-b")
    expect(a.models[0]!.endpointId).not.toBe(b.models[0]!.endpointId)
    await commands.configureConnection({ action: "configure-model", connectionId: "gateway-a", expectedModelsDigest: a.modelsDigest, endpointId: a.models[0]!.endpointId, enabled: true, overrides: { vision: true } })
    a = await commands.readModelInventory("gateway-a")
    await commands.configureConnection({ action: "refresh-models", connectionId: "gateway-a", expectedModelsDigest: a.modelsDigest })
    expect((await commands.readModelInventory("gateway-a")).models).toMatchObject([{ enabled: true, overrides: { vision: true } }])
    expect(await commands.readModelInventory("gateway-b")).toEqual({ ...b, connectionRevision: (await commands.readModelInventory("gateway-b")).connectionRevision })
  })

  it("keeps hosted image and conversation bindings independent on the same model ID", async () => {
    const f = await fixture()
    const commands = createProviderConnectionManagement({ shell: f.app.shell, storage: f.storage, mutationCoordinator: f.mutationCoordinator, modelResolver: new LocalModelCatalogResolver(),
      async discoverModels() { return { kind: "assistant-host.provider-model-list", source: "provider", models: [{ id: "mainline" }] } } })
    await commands.configureConnection({ action: "connect", connectionId: "hosted", presetId: "openai-compatible", baseUrl: "https://hosted.invalid/v1", credential: "one-key" })
    let inventory = await commands.readModelInventory("hosted")
    await commands.configureConnection({ action: "configure-model", connectionId: "hosted", expectedModelsDigest: inventory.modelsDigest, endpointId: inventory.models[0]!.endpointId, enabled: true })
    inventory = await commands.readModelInventory("hosted")
    await commands.configureConnection({ action: "add-model", connectionId: "hosted", expectedModelsDigest: inventory.modelsDigest, modelId: "mainline", operation: "image.generate", imageProtocol: "openai-responses-image" })
    inventory = await commands.readModelInventory("hosted")
    const hosted = inventory.models.find(model => model.protocol.id === "openai-responses-image")!
    const conversation = inventory.models.find(model => model.protocol.id === "openai-chat-completions")!
    expect(hosted.endpointId).not.toBe(conversation.endpointId)
    expect(hosted.catalogModel.operations).toEqual(["image.generate"])
    await commands.configureConnection({ action: "select-purpose", purpose: "image-generation", endpointId: hosted.endpointId, expectedEndpointId: null })
    await commands.configureConnection({ action: "refresh-models", connectionId: "hosted", expectedModelsDigest: inventory.modelsDigest })
    expect((await commands.readModelInventory("hosted")).models).toEqual(inventory.models)
    expect((await f.app.shell.modelEndpoints.readActiveModelEndpoint())?.id).toBe(conversation.endpointId)
    expect(await f.app.shell.modelEndpoints.readModelPurposes()).toMatchObject({ "image-generation": hosted.endpointId })
  })

  it("refreshes catalog facts and inventory together without losing overrides, routes or provider withdrawal", async () => {
    const f = await fixture()
    const resolver = new LocalModelCatalogResolver()
    const commands = createProviderConnectionManagement({ shell: f.app.shell, storage: f.storage, mutationCoordinator: f.mutationCoordinator, modelResolver: resolver,
      async discoverModels() { return { kind: "assistant-host.provider-model-list", source: "provider", models: [{ id: "deepseek-flash", reasoning: null }] } } })
    await commands.configureConnection({ action: "connect", connectionId: "catalog", presetId: "deepseek", credential: "key" })
    let inventory = await commands.readModelInventory("catalog")
    const endpointId = inventory.models[0]!.endpointId
    await commands.configureConnection({ action: "configure-model", connectionId: "catalog", expectedModelsDigest: inventory.modelsDigest, endpointId, overrides: { displayName: "My model", contextWindowTokens: 123456 } })
    await commands.configureConnection({ action: "select-purpose", purpose: "lightweight", endpointId, expectedEndpointId: null })
    const source = resolver.resolveConversationModel("deepseek", "deepseek-flash")
    resolver.replaceCache({ kind: "assistant-host.model-catalog", catalogId: "models.dev", source: "provider", revision: "test-refresh", providers: { openai: {}, anthropic: {}, deepseek: { "deepseek-flash": { ...source, limits: { contextWindowTokens: 256000, maxOutputTokens: 16000 }, reasoningKnown: true } } } })
    await commands.refreshCatalog()
    inventory = await commands.readModelInventory("catalog")
    expect(inventory.models[0]).toMatchObject({ providerReasoning: null, catalogModel: { limits: { contextWindowTokens: 256000 }, catalog: { revision: "test-refresh" } }, overrides: { contextWindowTokens: 123456 } })
    expect((await f.app.shell.modelEndpoints.readModelEndpoint({ endpointId }))!.model).toMatchObject({ limits: { contextWindowTokens: 123456, maxOutputTokens: 16000 } })
    expect((await f.app.shell.modelEndpoints.readModelEndpoint({ endpointId }))!.model.reasoning).toBeUndefined()
    for (const enabled of [false, true]) {
      inventory = await commands.readModelInventory("catalog")
      await commands.configureConnection({ action: "configure-model", connectionId: "catalog", expectedModelsDigest: inventory.modelsDigest, endpointId, enabled })
    }
    expect((await f.app.shell.modelEndpoints.readModelEndpoint({ endpointId }))!.model.limits?.maxOutputTokens).toBe(16000)
    // The explicit selection retains its identity, never silently reassigned.
    expect((await f.app.shell.modelEndpoints.readModelPurposes()).lightweight).toBe(endpointId)
    expect([...f.secrets.values.values()]).toEqual(["key"])
  })

  it("validates command structure and exact conflict evidence", () => {
    expect(() => parseProviderConnectionCommand({ action: "connect", connectionId: "a", presetId: "openai", credential: "key", model: "hidden" })).toThrow()
    expect(() => parseProviderConnectionCommand({ action: "configure-model", connectionId: "a", expectedModelsDigest: null, endpointId: "m", overrides: { contextWindowTokens: -1 } })).toThrow()
    expect(() => parseProviderConnectionCommand({ action: "configure-model", connectionId: "a", endpointId: "m", enabled: true })).toThrow()
    expect(parseProviderConnectionCommand({ action: "configure-model", connectionId: "a", expectedModelsDigest: null, endpointId: "m", overrides: null })).toMatchObject({ overrides: null })
  })

  it("refreshes migrated endpoint identities without breaking saved selections", async () => {
    const f = await fixture()
    const resolver = new LocalModelCatalogResolver()
    const connection = { id: "legacy", providerId: "deepseek", baseUrl: "https://api.deepseek.com/v1" }
    await f.mutationCoordinator.replace({ connectionId: connection.id, connection, credential: "kept-key", modelEndpoints: [{ id: "original-endpoint", connection, protocol: { id: "openai-chat-completions" }, model: resolver.resolveConversationModel("deepseek", "deepseek-flash") }] })
    await f.app.shell.modelEndpoints.setModelPurpose({ purpose: "lightweight", endpointId: "original-endpoint", expectedEndpointId: null })
    const commands = createProviderConnectionManagement({ shell: f.app.shell, storage: f.storage, mutationCoordinator: f.mutationCoordinator, modelResolver: resolver,
      async discoverModels() { return { kind: "assistant-host.provider-model-list", source: "provider", models: [{ id: "deepseek-flash" }] } } })
    const before = await commands.readModelInventory("legacy")
    await commands.configureConnection({ action: "refresh-models", connectionId: "legacy", expectedModelsDigest: before.modelsDigest })
    expect((await commands.readModelInventory("legacy")).models).toMatchObject([{ endpointId: "original-endpoint", enabled: true }])
    expect(await f.app.shell.modelEndpoints.readModelPurposes()).toMatchObject({ lightweight: "original-endpoint" })
  })

  it("keeps upstream reasoning separate from a manual override and restores it on reset", async () => {
    const f = await fixture()
    let reasoning: import("@wanex/protocol").ModelReasoning | null = { kind: "openai-effort", source: "provider", options: [{ id: "low", value: "low" }, { id: "high", value: "high" }] }
    const commands = createProviderConnectionManagement({ shell: f.app.shell, storage: f.storage, mutationCoordinator: f.mutationCoordinator, modelResolver: new LocalModelCatalogResolver(),
      async discoverModels() { return { kind: "assistant-host.provider-model-list", source: "provider", models: [{ id: "custom-thinker", reasoning }] } } })
    await commands.configureConnection({ action: "connect", connectionId: "thinker", presetId: "openai-compatible", baseUrl: "https://think.invalid/v1", credential: "key" })
    let inventory = await commands.readModelInventory("thinker")
    const endpointId = inventory.models[0]!.endpointId
    await commands.configureConnection({ action: "configure-model", connectionId: "thinker", expectedModelsDigest: inventory.modelsDigest, endpointId, enabled: true, overrides: { reasoning: null } })
    inventory = await commands.readModelInventory("thinker")
    await commands.configureConnection({ action: "refresh-models", connectionId: "thinker", expectedModelsDigest: inventory.modelsDigest })
    inventory = await commands.readModelInventory("thinker")
    expect(inventory.models[0]).toMatchObject({ providerReasoning: reasoning, overrides: { reasoning: null } })
    expect((await f.app.shell.modelEndpoints.readModelEndpoint({ endpointId }))!.model.reasoning).toBeUndefined()
    await commands.configureConnection({ action: "configure-model", connectionId: "thinker", expectedModelsDigest: inventory.modelsDigest, endpointId, overrides: null })
    expect((await f.app.shell.modelEndpoints.readModelEndpoint({ endpointId }))!.model.reasoning).toEqual(reasoning)
    reasoning = null
    inventory = await commands.readModelInventory("thinker")
    await commands.configureConnection({ action: "refresh-models", connectionId: "thinker", expectedModelsDigest: inventory.modelsDigest })
    expect((await f.app.shell.modelEndpoints.readModelEndpoint({ endpointId }))!.model.reasoning).toBeUndefined()
    await commands.refreshCatalog()
    expect((await commands.readModelInventory("thinker")).models[0]!.providerReasoning).toBeNull()
    expect((await f.app.shell.modelEndpoints.readModelEndpoint({ endpointId }))!.model.reasoning).toBeUndefined()
  })

  it("manages conversation and image models on one credential without treating image input as image output", async () => {
    const f = await fixture()
    const commands = createProviderConnectionManagement({ shell: f.app.shell, storage: f.storage, mutationCoordinator: f.mutationCoordinator, modelResolver: new LocalModelCatalogResolver(),
      async discoverModels() { return { kind: "assistant-host.provider-model-list", source: "provider", models: [{ id: "gpt-5" }, { id: "gpt-image-1.5" }] } } })
    await commands.configureConnection({ action: "connect", connectionId: "mixed", presetId: "openai", credential: "one-key" })
    let inventory = await commands.readModelInventory("mixed")
    const image = inventory.models.find(model => model.catalogModel.id === "gpt-image-1.5")!
    expect(image).toMatchObject({ protocol: { id: "openai-images" }, catalogModel: { operations: ["image.generate"], inputModalities: ["text", "image"], outputModalities: ["image"] } })
    expect(inventory.models.find(model => model.catalogModel.id === "gpt-5")!.catalogModel.operations).toEqual(["conversation"])
    await commands.configureConnection({ action: "configure-model", connectionId: "mixed", expectedModelsDigest: inventory.modelsDigest, endpointId: image.endpointId, enabled: true })
    await commands.configureConnection({ action: "select-purpose", purpose: "image-generation", endpointId: image.endpointId, expectedEndpointId: null })
    await expect(commands.configureConnection({ action: "select-purpose", purpose: "vision", endpointId: image.endpointId, expectedEndpointId: null })).rejects.toThrow("conversation")
    inventory = await commands.readModelInventory("mixed")
    await commands.configureConnection({ action: "change-credential", connectionId: "mixed", expectedConnectionRevision: inventory.connectionRevision, expectedModelsDigest: inventory.modelsDigest, credential: "new-key" })
    expect([...f.secrets.values.values()]).toEqual(["new-key"])
    expect((await f.app.shell.modelEndpoints.listModelEndpoints()).endpoints).toHaveLength(2)
    expect((await f.app.shell.modelEndpoints.readModelPurposes())["image-generation"]).toBe(image.endpointId)
  })
})

it("keeps a successful HTTP acknowledgement when readback fails and exposes no retired writes", async () => {
  const f = await fixture()
  let writes = 0
  f.app.providers.configureConnection = async command => {
    writes++
    return { kind: "assistant-host.provider-connection-updated", connectionId: "connectionId" in command ? command.connectionId : "", credentialCleanupPending: false }
  }
  f.app.providers.listProviders = async () => { throw new Error("fixture readback unavailable") }
  const html = await (await fetch(f.app.url)).text()
  const token = /data-host-session-token="([^"]+)"/.exec(html)![1]!
  const headers = { "content-type": "application/json", "x-wanex-host-session": token }
  const response = await fetch(`${f.app.url}/wanex/assistant/providers`, { method: "POST", headers, body: JSON.stringify({ action: "connect", connectionId: "ack", presetId: "openai", credential: "fixture-key" }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ ok: true, result: { connectionId: "ack" }, readbackFailed: true })
  const read = await fetch(`${f.app.url}/wanex/assistant/providers`, { headers })
  expect(read.status).toBe(500)
  expect(writes).toBe(1)
  for (const body of [{ presetId: "openai", conversationModelId: "legacy" }, { action: "refresh-reasoning", connectionId: "ack" }]) {
    const rejected = await fetch(`${f.app.url}/wanex/assistant/providers`, { method: "POST", headers, body: JSON.stringify(body) })
    expect(rejected.status).toBe(400)
  }
  expect(writes).toBe(1)
})
