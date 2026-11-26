import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vite-plus/test"
import { InMemoryResolvedSecret, type SecretStorePort } from "@wanex/runtime/secrets"
import { startAssistantWebApp } from "../src/application/start.js"
import { browserAssets } from "./support/browser-assets.js"

it("persists an explicit custom declaration, supports clearing it and never infers capability from a model ID", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wanex-reasoning-provider-"))
  const values = new Map<string, string>()
  const credentialStore: SecretStorePort = {
    scheme: "fixture-secret", async put({ ref, value }) { values.set(ref, value) }, async delete(ref) { values.delete(ref) },
    async resolve(ref) { const value = values.get(ref); if (value === undefined) throw new Error("missing fixture credential"); return new InMemoryResolvedSecret({ ref, provider: "fixture", value }) }
  }
  const options = { browserAssets, storage: { kind: "store-dir" as const, storeDir: directory }, credentialStore,
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") }
  let app = await startAssistantWebApp(options)
  try {
    await app.providers.configureConnection!({ action: "connect", connectionId: "custom", presetId: "openai-compatible", baseUrl: "http://127.0.0.1:1/v1", credential: "local-only-secret" })
    const inventory = () => app.providers.readModelInventory!("custom")
    await app.providers.configureConnection!({ action: "add-model", connectionId: "custom", expectedModelsDigest: (await inventory()).modelsDigest, modelId: "private-alias" })
    const endpointId = (await inventory()).models[0]!.endpointId
    const configure = async (overrides: import("@wanex/app").WanexAppModelOverrides | null) => app.providers.configureConnection!({ action: "configure-model", connectionId: "custom", expectedModelsDigest: (await inventory()).modelsDigest, endpointId, overrides })
    const endpoint = () => app.modelEndpoints.readModelEndpoint({ endpointId })
    await configure({ reasoning: { kind: "openai-effort", options: [{ id: "low", value: "low" }, { id: "high", value: "high" }] } })
    expect((await endpoint())?.model.reasoning).toMatchObject({ kind: "openai-effort", source: "custom" })
    await app.providers.configureConnection!({ action: "configure-model", connectionId: "custom", expectedModelsDigest: (await inventory()).modelsDigest, endpointId, enabled: true })
    expect((await endpoint())?.model.reasoning?.options).toHaveLength(2)
    await configure(null); expect((await endpoint())?.model.reasoning).toBeUndefined()
    await configure({ reasoning: { kind: "disabled", options: [] } })
    expect((await endpoint())?.model.reasoning).toEqual({ kind: "disabled", source: "custom", options: [] })
    await app.close(); app = await startAssistantWebApp(options)
    expect((await app.providers.listProviders()).providers[0]?.endpoints[0]?.model.reasoning).toEqual({ kind: "disabled", source: "custom", options: [] })
    const removed = await app.providers.removeProvider({ connectionId: "custom" })
    expect(removed.credentialCleanupPending).toBe(false); expect(values.size).toBe(0)
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }) }
})
