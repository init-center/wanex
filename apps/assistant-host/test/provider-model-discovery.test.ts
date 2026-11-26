import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, expect, it, vi } from "vite-plus/test"
import type { ModelEndpoint } from "@wanex/protocol"
import { InMemoryResolvedSecret } from "@wanex/runtime/secrets"
import type { ConfigEntryRecord } from "@wanex/storage"
import { LocalModelCatalogResolver, projectModelsDevCatalog } from "../src/provider/catalog/index.js"
import {
  createProviderModelDiscovery,
  PROVIDER_MODEL_DISCOVERY_MAX_BYTES,
  PROVIDER_MODEL_DISCOVERY_MAX_MODELS,
  PROVIDER_MODEL_DISCOVERY_MAX_PAGES,
  type ProviderModelDiscoveryFetch
} from "../src/provider/model-discovery.js"
import type { ProviderModelDiscoveryIdentityOwner } from "../src/provider/model-discovery-connection.js"
import {
  parseProviderModelDiscoveryRequest,
  PROVIDER_MODEL_BASE_URLS
} from "../src/provider/model-discovery-input.js"

describe("Host provider model discovery", () => {
  it("includes exactly supported image models without restoring retired or explicitly deprecated entries", async () => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response({ data: [
      { id: "gpt-image-1.5", purpose: "image-generation" }, { id: "gpt-image-1-mini", status: "deprecated" },
      { id: "dall-e-3" }, { id: "text-embedding-3-small" }, { id: "ordinary-chat" }
    ] }))
    const discover = createProviderModelDiscovery({ ...ownerFixture().owner, fetch, includeMedia: true })
    const result = await discover({ presetId: "openai", credential: "key" })
    expect(result.models.map(model => model.id)).toEqual(["gpt-image-1.5", "ordinary-chat"])
  })

  it("uses Google's authenticated native models API with bounded pagination and exact names", async () => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>()
      .mockResolvedValueOnce(response({ models: [{ name: "models/gemini-3.1-flash-image", displayName: "Gemini Image", supportedGenerationMethods: ["generateContent"] },
        { name: "models/embedding-only", supportedGenerationMethods: ["embedContent"] }], nextPageToken: "page-two" }))
      .mockResolvedValueOnce(response({ models: [{ name: "models/gemini-chat", supportedGenerationMethods: ["generateContent"] }] }))
    const result = await createProviderModelDiscovery({ ...ownerFixture().owner, fetch, includeMedia: true })({ presetId: "google", credential: "google-key" })
    expect(result.models).toEqual([{ id: "gemini-3.1-flash-image", name: "Gemini Image" }, { id: "gemini-chat" }])
    expect(fetch.mock.calls[0]![0]).toBe("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100")
    expect(fetch.mock.calls[1]![0]).toContain("pageToken=page-two")
    expect(fetch.mock.calls[0]![1].headers).toEqual({ accept: "application/json", "x-goog-api-key": "google-key" })
    expect(fetch.mock.calls.flatMap(([url]) => url).join()).not.toContain("google-key")
  })

  it("rejects repeated Google page tokens rather than returning a partial list", async () => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response({ models: [], nextPageToken: "repeated" }))
    await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({ presetId: "google", credential: "key" }))
      .rejects.toMatchObject({ code: "provider_model_discovery_malformed_response" })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it("filters official purpose and lifecycle evidence with no extra request or mutation", async () => {
    const fixture = ownerFixture()
    const before = [...fixture.entries.values()]
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response({ data: [
      { id: "text-embedding-3-small" }, { id: "gpt-image-1-mini" },
      { id: "omni-moderation-latest" }, { id: "gpt-realtime-2.1" },
      { id: "o3-mini" }, { id: "o4-mini-2025-04-16" },
      { id: "o3-deep-research-2025-06-26" }, { id: "o4-mini-deep-research" },
      { id: "opaque-embedding", family: "text-embedding" },
      { id: "opaque-image", modalities: { input: ["text"], output: ["image"] } },
      { id: "opaque-ranker", purpose: "reranking" },
      { id: "retired", status: "retired" },
      { id: "scheduled", shutdown_date: "2027-01-14" },
      { id: "ordinary-chat", name: "Chat without tools", tool_call: false },
      { id: "embedding-discussion", name: "Image research", family: "unknown-family" },
      { id: "unknown-new-model", shutdown_date: null },
      { id: "o3-mini-private-alias" }
    ] }))
    const result = await createProviderModelDiscovery({ ...fixture.owner, fetch })({
      presetId: "openai", connectionId: "saved-openai"
    })
    expect(result.models).toEqual([
      { id: "embedding-discussion", name: "Image research" },
      { id: "o3-mini-private-alias" },
      { id: "ordinary-chat", name: "Chat without tools" },
      { id: "unknown-new-model" }
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: "GET", redirect: "error" })
    expect(fetch.mock.calls[0]?.[1]).not.toHaveProperty("body")
    expect([...fixture.entries.values()]).toEqual(before)
    expect(fixture.secret.disposed).toBe(true)
  })

  it("keeps custom aliases even when identical to excluded official IDs", async () => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response({ data: [
      { id: "o3-mini" }, { id: "text-embedding-3-small" }, { id: "gpt-4.1-nano" },
      { id: "claude-sonnet-4-5" }, { id: "deepseek-chat" },
      { id: "private-embedding-conversation", tool_call: false },
      { id: "explicit-nonchat", purpose: "embedding" },
      { id: "explicit-retired", status: "deprecated" }
    ] }))
    const result = await createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
      presetId: "openai-compatible", baseUrl: "https://custom.example.test/v1"
    })
    expect(result.models.map((model) => model.id)).toEqual([
      "claude-sonnet-4-5", "deepseek-chat", "gpt-4.1-nano", "o3-mini",
      "private-embedding-conversation", "text-embedding-3-small"
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("uses current catalog metadata for discovered IDs without changing its descriptors", async () => {
    const candidateCatalog = new LocalModelCatalogResolver()
    const models = Object.fromEntries(["catalog-only-old", "ordinary-chat"].map((id) => [id, {
      id, attachment: false, reasoning: false, tool_call: false,
      modalities: { input: ["text"], output: ["text"] }, limit: { context: 8_000 },
      ...(id === "catalog-only-old" ? { status: "deprecated" } : {})
    }]))
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response({
      data: [{ id: "catalog-only-old" }, { id: "ordinary-chat" }]
    }))
    const discover = createProviderModelDiscovery({ ...ownerFixture().owner, fetch, candidateCatalog })
    candidateCatalog.replaceCache(projectModelsDevCatalog({
      openai: { id: "openai", models }, anthropic: { id: "anthropic", models: {} },
      deepseek: { id: "deepseek", models: {} }
    }, "provider"))
    const descriptor = candidateCatalog.resolveConversationModel("openai", "catalog-only-old")
    await expect(discover({ presetId: "openai", credential: "draft-secret" }))
      .resolves.toMatchObject({ models: [{ id: "ordinary-chat" }] })
    expect(candidateCatalog.resolveConversationModel("openai", "catalog-only-old")).toEqual(descriptor)
    expect(descriptor.catalog.source).toBe("provider")
  })

  it("does not let duplicate pages restore explicitly excluded candidates", async () => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>()
      .mockResolvedValueOnce(response({ data: [
        { id: "ambiguous" }, { id: "first", status: "deprecated" }
      ], has_more: true, last_id: "first" }))
      .mockResolvedValueOnce(response({ data: [
        { id: "ambiguous", purpose: "embedding" }, { id: "first" },
        { id: "claude-sonnet-4-5" }, { id: "ordinary-chat" }
      ], has_more: false }))
    const result = await createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
      presetId: "anthropic", credential: "draft-secret"
    })
    expect(result.models).toEqual([{ id: "ordinary-chat" }])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1]?.[0]).toContain("after_id=first")
  })

  it("still validates private names and counts excluded entries against the response limit", async () => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>()
      .mockResolvedValueOnce(response({ data: [{ id: "o3-mini", name: "draft-secret" }] }))
      .mockResolvedValueOnce(response({ data: Array.from(
        { length: PROVIDER_MODEL_DISCOVERY_MAX_MODELS + 1 },
        () => ({ id: "o3-mini", status: "deprecated" })
      ) }))
    const discover = createProviderModelDiscovery({ ...ownerFixture().owner, fetch })
    await expect(discover({ presetId: "openai", credential: "draft-secret" }))
      .rejects.toMatchObject({ code: "provider_model_discovery_malformed_response" })
    await expect(discover({ presetId: "openai", credential: "draft-secret" }))
      .rejects.toMatchObject({ code: "provider_model_discovery_model_limit_exceeded" })
  })

  it.each(["openai", "deepseek", "anthropic"] as const)(
    "uses only the fixed %s GET list API and provider auth headers", async (presetId) => {
      const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response({
        data: [{ id: "z-model", display_name: "Model Z", ignored: "no metadata" },
          { id: "a-model" }, { id: "z-model" }], has_more: false
      }))
      const fixture = ownerFixture()
      const discover = createProviderModelDiscovery({ ...fixture.owner, fetch })
      await expect(discover({ presetId, credential: "draft-secret" })).resolves.toEqual({
        kind: "assistant-host.provider-model-list", source: "provider",
        models: [{ id: "a-model" }, { id: "z-model",
          ...(presetId === "anthropic" ? { name: "Model Z" } : {}) }]
      })
      expect(fetch).toHaveBeenCalledTimes(1)
      const [url, init] = fetch.mock.calls[0]!
      expect(url).toBe(`${PROVIDER_MODEL_BASE_URLS[presetId]}/models${
        presetId === "anthropic" ? "?limit=100" : ""
      }`)
      expect(init).toMatchObject({ method: "GET", redirect: "error" })
      expect(init).not.toHaveProperty("body")
      expect(init.headers).toEqual(presetId === "anthropic" ? {
        accept: "application/json", "x-api-key": "draft-secret",
        "anthropic-version": "2023-06-01"
      } : { accept: "application/json", authorization: "Bearer draft-secret" })
      expect(fixture.resolve).not.toHaveBeenCalled()
    }
  )

  it("normalizes custom URLs and supports explicitly unauthenticated local lists", async () => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response({ data: [] }))
    const discover = createProviderModelDiscovery({ ...ownerFixture().owner, fetch })
    await expect(discover({
      presetId: "openai-compatible", baseUrl: "http://127.0.0.1:11434/v1///"
    })).resolves.toMatchObject({ models: [] })
    expect(fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:11434/v1/models")
    expect(fetch.mock.calls[0]?.[1].headers).toEqual({ accept: "application/json" })
  })

  it("reads and disposes only the exact stored connection credential without writes", async () => {
    const fixture = ownerFixture()
    const before = [...fixture.entries.values()]
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response({ data: [{
      id: "selected-only-by-user", features: ["reasoning"], secret: "ignored"
    }] }))
    const discover = createProviderModelDiscovery({ ...fixture.owner, fetch })
    const result = await discover({
      presetId: "openai", connectionId: "saved-openai", credential: "   "
    })
    expect(fixture.resolve).toHaveBeenCalledExactlyOnceWith("fixture:stored-ref", {
      signal: expect.any(AbortSignal)
    })
    expect(fixture.secret.disposed).toBe(true)
    expect(fetch.mock.calls[0]?.[1].headers.authorization).toBe("Bearer stored-secret")
    expect(JSON.stringify(result)).not.toMatch(/stored-secret|fixture:stored-ref|features|secret/)
    expect([...fixture.entries.values()]).toEqual(before)
    expect(new LocalModelCatalogResolver().resolveConversationModel(
      "openai", "selected-only-by-user"
    ).catalog.source).toBe("custom")
  })

  it("never resolves or persists an explicitly supplied transient credential", async () => {
    const fixture = ownerFixture()
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response({ data: [] }))
    const discover = createProviderModelDiscovery({ ...fixture.owner, fetch })
    await discover({ presetId: "openai", connectionId: "saved-openai", credential: "transient" })
    expect(fixture.resolve).not.toHaveBeenCalled()
    expect(fetch.mock.calls[0]?.[1].headers.authorization).toBe("Bearer transient")
  })

  it("does not borrow a credential from another connection when none was supplied", async () => {
    const fixture = ownerFixture()
    const fetch = vi.fn<ProviderModelDiscoveryFetch>()
    await expect(createProviderModelDiscovery({ ...fixture.owner, fetch })({ presetId: "openai" }))
      .rejects.toMatchObject({ code: "provider_model_discovery_credential_required" })
    expect(fixture.resolve).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("sanitizes credential resolution failures and never starts the request", async () => {
    const fixture = ownerFixture()
    fixture.resolve.mockRejectedValueOnce(new Error("fixture:stored-ref stored-secret https://private.test"))
    const fetch = vi.fn<ProviderModelDiscoveryFetch>()
    await expect(createProviderModelDiscovery({ ...fixture.owner, fetch })({
      presetId: "openai", connectionId: "saved-openai"
    })).rejects.toMatchObject({ code: "provider_model_discovery_credential_unavailable",
      message: "Provider credential could not be resolved" })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    { presetId: "deepseek", connectionId: "saved-openai" },
    { presetId: "openai", connectionId: "missing" },
    { presetId: "openai-compatible", connectionId: "saved-openai", baseUrl: "https://other.test/v1" }
  ] as const)("rejects a mismatched edit target before secret or HTTP lookup (%j)", async (input) => {
    const fixture = ownerFixture()
    const fetch = vi.fn<ProviderModelDiscoveryFetch>()
    const discover = createProviderModelDiscovery({ ...fixture.owner, fetch })
    await expect(discover(input)).rejects.toMatchObject({
      code: "provider_model_discovery_connection_mismatch"
    })
    expect(fixture.resolve).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("will not send a stored custom credential to an edited address", async () => {
    const fixture = ownerFixture("openai-compatible", "https://configured.test/v1")
    const fetch = vi.fn<ProviderModelDiscoveryFetch>()
    const discover = createProviderModelDiscovery({ ...fixture.owner, fetch })
    await expect(discover({
      presetId: "openai-compatible", connectionId: "saved-openai",
      baseUrl: "https://different.test/v1"
    })).rejects.toMatchObject({ code: "provider_model_discovery_connection_mismatch" })
    expect(fetch).not.toHaveBeenCalled()
    expect(fixture.resolve).not.toHaveBeenCalled()
  })

  it.each(["url", "ref", "provider", "revision", "recreate", "remove"] as const)(
    "fences %s changes while resolving the stored credential", async (change) => {
      const fixture = ownerFixture()
      fixture.resolve.mockImplementationOnce(async () => {
        fixture.change(change)
        return fixture.secret
      })
      const fetch = vi.fn<ProviderModelDiscoveryFetch>()
      const discover = createProviderModelDiscovery({ ...fixture.owner, fetch })
      await expect(discover({ presetId: "openai", connectionId: "saved-openai" }))
        .rejects.toMatchObject({ code: "provider_model_discovery_connection_changed" })
      expect(fetch).not.toHaveBeenCalled()
      expect(fixture.secret.disposed).toBe(true)
    }
  )

  it("fences an endpoint rewrite with the same value during the response", async () => {
    const fixture = ownerFixture()
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => {
      fixture.change("revision")
      return response({ data: [{ id: "old-identity-result" }] })
    })
    const discover = createProviderModelDiscovery({ ...fixture.owner, fetch })
    await expect(discover({
      presetId: "openai", connectionId: "saved-openai", credential: "draft"
    })).rejects.toMatchObject({ code: "provider_model_discovery_connection_changed" })
  })

  it("fences a connection change during streamed body reading", async () => {
    const fixture = ownerFixture()
    const fetch: ProviderModelDiscoveryFetch = async () => new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          fixture.change("revision")
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ data: [{ id: "old-result" }] })))
          controller.close()
        }
      }, { highWaterMark: 0 })
    )
    await expect(createProviderModelDiscovery({ ...fixture.owner, fetch })({
      presetId: "openai", connectionId: "saved-openai", credential: "draft"
    })).rejects.toMatchObject({ code: "provider_model_discovery_connection_changed" })
  })

  it("paginates Anthropic with validated cursors and deduplicates", async () => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>()
      .mockResolvedValueOnce(response({
        data: [{ id: "claude-a", display_name: "Claude A" }],
        has_more: true, last_id: "claude-a"
      }))
      .mockResolvedValueOnce(response({
        data: [{ id: "claude-a" }, { id: "claude-b" }], has_more: false
      }))
    const discover = createProviderModelDiscovery({ ...ownerFixture().owner, fetch })
    await expect(discover({ presetId: "anthropic", credential: "draft" }))
      .resolves.toMatchObject({ models: [
        { id: "claude-a", name: "Claude A" }, { id: "claude-b" }
      ] })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://api.anthropic.com/v1/models?limit=100",
      "https://api.anthropic.com/v1/models?limit=100&after_id=claude-a"
    ])
  })

  it.each([
    { data: [], has_more: true, last_id: "not-an-item" },
    { data: [{ id: "claude-a" }], has_more: true, last_id: "https://attacker.test?secret=1" },
    { data: [{ id: "claude-a" }], has_more: "yes", last_id: "claude-a" },
    { data: [{ id: "claude-a" }] }
  ])("rejects malformed Anthropic pagination (%j)", async (body) => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response(body))
    await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
      presetId: "anthropic", credential: "draft"
    })).rejects.toMatchObject({ code: "provider_model_discovery_malformed_response" })
  })

  it("rejects repeated cursors and bounds total pages", async () => {
    const repeated = vi.fn<ProviderModelDiscoveryFetch>(async () => response({
      data: [{ id: "claude-a" }], has_more: true, last_id: "claude-a"
    }))
    await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch: repeated })({
      presetId: "anthropic", credential: "draft"
    })).rejects.toMatchObject({ code: "provider_model_discovery_malformed_response" })
    expect(repeated).toHaveBeenCalledTimes(2)
    let page = 0
    const endless = vi.fn<ProviderModelDiscoveryFetch>(async () => {
      const id = `claude-${page++}`
      return response({ data: [{ id }], has_more: true, last_id: id })
    })
    await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch: endless })({
      presetId: "anthropic", credential: "draft"
    })).rejects.toMatchObject({ code: "provider_model_discovery_page_limit_exceeded" })
    expect(endless).toHaveBeenCalledTimes(PROVIDER_MODEL_DISCOVERY_MAX_PAGES)
  })

  it("does not return partial candidates when a later page fails", async () => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>()
      .mockResolvedValueOnce(response({ data: [{ id: "claude-a" }], has_more: true, last_id: "claude-a" }))
      .mockResolvedValueOnce(new Response("private upstream failure", { status: 429 }))
    await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
      presetId: "anthropic", credential: "draft"
    })).rejects.toMatchObject({ code: "provider_model_discovery_unexpected_status" })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    [], {}, { data: null }, { data: [null] }, { data: [{ id: 42 }] },
    { data: [{ id: "" }] }, { data: [{ id: " model " }] },
    { data: [{ id: "x".repeat(257) }] }, { data: [{ id: "bad\nmodel" }] },
    { data: [{ id: "a", name: "bad\nname" }] },
    { data: [{ id: "a", name: "x".repeat(257) }] },
    { data: [{ id: "draft-secret" }] },
    { data: [{ id: "a", name: "contains draft-secret value" }] },
    { data: [{ id: "a" }], has_more: true }
  ])("rejects malformed or private model candidates (%j)", async (body) => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => response(body))
    await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
      presetId: "openai", credential: "draft-secret"
    })).rejects.toMatchObject({ code: "provider_model_discovery_malformed_response" })
  })

  it.each(["credential", "secretRef"] as const)(
    "rejects %s embedded in an otherwise valid model ID without exposing it", async (field) => {
      const privateValue = field === "credential" ? "stored-secret" : "fixture:stored-ref"
      for (const id of [
        `prefix-${privateValue}`, `${privateValue}-suffix`, `prefix-${privateValue}-suffix`
      ]) {
        const fixture = ownerFixture()
        const fetch: ProviderModelDiscoveryFetch = async () => response({ data: [{ id }] })
        await expect(createProviderModelDiscovery({ ...fixture.owner, fetch })({
          presetId: "openai", connectionId: "saved-openai"
        })).rejects.toMatchObject({ code: "provider_model_discovery_malformed_response",
          message: "Provider model response is invalid" })
        expect(fixture.secret.disposed).toBe(true)
      }
    }
  )

  it("rejects an explicitly supplied draft credential embedded in a model ID", async () => {
    const fetch: ProviderModelDiscoveryFetch = async () => response({
      data: [{ id: "prefix-draft-secret-suffix" }]
    })
    await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
      presetId: "openai", credential: "draft-secret"
    })).rejects.toMatchObject({ code: "provider_model_discovery_malformed_response",
      message: "Provider model response is invalid" })
  })

  it.each(["bad json", "", new Uint8Array([0xff])])("rejects invalid JSON/UTF-8 (%j)", async (body) => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async () => new Response(body))
    await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
      presetId: "openai", credential: "draft"
    })).rejects.toMatchObject({ code: "provider_model_discovery_malformed_response" })
  })

  it("bounds declared and streamed bytes and model counts", async () => {
    for (const responseFactory of [
      () => new Response("{}", { headers: { "content-length": `${PROVIDER_MODEL_DISCOVERY_MAX_BYTES + 1}` } }),
      () => new Response("x".repeat(PROVIDER_MODEL_DISCOVERY_MAX_BYTES + 1))
    ]) {
      await expect(createProviderModelDiscovery({
        ...ownerFixture().owner, fetch: async () => responseFactory()
      })({ presetId: "openai", credential: "draft" }))
        .rejects.toMatchObject({ code: "provider_model_discovery_response_too_large" })
    }
    await expect(createProviderModelDiscovery({
      ...ownerFixture().owner, fetch: async () => response({
        data: Array.from({ length: PROVIDER_MODEL_DISCOVERY_MAX_MODELS + 1 }, () => ({ id: "duplicate" }))
      })
    })({ presetId: "openai", credential: "draft" }))
      .rejects.toMatchObject({ code: "provider_model_discovery_model_limit_exceeded" })
  })

  it("accepts the exact model-count and model-ID bounds", async () => {
    const id = "x".repeat(256)
    const fetch: ProviderModelDiscoveryFetch = async () => response({
      data: [{ id }, ...Array.from({ length: PROVIDER_MODEL_DISCOVERY_MAX_MODELS - 1 },
        (_, index) => ({ id: `model-${index}` }))]
    })
    const result = await createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
      presetId: "openai", credential: "draft"
    })
    expect(result.models).toHaveLength(PROVIDER_MODEL_DISCOVERY_MAX_MODELS)
    expect(result.models).toContainEqual({ id })
  })

  it("bounds body/entry counts cumulatively across pages", async () => {
    for (const kind of ["bytes", "models"] as const) {
      let page = 0
      const fetch: ProviderModelDiscoveryFetch = async () => {
        const id = `claude-${page++}`
        return response({
          data: kind === "bytes" ? [{ id }] : Array.from({ length: 100 }, () => ({ id })),
          ignored: kind === "bytes" ? "x".repeat(600_000) : "",
          has_more: true, last_id: id
        })
      }
      await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
        presetId: "anthropic", credential: "draft"
      })).rejects.toMatchObject({ code: kind === "bytes"
        ? "provider_model_discovery_response_too_large"
        : "provider_model_discovery_model_limit_exceeded" })
    }
  })

  it("returns only safe semantic failures, without upstream URLs/bodies/errors", async () => {
    for (const fetch of [
      async () => { throw new Error("draft-secret https://private.test fixture:stored-ref") },
      async () => new Response("draft-secret https://private.test", { status: 401 })
    ]) {
      try {
        await createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
          presetId: "openai", credential: "draft-secret"
        })
        expect.fail("Expected discovery failure")
      } catch (error) {
        expect(String(error)).not.toMatch(/draft-secret|https:|fixture:/)
        expect(error).toHaveProperty("code")
      }
    }
  })

  it.each([
    [401, "provider_model_discovery_authentication_failed"],
    [403, "provider_model_discovery_authentication_failed"],
    [404, "provider_model_discovery_unsupported"],
    [405, "provider_model_discovery_unsupported"],
    [429, "provider_model_discovery_unexpected_status"],
    [500, "provider_model_discovery_unexpected_status"]
  ] as const)("maps upstream %i to a safe semantic error", async (status, code) => {
    const cancel = vi.fn()
    const pull = vi.fn()
    const fetch: ProviderModelDiscoveryFetch = async () => new Response(
      new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 }), { status }
    )
    await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch })({
      presetId: "openai", credential: "draft-secret"
    })).rejects.toMatchObject({ code, statusCode: 502 })
    expect(pull).not.toHaveBeenCalled()
    expect(cancel).toHaveBeenCalled()
  })

  it("never follows real HTTP redirects or forwards credentials to the redirect target", async () => {
    const calls: string[] = []
    const server = createServer((request, res) => {
      calls.push(request.url ?? "")
      res.writeHead(302, { location: "/credential-target" })
      res.end()
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    try {
      const port = (server.address() as AddressInfo).port
      await expect(createProviderModelDiscovery(ownerFixture().owner)({
        presetId: "openai-compatible", baseUrl: `http://127.0.0.1:${port}/v1`,
        credential: "draft-secret"
      })).rejects.toMatchObject({ code: "provider_model_discovery_transport_failed" })
      expect(calls).toEqual(["/v1/models"])
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it("times out an uncooperative fetch and a stalled response stream", async () => {
    for (const fetch of [
      async () => await new Promise<Response>(() => {}),
      async () => new Response(new ReadableStream<Uint8Array>({ start() {} }))
    ]) {
      await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch, timeoutMs: 5 })({
        presetId: "openai", credential: "draft"
      })).rejects.toMatchObject({ code: "provider_model_discovery_timeout" })
    }
  })

  it("cancels a stalled body when the overall deadline expires", async () => {
    const cancel = vi.fn()
    const fetch: ProviderModelDiscoveryFetch = async () => new Response(
      new ReadableStream<Uint8Array>({ cancel })
    )
    await expect(createProviderModelDiscovery({ ...ownerFixture().owner, fetch, timeoutMs: 5 })({
      presetId: "openai", credential: "draft"
    })).rejects.toMatchObject({ code: "provider_model_discovery_timeout" })
    expect(cancel).toHaveBeenCalled()
  })

  it("disposes a late secret resolution after timeout without starting HTTP", async () => {
    const fixture = ownerFixture()
    let release!: (value: InMemoryResolvedSecret) => void
    fixture.resolve.mockImplementationOnce(async () => await new Promise((resolve) => { release = resolve }))
    const fetch = vi.fn<ProviderModelDiscoveryFetch>()
    const discover = createProviderModelDiscovery({ ...fixture.owner, fetch, timeoutMs: 5 })
    await expect(discover({ presetId: "openai", connectionId: "saved-openai" }))
      .rejects.toMatchObject({ code: "provider_model_discovery_timeout" })
    release(fixture.secret)
    await vi.waitFor(() => expect(fixture.secret.disposed).toBe(true))
    expect(fetch).not.toHaveBeenCalled()
  })

  it("does not cache results across connection, URL or credential identity", async () => {
    const fetch = vi.fn<ProviderModelDiscoveryFetch>(async (_url, init) => response({
      data: [{ id: init.headers.authorization === "Bearer first-credential" ? "first-model" : "second-model" }]
    }))
    const discover = createProviderModelDiscovery({ ...ownerFixture().owner, fetch })
    expect((await discover({ presetId: "openai", credential: "first-credential" })).models)
      .toEqual([{ id: "first-model" }])
    expect((await discover({ presetId: "openai", credential: "second-credential" })).models)
      .toEqual([{ id: "second-model" }])
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    null, {}, { presetId: "unknown" }, { presetId: "openai", baseUrl: "https://override.test" },
    { presetId: "openai", secretRef: "fixture:injected" },
    { presetId: "openai", credential: "a\nb" },
    { presetId: "openai", credential: "x".repeat(16_385) },
    { presetId: "openai", connectionId: "x".repeat(257) },
    ...["file:///tmp/models", "http://remote.test/v1", "https://user:key@remote.test", "https://remote.test?token=key"].map(
      (baseUrl) => ({ presetId: "openai-compatible", baseUrl })
    )
  ])("rejects unbounded, unknown or unsafe request fields", (input) => {
    expect(() => parseProviderModelDiscoveryRequest(input)).toThrowError(
      expect.objectContaining({ code: "invalid_provider_model_discovery" })
    )
  })
})

