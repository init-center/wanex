import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vite-plus/test"
import { startAssistantWebApp, type AssistantWebApp } from "../src/index.js"
import { browserAssets } from "./support/browser-assets.js"
import { InMemoryResolvedSecret, type SecretResolveContext, type SecretStorePort } from "@wanex/runtime/secrets"

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`
)
const apps: AssistantWebApp[] = []
const tempDirs: string[] = []

afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.close()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  }
})

describe("unified media provider management", () => {
  it("includes media connections in unified settings without making them conversation endpoints", async () => {
    const storeDir = await mkdtemp(join(tmpdir(), "wanex-media-provider-route-"))
    tempDirs.push(storeDir)
    const app = await startAssistantWebApp({
      browserAssets,
      storage: { kind: "store-dir", storeDir },
      serviceBin,
      credentialStore: new TestSecretStore(),
      web: { hostname: "127.0.0.1" }
    })
    apps.push(app)
    const token = await readHostSessionToken(app.url)
    const headers = {
      "content-type": "application/json",
      "x-wanex-host-session": token
    }

    const retired = await fetch(`${app.url}/wanex/assistant/media-providers`, { method: "POST", headers, body: JSON.stringify({ presetId: "gemini-image", modelId: "gemini-2.5-flash-image", credential: "test-gemini-key" }) })
    expect(retired.status).toBe(404)
    const send = async (body: unknown) => {
      const response = await fetch(`${app.url}/wanex/assistant/providers`, { method: "POST", headers, body: JSON.stringify(body) })
      expect(response.status).toBe(200)
      return response.json()
    }
    await send({ action: "connect", connectionId: "media", presetId: "openai-compatible", baseUrl: "http://127.0.0.1:1/v1", credential: "test-image-key" })
    let inventory = await app.providers.readModelInventory!("media")
    await send({ action: "add-model", connectionId: "media", expectedModelsDigest: inventory.modelsDigest, modelId: "image-only", operation: "image.generate", imageProtocol: "openai-images" })
    inventory = await app.providers.readModelInventory!("media")
    const endpointId = inventory.models[0]!.endpointId
    const selected = await send({ action: "select-purpose", purpose: "image-generation", endpointId, expectedEndpointId: null })
    expect(selected).toMatchObject({ providers: { purposes: { "image-generation": endpointId }, providers: [{ connectionId: "media", endpoints: [{ protocol: { id: "openai-images" }, model: { operations: ["image.generate"] } }] }] } })
    expect(await app.modelEndpoints.readActiveModelEndpoint()).toBeNull()
    const removed = await fetch(`${app.url}/wanex/assistant/providers`, { method: "DELETE", headers, body: JSON.stringify({ connectionId: "media" }) })
    expect(removed.status).toBe(200)
    expect((await app.providers.listProviders()).providers).toEqual([])

  })
})

class TestSecretStore implements SecretStorePort {
  readonly scheme = "test-secret"
  async put(_request: { readonly ref: string; readonly value: string }): Promise<void> {}
  async delete(_ref: string): Promise<void> {}
  async resolve(ref: string, _context?: SecretResolveContext): Promise<InMemoryResolvedSecret> {
    return new InMemoryResolvedSecret({ ref, provider: this.scheme, value: "test-gemini-key" })
  }
}

async function readHostSessionToken(url: string): Promise<string> {
  const html = await (await fetch(url)).text()
  const match = /data-host-session-token="([^"]+)"/.exec(html)
  if (match?.[1] === undefined) throw new Error("host session token was not rendered")
  return match[1]
}
