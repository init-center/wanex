import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vite-plus/test"
import { InMemoryResolvedSecret, type SecretStorePort } from "@wanex/runtime/secrets"
import { startAssistantWebApp } from "../src/application/start.js"
import { refreshConfiguredReasoning } from "../src/provider/reasoning-refresh.js"
import { LocalModelCatalogResolver } from "../src/provider/catalog/resolver.js"
import { projectModelsDevCatalog } from "../src/provider/catalog/validator.js"
import { browserAssets } from "./support/browser-assets.js"

it("refreshes only model capabilities, preserves manual overrides, persists reset notices and honors catalog withdrawal", async () => {
  let metadata: Record<string, unknown> = {}, fail = false, reads = 0, writes = 0
  const values = new Map<string, string>()
  const credentialStore: SecretStorePort = { scheme: "fixture-secret", async put({ ref, value }) { writes++; values.set(ref, value) }, async delete(ref) { values.delete(ref) }, async resolve(ref) { const value = values.get(ref); if (value === undefined) throw new Error("missing credential"); return new InMemoryResolvedSecret({ ref, provider: "fixture", value }) } }
  const server = createServer((request, response) => {
    expect(request.method).toBe("GET"); expect(request.url).toBe("/v1/models"); expect(request.headers.authorization).toBe("Bearer refresh-fixture-secret"); reads++
    response.writeHead(fail ? 503 : 200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "private-alias", ...metadata }] }))
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-reasoning-refresh-"))
  const options = { browserAssets, storage: { kind: "store-dir" as const, storeDir }, credentialStore, serviceBin: join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`) }
  let app = await startAssistantWebApp(options)
  try {
    const request = { presetId: "openai-compatible" as const, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, conversationModelId: "private-alias" }
    const saved = await app.providers.saveProvider({ ...request, credential: "refresh-fixture-secret", conversationReasoningTemplate: { providerId: "openai", modelId: "gpt-5.2" } })
    const connectionId = saved.provider.connectionId
    const active = () => app.modelEndpoints.readActiveModelEndpoint()
    const chooseHigh = async () => { const current = (await active())!; await app.modelEndpoints.setActiveModelEndpoint({ endpointId: current.id, reasoning: { optionId: "high", expectedDigest: current.endpointDigest! } }) }
    const endpointKey = `model.endpoint.${saved.provider.endpoints[0]!.id}`
    const originalConnection = (await app.configuration.getConfigEntry(endpointKey))!.value
    await chooseHigh()
    metadata = { supported_reasoning_efforts: ["low", "high"] }
    expect(await app.providers.refreshReasoning!({ connectionId })).toMatchObject({ updated: 1, resetSelections: 0 })
    expect((await active())?.model.reasoning?.options.map(option => option.id)).toEqual(["low", "high"])
    expect((await active())?.reasoningOptionId).toBe("high")
    expect(writes).toBe(1)
    expect((await app.configuration.getConfigEntry(endpointKey))!.value).toMatchObject({ connection: (originalConnection as { connection: object }).connection })
    metadata = { supported_reasoning_efforts: ["low"] }
    expect(await app.providers.refreshReasoning!({ connectionId })).toMatchObject({ resetSelections: 1 })
    expect(await active()).toMatchObject({ reasoningTemplate: { providerId: "openai", modelId: "gpt-5.2" }, reasoningNotice: { previousOptionId: "high", reason: "option_removed" } })
    expect((await active())?.reasoningOptionId).toBeUndefined()
    await app.close(); app = await startAssistantWebApp(options)
    expect((await active())?.reasoningNotice?.previousOptionId).toBe("high")
    const current = (await active())!
    await app.modelEndpoints.setActiveModelEndpoint({ endpointId: current.id, reasoning: { optionId: null, expectedDigest: current.endpointDigest! } })
    expect((await active())?.reasoningNotice).toBeUndefined()
    await app.providers.saveProvider({ ...request, connectionId, conversationReasoning: { kind: "openai-effort", options: [{ id: "high", value: "high" }] } })
    await chooseHigh(); metadata = { supported_reasoning_efforts: [] }
    expect(await app.providers.refreshReasoning!({ connectionId })).toMatchObject({ manualPreserved: 1, resetSelections: 0 })
    expect((await active())?.reasoningOptionId).toBe("high")
    await app.providers.saveProvider({ ...request, connectionId, conversationReasoning: "automatic" })
    expect((await active())?.model.reasoning).toBeUndefined()
    expect((await active())?.reasoningNotice?.reason).toBe("capability_removed")
    metadata = {}; await app.providers.refreshReasoning!({ connectionId }); await chooseHigh()
    const model = { id: "gpt-5.2", attachment: false, reasoning: true, tool_call: true, modalities: { input: ["text"], output: ["text"] }, limit: { context: 50000, output: 10000 }, reasoning_options: [] }
    const resolver = new LocalModelCatalogResolver()
    resolver.replaceCache(projectModelsDevCatalog({ openai: { id: "openai", models: { "gpt-5.2": model } }, anthropic: { id: "anthropic", models: {} }, deepseek: { id: "deepseek", models: {} } }, "provider"))
    await refreshConfiguredReasoning(app.configuration, app.shell, resolver)
    expect((await active())?.model.reasoning).toBeUndefined()
    expect((await active())?.reasoningNotice?.reason).toBe("capability_removed")
    const before = await app.configuration.getConfigEntry(endpointKey)
    await refreshConfiguredReasoning(app.configuration, app.shell, resolver)
    expect(await app.configuration.getConfigEntry(endpointKey)).toEqual(before)
    fail = true
    await expect(app.providers.refreshReasoning!({ connectionId })).rejects.toThrow()
    expect(await app.configuration.getConfigEntry(endpointKey)).toEqual(before)
    expect(reads).toBe(5); expect(writes).toBe(1)
    await app.providers.removeProvider({ connectionId }); expect(values.size).toBe(0)
  } finally { await app.close(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(storeDir, { recursive: true, force: true }) }
})

it("rejects a stale network refresh after a concurrent manual configuration change", async () => {
  let release!: () => void, entered!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve }), reached = new Promise<void>(resolve => { entered = resolve })
  const server = createServer(async (_request, response) => { entered(); await waiting; response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "alias", supported_reasoning_efforts: ["low"] }] })) })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const values = new Map<string, string>()
  const credentialStore: SecretStorePort = { scheme: "fixture-secret", async put({ ref, value }) { values.set(ref, value) }, async delete(ref) { values.delete(ref) }, async resolve(ref) { const value = values.get(ref); if (value === undefined) throw new Error("missing"); return new InMemoryResolvedSecret({ ref, provider: "fixture", value }) } }
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-reasoning-refresh-race-"))
  const app = await startAssistantWebApp({ browserAssets, storage: { kind: "store-dir", storeDir }, credentialStore, serviceBin: join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`) })
  try {
    const input = { presetId: "openai-compatible" as const, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, conversationModelId: "alias" }
    const saved = await app.providers.saveProvider({ ...input, credential: "race-fixture" })
    const refreshing = app.providers.refreshReasoning!({ connectionId: saved.provider.connectionId })
    const rejected = expect(refreshing).rejects.toThrow()
    await reached
    await app.providers.saveProvider({ ...input, connectionId: saved.provider.connectionId, conversationReasoning: { kind: "openai-effort", options: [{ id: "high", value: "high" }] } })
    release(); await rejected
    expect((await app.modelEndpoints.readActiveModelEndpoint())?.model.reasoning).toMatchObject({ source: "custom", options: [{ id: "high", value: "high" }] })
    await app.providers.removeProvider({ connectionId: saved.provider.connectionId }); expect(values.size).toBe(0)
  } finally { release(); await app.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(storeDir, { recursive: true, force: true }) }
})

