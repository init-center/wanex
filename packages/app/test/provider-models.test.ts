import { describe, expect, it } from "vite-plus/test"
import type { ModelEndpoint, ProviderConnection } from "@wanex/protocol"
import { createStorageTestStore } from "@wanex/storage/testing"
import { modelEndpointDigest, modelEndpointExecutionBinding, modelEndpointFromExecutionBinding } from "@wanex/runtime/provider"
import { createWanexApp } from "../src/internal-index.js"
import { effectiveProviderModel, modelConfigurationFromEndpoint, normalizeProviderModelConfigurations, type WanexAppProviderModelConfiguration } from "../src/provider-models.js"
import { createStoreDir, serviceBin } from "./helpers.js"
import { appTestModelEndpoint } from "./model-endpoint-fixture.js"

const connection: ProviderConnection = { id: "managed", providerId: "fake", secretRef: "env://MANAGED_KEY" }
function configured(id: string, enabled = true): WanexAppProviderModelConfiguration {
  return { ...modelConfigurationFromEndpoint({ ...appTestModelEndpoint({ endpointId: id, modelId: id }), connection }), enabled }
}
function endpoints(models: readonly WanexAppProviderModelConfiguration[]) {
  return models.filter(model => model.enabled).map(model => ({ id: model.endpointId, protocol: model.protocol, model: effectiveProviderModel(model) }))
}
async function fixture() {
  const storeDir = await createStoreDir()
  const app = await createWanexApp({ storage: { kind: "local-system-service", storeDir }, artifacts: { explicitPath: serviceBin } })
  return { app, storeDir }
}

