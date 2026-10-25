import { describe, expect, it, vi } from "vite-plus/test"
import type { JsonValue } from "@wanex/protocol"
import {
  createLocalModelCatalogService,
  LocalModelCatalogResolver,
  modelCatalogContentDigest,
  modelCatalogToJson,
  parseLocalModelCatalog,
  projectModelsDevCatalog
} from "../src/provider/catalog/index.js"
import type { LocalModelCatalog } from "../src/provider/catalog/types.js"

describe("Host conversation candidate governance", () => {
  it("retains purpose and lifecycle evidence without changing admitted descriptors", () => {
    const source = payload([
      { id: "opaque-vector", family: "text-embedding" },
      { id: "opaque-image", family: "gpt-image" },
      { id: "opaque-ranker", purpose: "reranking" },
      { id: "old-chat", status: "deprecated" },
      { id: "closed-chat", status: "shutdown" },
      { id: "scheduled-chat", shutdown_date: "2027-01-14" },
      { id: "ordinary-chat", tool_call: false },
      { id: "chat-about-embeddings", name: "Deprecated image embedding", family: "gpt" },
      { id: "unknown-family", family: "future-family", status: "preview" }
    ])
    const catalog = projectModelsDevCatalog(source, "provider")
    expect(catalog.providers.openai["opaque-vector"]?.candidate)
      .toEqual({ purpose: "non-conversation" })
    expect(catalog.providers.openai["old-chat"]?.candidate)
      .toEqual({ lifecycle: "deprecated" })
    expect(catalog.providers.openai["closed-chat"]?.candidate)
      .toEqual({ lifecycle: "retired" })
    const restored = parseLocalModelCatalog(modelCatalogToJson(catalog))
    expect(restored).toEqual(catalog)
    const resolver = new LocalModelCatalogResolver()
    resolver.replaceCache(restored)
    const descriptors = Object.keys(restored.providers.openai).map((id) =>
      resolver.resolveConversationModel("openai", id)
    )
    expect(resolver.listConversationModelIds("openai"))
      .toEqual(["chat-about-embeddings", "ordinary-chat", "unknown-family"])
    expect(Object.keys(restored.providers.openai).map((id) =>
      resolver.resolveConversationModel("openai", id)
    )).toEqual(descriptors)
    expect(descriptors.every((descriptor) => descriptor.catalog.source === "provider"))
      .toBe(true)
    expect(descriptors.every((descriptor) => !Object.hasOwn(descriptor, "candidate")))
      .toBe(true)
    expect(resolver.resolveConversationModel("openai", "ordinary-chat").features).toEqual([])
  })

  it("filters official evidence in old metadata-free caches without rewriting them", async () => {
    const original = projectModelsDevCatalog(payload([
      { id: "text-embedding-3-small" }, { id: "gpt-image-1-mini" },
      { id: "o3-mini" }, { id: "o4-mini-2025-04-16" },
      { id: "o3-deep-research" }, { id: "o4-mini-deep-research-2025-06-26" },
      { id: "ordinary-chat" }
    ]), "provider")
    const persisted = modelCatalogToJson(original)
    const storage = { getConfig: vi.fn(async () => persisted), putConfig: vi.fn() }
    const fetch = vi.fn(() => { throw new Error("offline") })
    const service = await createLocalModelCatalogService({ storage, fetch })
    expect(service.readConversationModelSuggestions().providers.openai).toEqual(["ordinary-chat"])
    expect(service.resolver.resolveConversationModel("openai", "o3-mini"))
      .toMatchObject({ id: "o3-mini", features: [], catalog: { source: "provider", revision: original.revision } })
    expect(storage.putConfig).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(modelCatalogToJson(original)).toEqual(persisted)
    await expect(service.refresh()).resolves.toMatchObject({ code: "transport_failed" })
    expect(service.readConversationModelSuggestions().providers.openai).toEqual(["ordinary-chat"])
    expect(storage.putConfig).not.toHaveBeenCalled()
  })

  it("does not resurrect bundled suggestions after a sparse or empty validated refresh", () => {
    const resolver = new LocalModelCatalogResolver()
    const descriptor = resolver.resolveConversationModel("openai", "gpt-5.2")
    const { reasoning: _reasoning, ...withoutReasoning } = descriptor
    resolver.replaceCache(projectModelsDevCatalog(payload([{ id: "one-new-chat" }]), "provider"))
    expect(resolver.listConversationModelIds("openai")).toEqual(["one-new-chat"])
    expect(resolver.resolveConversationModel("openai", "gpt-5.2")).toEqual(withoutReasoning)
    resolver.replaceCache(projectModelsDevCatalog(payload([]), "provider"))
    expect(resolver.listConversationModelIds("openai")).toEqual([])
    expect(resolver.resolveConversationModel("openai", "gpt-5.2")).toEqual(withoutReasoning)
    resolver.replaceCache(undefined)
    expect(resolver.resolveConversationModel("openai", "gpt-5.2")).toEqual(descriptor)
    expect(resolver.listConversationModelIds("openai")).toContain("gpt-5.2")
  })

  it("does not let metadata-free old cache override bundled exclusion evidence", () => {
    const bundled = projectModelsDevCatalog(payload([
      { id: "opaque-vector", family: "text-embedding" }
    ]), "builtin")
    const cached = projectModelsDevCatalog(payload([{ id: "opaque-vector" }]), "provider")
    const resolver = new LocalModelCatalogResolver(bundled)
    resolver.replaceCache(cached)
    const descriptor = resolver.resolveConversationModel("openai", "opaque-vector")
    expect(resolver.listConversationModelIds("openai")).toEqual([])
    expect(resolver.isConversationModelCandidate("openai", "opaque-vector")).toBe(false)
    expect(resolver.resolveConversationModel("openai", "opaque-vector")).toEqual(descriptor)
    expect(descriptor.catalog).toMatchObject({ source: "provider", revision: cached.revision })
  })

  it("uses bundled exclusions offline and still resolves every original bundled entry", async () => {
    const storage = { getConfig: vi.fn(async () => null), putConfig: vi.fn() }
    const fetch = vi.fn()
    const service = await createLocalModelCatalogService({ storage, fetch })
    const suggestions = service.readConversationModelSuggestions().providers
    for (const id of ["text-embedding-3-small", "text-embedding-3-large", "text-embedding-ada-002",
      "o3-mini", "o4-mini", "o3-deep-research", "o4-mini-deep-research",
      "gpt-4o", "gpt-5.1", "gpt-5.2-chat-latest", "gpt-realtime-2.1"]) {
      expect(suggestions.openai).not.toContain(id)
      expect(service.resolver.resolveConversationModel("openai", id).catalog.source).toBe("builtin")
    }
    expect(suggestions.anthropic).not.toContain("claude-opus-4-1")
    expect(suggestions.anthropic).not.toContain("claude-sonnet-4-5")
    expect(suggestions.deepseek).not.toContain("deepseek-chat")
    expect(suggestions.deepseek).not.toContain("deepseek-reasoner")
    expect(fetch).not.toHaveBeenCalled()
    expect(storage.putConfig).not.toHaveBeenCalled()
  })

  it.each([
    {}, { purpose: "chat" }, { lifecycle: "active" },
    { purpose: "non-conversation", baseUrl: "https://untrusted.test" }
  ])("rejects malformed cached candidate metadata (%j)", (candidate) => {
    const catalog = projectModelsDevCatalog(payload([{ id: "chat" }]), "provider")
    const providers = { ...catalog.providers, openai: {
      chat: { ...catalog.providers.openai.chat!, candidate }
    } } as LocalModelCatalog["providers"]
    const forged = { ...catalog, providers, revision: `sha256:${modelCatalogContentDigest(providers)}` }
    expect(() => parseLocalModelCatalog(forged as unknown as JsonValue)).toThrow(/candidate/)
  })

  it("hashes candidate evidence and ignores unrecognized metadata without leaking it", () => {
    const plain = projectModelsDevCatalog(payload([{ id: "chat" }]), "provider")
    const excluded = projectModelsDevCatalog(payload([{ id: "chat", status: "deprecated" }]), "provider")
    expect(plain.revision).not.toBe(excluded.revision)
    expect(projectModelsDevCatalog(payload([{
      id: "chat", purpose: { secret: "credential-value" }, status: "credential-value",
      shutdown_date: "2026-02-30", family: "credential-value"
    }]), "provider")).toEqual(plain)
    const forged = { ...excluded, revision: plain.revision }
    expect(() => parseLocalModelCatalog(modelCatalogToJson(forged))).toThrow(/revision/)
  })
})

function payload(entries: readonly (Record<string, unknown> & { readonly id: string })[]) {
  return {
    openai: { id: "openai", models: Object.fromEntries(entries.map((entry) => [entry.id, {
      attachment: false, reasoning: false, tool_call: false,
      modalities: { input: ["text"], output: ["text"] }, limit: { context: 8_000 }, ...entry
    }])) },
    anthropic: { id: "anthropic", models: {} },
    deepseek: { id: "deepseek", models: {} }
  }
}