it("rejects malformed catalog capability evidence instead of treating it as withdrawal", () => {
  const model = { id: "gpt-5.2", attachment: false, reasoning: true, tool_call: true, modalities: { input: ["text"], output: ["text"] }, limit: { context: 50000, output: 10000 } };
  for (const reasoning_options of [{ type: "effort" }, [null], ["high"]]) {
    expect(() => projectModelsDevCatalog({ openai: { id: "openai", models: { "gpt-5.2": { ...model, reasoning_options } } }, anthropic: { id: "anthropic", models: {} }, deepseek: { id: "deepseek", models: {} } }, "provider")).toThrow(/reasoning options/);
  }
})

it("rotates credentials with the final reasoning selection and rejects concurrent selection changes", async () => {
  const values = new Map<string, string>()
  let onPut: (() => Promise<void>) | undefined
  const credentialStore: SecretStorePort = {
    scheme: "fixture-secret",
    async put({ ref, value }) { values.set(ref, value); await onPut?.() },
    async delete(ref) { values.delete(ref) },
    async resolve(ref) { const value = values.get(ref); if (value === undefined) throw new Error("missing credential"); return new InMemoryResolvedSecret({ ref, provider: "fixture", value }) }
  }
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-reasoning-credential-"))
  const app = await startAssistantWebApp({ browserAssets, storage: { kind: "store-dir", storeDir }, credentialStore, serviceBin: join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`) })
  try {
    const request = { presetId: "openai-compatible" as const, baseUrl: "http://127.0.0.1:1/v1", conversationModelId: "private-alias", conversationReasoning: { kind: "openai-effort" as const, options: [{ id: "high", value: "high" }] } }
    const saved = await app.providers.saveProvider({ ...request, credential: "rotation-first" })
    const connectionId = saved.provider.connectionId
    const select = async (optionId: string | null) => { const endpoint = (await app.modelEndpoints.readActiveModelEndpoint())!; await app.modelEndpoints.setActiveModelEndpoint({ endpointId: endpoint.id, reasoning: { optionId, expectedDigest: endpoint.endpointDigest! } }) }
    await select("high")
    const changed = { ...request, connectionId, conversationReasoning: { kind: "openai-effort" as const, options: [{ id: "high", value: "low" }] } }
    expect(await app.providers.saveProvider({ ...changed, credential: "rotation-second" })).toMatchObject({ credentialCleanupPending: false })
    expect(await app.modelEndpoints.readActiveModelEndpoint()).toMatchObject({ reasoningNotice: { reason: "value_changed", previousOptionId: "high" } })
    expect((await app.modelEndpoints.readActiveModelEndpoint())?.reasoningOptionId).toBeUndefined()
    expect([...values.values()]).toEqual(["rotation-second"])
    await select("high")
    onPut = async () => { await select(null) }
    await expect(app.providers.saveProvider({ ...changed, credential: "rotation-stale" })).rejects.toThrow(/configuration changed/)
    onPut = undefined
    expect([...values.values()]).toEqual(["rotation-second"])
    expect((await app.modelEndpoints.readActiveModelEndpoint())?.reasoningOptionId).toBeUndefined()
    expect(await app.providers.saveProvider(changed)).toMatchObject({ credentialCleanupPending: false })
    await app.providers.removeProvider({ connectionId }); expect(values.size).toBe(0)
  } finally { await app.close(); await rm(storeDir, { recursive: true, force: true }) }
})
