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
    const request = { presetId: "openai-compatible" as const, baseUrl: "https://fixture.invalid/v1", conversationModelId: "private-alias" }
    const saved = await app.providers.saveProvider({ ...request, credential: "local-only-secret", conversationReasoning: { kind: "openai-effort", options: [{ id: "low", value: "low" }, { id: "high", value: "high" }] } })
    expect(saved.provider.endpoints[0]?.model.reasoning).toMatchObject({ kind: "openai-effort", source: "custom" })
    const edit = { ...request, connectionId: saved.provider.connectionId }
    const preserved = await app.providers.saveProvider(edit)
    expect(preserved.provider.endpoints[0]?.model.reasoning).toEqual(saved.provider.endpoints[0]?.model.reasoning)
    const automatic = await app.providers.saveProvider({ ...edit, conversationReasoning: "automatic" })
    expect(automatic.provider.endpoints[0]?.model.reasoning).toBeUndefined()
    const disabled = await app.providers.saveProvider({ ...edit, conversationReasoning: null })
    expect(disabled.provider.endpoints[0]?.model.reasoning).toEqual({ kind: "disabled", source: "custom", options: [] })
    await app.close(); app = await startAssistantWebApp(options)
    expect((await app.providers.listProviders()).providers[0]?.endpoints[0]?.model.reasoning).toEqual({ kind: "disabled", source: "custom", options: [] })
    const removed = await app.providers.removeProvider({ connectionId: saved.provider.connectionId })
    expect(removed.credentialCleanupPending).toBe(false); expect(values.size).toBe(0)
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }) }
})
