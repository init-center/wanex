import { seedProvider } from "./support/provider.js"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vite-plus/test"
import { InMemoryResolvedSecret, type SecretStorePort } from "@wanex/runtime/secrets"
import { startAssistantWebApp } from "../src/application/start.js"
import { browserAssets } from "./support/browser-assets.js"

it("production discovery uses stored credentials without saving, inference, or catalog mutation", async () => {
  const calls: { path: string; method: string; authorization?: string }[] = []
  const fixture = createServer((request, response) => {
    calls.push({ path: request.url ?? "", method: request.method ?? "",
      ...(request.headers.authorization === undefined ? {} : { authorization: request.headers.authorization }) })
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ data: [{ id: "discovered-not-selected", name: "Fixture Model" }] }))
  })
  await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve))
  const directory = await mkdtemp(join(tmpdir(), "wanex-model-discovery-"))
  const values = new Map<string, string>()
  let writes = 0
  let resolutions = 0
  const credentialStore: SecretStorePort = {
    scheme: "fixture-secret",
    async put({ ref, value }) { writes += 1; values.set(ref, value) },
    async delete(ref) { writes += 1; values.delete(ref) },
    async resolve(ref) {
      resolutions += 1
      const value = values.get(ref)
      if (value === undefined) throw new Error("Missing fixture credential")
      return new InMemoryResolvedSecret({ ref, provider: "fixture", value })
    }
  }
  let app: Awaited<ReturnType<typeof startAssistantWebApp>> | undefined
  try {
    app = await startAssistantWebApp({
      browserAssets, storage: { kind: "store-dir", storeDir: directory }, credentialStore,
      serviceBin: join(import.meta.dirname,
        `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`)
    })
    expect(app.providers.discoverModels).toBeTypeOf("function")
    const port = (fixture.address() as AddressInfo).port
    const baseUrl = `http://127.0.0.1:${port}/v1`
    const saved = await seedProvider(app, credentialStore, directory, {
      presetId: "openai-compatible", baseUrl, conversationModelId: "saved-current-model",
      credential: "local-only-secret", makeConversationActive: true
    })
    const configuration = app.configuration
    const readConfiguration = async () => await Promise.all(
      ["wanex-app.", "model.", "assistant-host."].map((prefix) =>
        configuration.listConfigEntries({ prefix, limit: 200 })
      )
    )
    const before = await readConfiguration()
    const beforeProviders = await app.providers.listProviders()
    const suggestions = app.modelCatalog.readConversationModelSuggestions()
    const beforeWrites = writes
    const beforeResolutions = resolutions
    const discovered = await app.providers.discoverModels!({
      presetId: "openai-compatible", baseUrl, connectionId: saved.provider.connectionId
    })
    expect(discovered).toEqual({ kind: "assistant-host.provider-model-list", source: "provider",
      models: [{ id: "discovered-not-selected", name: "Fixture Model" }] })
    expect(calls).toEqual([{ path: "/v1/models", method: "GET", authorization: "Bearer local-only-secret" }])
    expect(resolutions).toBe(beforeResolutions + 1)
    expect(writes).toBe(beforeWrites)
    expect(await readConfiguration()).toEqual(before)
    expect(await app.providers.listProviders()).toEqual(beforeProviders)
    expect(app.modelCatalog.readConversationModelSuggestions()).toEqual(suggestions)
    expect(JSON.stringify(discovered)).not.toMatch(/local-only-secret|fixture-secret|secretRef/)
  } finally {
    await app?.close()
    await new Promise<void>((resolve) => fixture.close(() => resolve()))
    await rm(directory, { recursive: true, force: true })
  }
})