function response(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })
}

function ownerFixture(providerId = "openai", baseUrl = "https://api.openai.com/v1") {
  const endpoint: ModelEndpoint = {
    id: "saved-endpoint",
    connection: { id: "saved-openai", providerId, baseUrl, secretRef: "fixture:stored-ref" },
    protocol: { id: "openai-chat-completions" },
    model: new LocalModelCatalogResolver().resolveConversationModel("openai", "fixture-model")
  }
  const connectionKey = "wanex-app.providerConnections"
  const entries = new Map<string, ConfigEntryRecord>([[connectionKey, {
    key: connectionKey, value: { version: 1, connections: [{ ...endpoint.connection }] }, revision: 1, updatedAt: 1
  }]])
  const secret = new InMemoryResolvedSecret({ ref: "fixture:stored-ref", provider: "fixture", value: "stored-secret" })
  const resolve = vi.fn<ProviderModelDiscoveryIdentityOwner["secretResolver"]["resolve"]>(async () => secret)
  const owner: ProviderModelDiscoveryIdentityOwner = {
    storage: { async getConfigEntry(key) { return entries.get(key) ?? null } },
    secretResolver: { resolve }
  }
  const change = (kind: "url" | "ref" | "provider" | "revision" | "recreate" | "remove") => {
    if (kind === "remove") { entries.clear(); return }
    const updated = { ...endpoint, connection: { ...endpoint.connection,
      ...(kind === "url" ? { baseUrl: "https://changed.test/v1" } : {}),
      ...(kind === "ref" ? { secretRef: "fixture:changed" } : {}),
      ...(kind === "provider" ? { providerId: "deepseek" } : {})
    } }
    entries.set(connectionKey, {
      key: connectionKey, value: { version: 1, connections: [{ ...updated.connection }] },
      revision: kind === "recreate" ? 1 : 2, updatedAt: 2
    })
  }
  return { owner, entries, secret, resolve, change }
}
