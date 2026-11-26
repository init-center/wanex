import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vite-plus/test"
import { InMemoryResolvedSecret, type SecretStorePort } from "@wanex/runtime/secrets"
import { startAssistantWebApp } from "../src/application/start.js"
import { projectModelsDevCatalog } from "../src/provider/catalog/validator.js"
import { browserAssets } from "./support/browser-assets.js"

async function fixture() {
  let metadata: Record<string, unknown> = { supported_reasoning_efforts: ["low", "high"] }, fail = false, reads = 0, writes = 0
  let beforeResponse: (() => Promise<void>) | undefined, onPut: (() => Promise<void>) | undefined
  const values = new Map<string, string>()
  const credentialStore: SecretStorePort = { scheme: "fixture-secret",
    async put({ ref, value }) { writes++; values.set(ref, value); await onPut?.() }, async delete(ref) { values.delete(ref) },
    async resolve(ref) { const value = values.get(ref); if (value === undefined) throw new Error("missing credential"); return new InMemoryResolvedSecret({ ref, provider: "fixture", value }) }
  }
  const server = createServer(async (request, response) => {
    expect(request.method).toBe("GET"); expect(request.url).toBe("/v1/models"); reads++
    await beforeResponse?.()
    response.writeHead(fail ? 503 : 200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "private-alias", ...metadata }] }))
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-connection-reasoning-"))
  const options = { browserAssets, storage: { kind: "store-dir" as const, storeDir }, credentialStore, serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") }
  let app = await startAssistantWebApp(options)
  const configure = (request: Parameters<NonNullable<typeof app.providers.configureConnection>>[0]) => app.providers.configureConnection!(request)
  const inventory = () => app.providers.readModelInventory!("gateway")
  await configure({ action: "connect", connectionId: "gateway", presetId: "openai-compatible", baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, credential: "refresh-fixture-secret" })
  const endpointId = (await inventory()).models[0]!.endpointId
  await configure({ action: "configure-model", connectionId: "gateway", expectedModelsDigest: (await inventory()).modelsDigest, endpointId, enabled: true })
  await configure({ action: "select-purpose", purpose: "default", endpointId, expectedEndpointId: (await app.shell.modelEndpoints.readModelPurposes()).default ?? null })
  return {
    get app() { return app }, values, endpointId,
    get reads() { return reads }, get writes() { return writes },
    set metadata(value: Record<string, unknown>) { metadata = value }, set fail(value: boolean) { fail = value },
    set beforeResponse(value: (() => Promise<void>) | undefined) { beforeResponse = value },
    set onPut(value: (() => Promise<void>) | undefined) { onPut = value },
    inventory, configure,
    async refresh() { return configure({ action: "refresh-models", connectionId: "gateway", expectedModelsDigest: (await inventory()).modelsDigest }) },
    async override(reasoning: import("@wanex/protocol").ModelReasoning | null) { return configure({ action: "configure-model", connectionId: "gateway", expectedModelsDigest: (await inventory()).modelsDigest, endpointId, overrides: reasoning === null ? null : { reasoning } }) },
    active: () => app.modelEndpoints.readActiveModelEndpoint(),
    async select(optionId: string | null) { const current = (await app.modelEndpoints.readActiveModelEndpoint())!; await app.modelEndpoints.setActiveModelEndpoint({ endpointId, reasoning: { optionId, expectedDigest: current.endpointDigest! } }) },
    async restart() { await app.close(); app = await startAssistantWebApp(options) },
    async close() { beforeResponse = undefined; onPut = undefined; await app.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(storeDir, { recursive: true, force: true }) }
  }
}