describe("provider model inventory and effective capabilities", () => {
  it("keeps catalog facts separate from overrides and drops reasoning replay only for the new disabled model", () => {
    const source = configured("review")
    const catalogModel = { ...source.catalogModel, behavior: { reasoningReplay: "required" as const }, reasoning: { kind: "openai-effort" as const, options: [{ id: "high", value: "high" }] } }
    const model = { ...source, protocol: { id: "openai-chat-completions" }, catalogModel,
      overrides: { vision: true, toolCalling: false, reasoning: null, contextWindowTokens: 200_000, displayName: "Reviewer" } }
    const normalized = normalizeProviderModelConfigurations([model])[0]!
    expect(normalized.catalogModel).toEqual(catalogModel)
    expect(effectiveProviderModel(normalized)).toMatchObject({ inputModalities: ["text", "image"], features: [], limits: { contextWindowTokens: 200_000 } })
    expect(effectiveProviderModel(normalized)).not.toHaveProperty("behavior")
    expect(effectiveProviderModel(normalized)).not.toHaveProperty("reasoning")
    expect(normalized.overrides?.displayName).toBe("Reviewer")
    expect(() => normalizeProviderModelConfigurations([{ ...model, overrides: { reasoning: { kind: "anthropic-budget", options: [{ id: "high", value: 8192 }] } } }])).toThrow("does not match")
  })

  it("commits enabled models and disabled inventory together, retaining overrides across refresh and restart", async () => {
    const f = await fixture()
    try {
      const model = { ...configured("review"), overrides: { vision: true, displayName: "Reviewer" } }
      const disabled = configured("later", false)
      await f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: endpoints([model]), modelConfigurations: [model, disabled] })
      const first = await f.app.commands.readProviderModels({ connectionId: connection.id })
      const refreshed = { ...model, catalogModel: { ...model.catalogModel, limits: { contextWindowTokens: 128_000 }, catalog: { ...model.catalogModel.catalog, revision: "2" } } }
      await f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: endpoints([refreshed]), modelConfigurations: [refreshed, disabled], expectedModelConfigurationDigest: first.digest })
      await expect(f.app.commands.readModelEndpoint({ endpointId: "review" })).resolves.toMatchObject({ model: { inputModalities: ["text", "image"], limits: { contextWindowTokens: 128_000 } } })
      await expect(f.app.commands.readModelEndpoint({ endpointId: "later" })).resolves.toBeNull()
      await f.app.dispose()
      const restarted = await createWanexApp({ storage: { kind: "local-system-service", storeDir: f.storeDir }, artifacts: { explicitPath: serviceBin } })
      try {
        expect((await restarted.commands.readProviderModels({ connectionId: connection.id })).models).toEqual(normalizeProviderModelConfigurations([refreshed, disabled]))
      } finally { await restarted.dispose() }
    } finally { await f.app.dispose() }
  })

  it("disables a model without erasing its settings or changing any frozen binding", async () => {
    const f = await fixture()
    try {
      const model = { ...configured("review"), overrides: { vision: true, displayName: "Reviewer" } }
      const endpoint: ModelEndpoint = { id: model.endpointId, protocol: model.protocol, model: effectiveProviderModel(model), connection }
      const binding = modelEndpointExecutionBinding(endpoint)
      await f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: endpoints([model]), modelConfigurations: [model] })
      await f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: [], modelConfigurations: [{ ...model, enabled: false }] })
      await expect(f.app.commands.readModelEndpoint({ endpointId: "review" })).resolves.toBeNull()
      expect((await f.app.commands.readProviderModels({ connectionId: connection.id })).models).toMatchObject([{ enabled: false, overrides: model.overrides }])
      expect(modelEndpointDigest(modelEndpointFromExecutionBinding(binding))).toBe(binding.endpointDigest)
      await f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: endpoints([model]), modelConfigurations: [model] })
      await expect(f.app.commands.readModelEndpoint({ endpointId: "review" })).resolves.toMatchObject({ model: { inputModalities: ["text", "image"] } })
    } finally { await f.app.dispose() }
  })

  it("rejects mismatched inventory and stale edits before changing the graph", async () => {
    const f = await fixture()
    try {
      const model = configured("review")
      await expect(f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: endpoints([model]), modelConfigurations: [{ ...model, enabled: false }] })).rejects.toThrow("exact executable")
      await expect(f.app.commands.listProviderConnections()).resolves.toEqual([])
      await f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: endpoints([model]), modelConfigurations: [model] })
      const before = await f.app.commands.readProviderModels({ connectionId: connection.id })
      const changed = { ...model, overrides: { vision: true } }
      await f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: endpoints([changed]), modelConfigurations: [changed], expectedModelConfigurationDigest: before.digest })
      await expect(f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: [], modelConfigurations: [{ ...model, enabled: false }], expectedModelConfigurationDigest: before.digest })).rejects.toThrow("models changed")
      await expect(f.app.commands.readModelEndpoint({ endpointId: "review" })).resolves.toMatchObject({ model: { inputModalities: ["text", "image"] } })
    } finally { await f.app.dispose() }
  })

  it("atomically replaces a full 512-model graph and rejects oversized inventories", async () => {
    const f = await fixture()
    try {
      const models = Array.from({ length: 512 }, (_, index) => ({ ...configured(`model-${index}`), catalogModel: { ...configured("base").catalogModel, id: `model-${index}` } }))
      await f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: endpoints(models), modelConfigurations: models })
      expect((await f.app.commands.listModelEndpoints()).endpoints).toHaveLength(512)
      const replacements = models.map(model => ({ ...model, endpointId: `${model.endpointId}-next`, catalogModel: { ...model.catalogModel, id: `${model.catalogModel.id}-next` } }))
      await f.app.commands.replaceConnectedModelEndpoints({ connection, endpoints: endpoints(replacements), modelConfigurations: replacements })
      expect((await f.app.commands.listModelEndpoints()).endpoints).toHaveLength(512)
      expect((await f.app.commands.readProviderModels({ connectionId: connection.id })).models.every(model => model.endpointId.endsWith("-next"))).toBe(true)
      expect(() => normalizeProviderModelConfigurations([...models, configured("excess")])).toThrow("at most 512")
      const storage = createStorageTestStore({ kind: "local-system-service", storeDir: f.storeDir, mode: "oneshot", serviceBin })
      try { await expect(storage.getConfig("model.endpoint.model-0")).resolves.toBeNull() } finally { await storage.dispose() }
    } finally { await f.app.dispose() }
  }, 30_000)
})