it("refreshes one inventory, retains manual reasoning and persists honest selection reset notices", async () => {
  const f = await fixture()
  try {
    const connection = (await f.app.providers.listProviders()).providers[0]!
    await f.select("high"); await f.refresh()
    expect((await f.active())?.reasoningOptionId).toBe("high")
    expect(f.writes).toBe(1)
    f.metadata = { supported_reasoning_efforts: ["low"] }
    await f.refresh()
    expect(await f.active()).toMatchObject({ reasoningNotice: { previousOptionId: "high", reason: "option_removed" } })
    expect((await f.active())?.reasoningOptionId).toBeUndefined()
    await f.restart()
    expect((await f.active())?.reasoningNotice?.previousOptionId).toBe("high")
    await f.select(null); expect((await f.active())?.reasoningNotice).toBeUndefined()
    await f.override({ kind: "openai-effort", options: [{ id: "high", value: "high" }] })
    await f.select("high"); f.metadata = { supported_reasoning_efforts: [] }; await f.refresh()
    expect((await f.active())?.reasoningOptionId).toBe("high")
    expect((await f.inventory()).models[0]?.providerReasoning).toBeNull()
    await f.override(null)
    expect((await f.active())?.model.reasoning).toBeUndefined()
    expect((await f.active())?.reasoningNotice?.reason).toBe("capability_removed")
    const before = await f.inventory(); f.fail = true
    await expect(f.refresh()).rejects.toThrow()
    expect(await f.inventory()).toEqual(before)
    const after = (await f.app.providers.listProviders()).providers[0]!
    expect(after.baseUrl).toBe(connection.baseUrl); expect(after.connectionId).toBe(connection.connectionId)
    expect(f.writes).toBe(1); expect(f.reads).toBe(5)
    await f.app.providers.removeProvider({ connectionId: "gateway" }); expect(f.values.size).toBe(0)
  } finally { await f.close() }
})

it("rejects a stale network refresh after a concurrent manual configuration change", async () => {
  const f = await fixture()
  let release!: () => void, entered!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve }), reached = new Promise<void>(resolve => { entered = resolve })
  try {
    f.beforeResponse = async () => { entered(); await waiting }
    const refreshing = f.refresh(); const rejected = expect(refreshing).rejects.toThrow()
    await reached
    await f.override({ kind: "openai-effort", options: [{ id: "high", value: "high" }] })
    release(); await rejected
    expect((await f.active())?.model.reasoning).toMatchObject({ source: "custom", options: [{ id: "high", value: "high" }] })
  } finally { release(); await f.close() }
})

it("rejects malformed catalog capability evidence instead of treating it as withdrawal", () => {
  const model = { id: "gpt-5.2", attachment: false, reasoning: true, tool_call: true, modalities: { input: ["text"], output: ["text"] }, limit: { context: 50000, output: 10000 } }
  for (const reasoning_options of [{ type: "effort" }, [null], ["high"]]) {
    expect(() => projectModelsDevCatalog({ openai: { id: "openai", models: { "gpt-5.2": { ...model, reasoning_options } } }, anthropic: { id: "anthropic", models: {} }, deepseek: { id: "deepseek", models: {} } }, "provider")).toThrow(/reasoning options/)
  }
})

it("rotates credentials without losing selection notices and rejects concurrent selection changes", async () => {
  const f = await fixture()
  const rotate = async (credential: string) => { const current = await f.inventory(); return f.configure({ action: "change-credential", connectionId: "gateway", credential, expectedModelsDigest: current.modelsDigest, expectedConnectionRevision: current.connectionRevision }) }
  try {
    await f.select("high")
    await f.override({ kind: "openai-effort", options: [{ id: "high", value: "low" }] })
    expect(await f.active()).toMatchObject({ reasoningNotice: { reason: "value_changed", previousOptionId: "high" } })
    expect((await f.active())?.reasoningOptionId).toBeUndefined()
    expect(await rotate("rotation-second")).toMatchObject({ credentialCleanupPending: false })
    expect([...f.values.values()]).toEqual(["rotation-second"])
    expect((await f.active())?.reasoningNotice?.reason).toBe("value_changed")
    await f.select("high")
    f.onPut = async () => { await f.select(null) }
    await expect(rotate("rotation-stale")).rejects.toThrow(/configuration changed/)
    f.onPut = undefined
    expect([...f.values.values()]).toEqual(["rotation-second"])
    expect((await f.active())?.reasoningOptionId).toBeUndefined()
    expect(await rotate("rotation-final")).toMatchObject({ credentialCleanupPending: false })
    await f.app.providers.removeProvider({ connectionId: "gateway" }); expect(f.values.size).toBe(0)
  } finally { await f.close() }
})
