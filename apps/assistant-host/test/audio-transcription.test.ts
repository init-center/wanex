import { describe, expect, it, vi } from "vite-plus/test"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import type { JsonValue, ModelEndpoint, ProviderConnection } from "@wanex/protocol"
import type { SecretResolverPort, SecretStorePort } from "@wanex/runtime/secrets"
import {
  LocalAudioTranscriptionError,
  createLocalAudioTranscriptionPort,
} from "../src/provider/audio-transcription.js"
import { createWebNodeRequestHandler } from "../src/web-host/index.js"

const AUDIO_BYTES = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81])

function createMockSecretStore(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial))
  const secretStore: SecretStorePort = {
    scheme: "keychain",
    put: vi.fn(async ({ ref, value }: { ref: string; value: string }) => {
      store.set(ref, value)
    }),
    delete: vi.fn(async (ref: string) => {
      store.delete(ref)
    }),
    resolve: vi.fn(async (ref: string) => {
      const value = store.get(ref)
      if (value === undefined) throw new Error(`missing secret ${ref}`)
      let disposed = false
      return {
        ref,
        provider: "mock",
        get disposed() {
          return disposed
        },
        reveal: () => value,
        dispose: vi.fn(() => {
          disposed = true
        }),
        toJSON: () => ({ ref, provider: "mock" }),
      }
    }),
  } as unknown as SecretStorePort
  return { store, secretStore, secretResolver: secretStore as SecretResolverPort }
}

function createMockConfigStorage() {
  const entries = new Map<string, { value: JsonValue; revision: number }>()
  return {
    entries,
    storage: {
      getConfigEntry: vi.fn(async (key: string) => {
        const found = entries.get(key)
        return found === undefined ? null : { key, value: found.value, revision: found.revision, updatedAt: 1 }
      }),
      compareAndApplyConfigMutations: vi.fn(
        async (mutation: {
          conditions: readonly { key: string; expectedRevision: number | null }[]
          puts: readonly { key: string; value: JsonValue }[]
          deletes: readonly string[]
        }) => {
          for (const cond of mutation.conditions) {
            const current = entries.get(cond.key)?.revision ?? null
            if (current !== cond.expectedRevision) return { kind: "conflict" as const, conflicts: [] }
          }
          for (const put of mutation.puts) {
            const prev = entries.get(put.key)?.revision ?? 0
            entries.set(put.key, { value: put.value, revision: prev + 1 })
          }
          for (const del of mutation.deletes) {
            entries.delete(del)
          }
          return { kind: "applied" as const, entries: [] }
        }
      ),
    },
  }
}

function createMockShell(options: {
  readonly endpoints?: readonly ModelEndpoint[]
  readonly connections?: readonly ProviderConnection[]
}) {
  return {
    modelEndpoints: {
      listModelEndpoints: vi.fn(async () => ({
        endpoints: options.endpoints ?? [],
      })),
      listProviderConnections: vi.fn(async () => options.connections ?? []),
    },
  } as unknown as Parameters<typeof createLocalAudioTranscriptionPort>[0]["shell"]
}

describe("Phase 2069-R: provider-agnostic audio transcription port", () => {
  it("supports native Google Gemini audio transcription automatically when a Gemini connection is configured", async () => {
    const connection: ProviderConnection = {
      id: "conn-google",
      providerId: "google",
      baseUrl: "https://generativelanguage.googleapis.com",
      secretRef: "keychain://wanex/google",
    }
    const endpoint: ModelEndpoint = {
      id: "ep-gemini",
      connection,
      protocol: { id: "google-gemini" } as unknown as ModelEndpoint["protocol"],
      model: {
        id: "gemini-2.5-flash",
        operations: ["conversation"],
        inputModalities: ["text", "audio"],
        outputModalities: ["text"],
        features: [],
      } as unknown as ModelEndpoint["model"],
    }

    let capturedUrl = ""
    let capturedKey = ""
    let capturedBody: Record<string, unknown> | undefined
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input)
      capturedKey = new Headers(init?.headers).get("x-goog-api-key") ?? ""
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "  深圳今天天气怎么样？  " }] } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    })

    const { secretResolver } = createMockSecretStore({
      "keychain://wanex/google": "AIza-test-key",
    })
    const port = createLocalAudioTranscriptionPort({
      shell: createMockShell({ endpoints: [endpoint], connections: [connection] }),
      secretResolver,
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    const config = await port.readConfig()
    expect(config.readiness).toEqual({
      ready: true,
      source: "auto_google",
      protocol: "gemini",
      providerLabel: "Google Gemini",
      modelId: "gemini-2.5-flash",
    })

    const result = await port.transcribeAudio({
      content: AUDIO_BYTES,
      mediaType: "audio/webm;codecs=opus",
      language: "zh-CN",
    })
    expect(capturedUrl).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    )
    expect(capturedKey).toBe("AIza-test-key")
    expect(JSON.stringify(capturedBody)).toContain(Buffer.from(AUDIO_BYTES).toString("base64"))
    expect(result).toEqual({
      kind: "assistant-host.audio-transcribed",
      text: "深圳今天天气怎么样？",
      modelId: "gemini-2.5-flash",
      providerId: "google",
    })
  })

  it("persists decoupled custom STT settings in SQLite + keychain, honors custom model IDs (SiliconFlow), and protects secrets across origin changes", async () => {
    const { store, secretStore, secretResolver } = createMockSecretStore()
    const { storage } = createMockConfigStorage()
    let capturedUrl = ""
    let capturedAuth = ""
    let capturedModel = ""

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input)
      capturedAuth = new Headers(init?.headers).get("authorization") ?? ""
      const form = init?.body as FormData
      capturedModel = String(form.get("model") ?? "")
      return new Response(JSON.stringify({ text: "硅基流动免费语音识别" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })

    // Chat user only has DeepSeek configured — auto mode reports not ready!
    const deepseekOnly: ProviderConnection = {
      id: "conn-deepseek",
      providerId: "deepseek",
      baseUrl: "https://api.deepseek.com",
      secretRef: "keychain://wanex/deepseek",
    }
    const port = createLocalAudioTranscriptionPort({
      shell: createMockShell({ connections: [deepseekOnly] }),
      secretResolver,
      storage,
      credentialStore: secretStore,
      createCredentialRef: (rev) => `keychain://wanex/voice/${rev}`,
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    expect((await port.readConfig()).readiness).toEqual({
      ready: false,
      source: "none",
      reason: "no_transcription_provider",
    })

    // Save SiliconFlow custom STT config with SenseVoiceSmall + standalone key.
    const saved = await port.saveConfig({
      mode: "custom",
      protocol: "openai-compatible",
      baseUrl: "https://api.siliconflow.cn/v1/",
      modelId: "FunAudioLLM/SenseVoiceSmall",
      credential: "sk-sf-secret",
    })
    expect(saved.config).toEqual({
      mode: "custom",
      protocol: "openai-compatible",
      baseUrl: "https://api.siliconflow.cn/v1",
      modelId: "FunAudioLLM/SenseVoiceSmall",
      credentialConfigured: true,
    })
    expect(saved.readiness).toEqual({
      ready: true,
      source: "custom",
      protocol: "openai-compatible",
      providerLabel: "api.siliconflow.cn",
      modelId: "FunAudioLLM/SenseVoiceSmall",
    })
    expect(store.size).toBe(1)

    const transcribed = await port.transcribeAudio({
      content: AUDIO_BYTES,
      mediaType: "audio/webm",
      language: "zh-CN",
    })
    expect(capturedUrl).toBe("https://api.siliconflow.cn/v1/audio/transcriptions")
    expect(capturedAuth).toBe("Bearer sk-sf-secret")
    expect(capturedModel).toBe("FunAudioLLM/SenseVoiceSmall")
    expect(transcribed.text).toBe("硅基流动免费语音识别")

    // Changing origin to localhost retires the old SiliconFlow secret and works credential-free!
    const localSaved = await port.saveConfig({
      mode: "custom",
      protocol: "openai-compatible",
      baseUrl: "http://127.0.0.1:8000/v1",
      modelId: "whisper-local",
    })
    expect(localSaved.config.credentialConfigured).toBe(false)
    expect(localSaved.readiness.ready).toBe(true)
    expect(store.size).toBe(0)
  })

  it("rejects empty audio, unsupported formats, oversized audio, and missing providers cleanly", async () => {
    const { secretResolver } = createMockSecretStore()
    const port = createLocalAudioTranscriptionPort({
      shell: createMockShell({ connections: [] }),
      secretResolver,
      maxBytes: 4,
    })

    await expect(
      port.transcribeAudio({ content: new Uint8Array(), mediaType: "audio/webm" })
    ).rejects.toMatchObject({ code: "invalid_audio", statusCode: 400 })

    await expect(
      port.transcribeAudio({ content: AUDIO_BYTES, mediaType: "audio/webm" })
    ).rejects.toMatchObject({ code: "audio_too_large", statusCode: 413 })

    const normalPort = createLocalAudioTranscriptionPort({
      shell: createMockShell({ connections: [] }),
      secretResolver,
    })

    await expect(
      normalPort.transcribeAudio({ content: AUDIO_BYTES, mediaType: "image/png" })
    ).rejects.toMatchObject({ code: "invalid_audio", statusCode: 400 })

    await expect(
      normalPort.transcribeAudio({ content: AUDIO_BYTES, mediaType: "audio/webm" })
    ).rejects.toMatchObject({ code: "no_transcription_provider", statusCode: 412 })
  })

  it("uses current late-2026 default transcription models (gpt-transcribe for OpenAI, gemini-3.5-transcribe for Gemini)", async () => {
    const { secretResolver } = createMockSecretStore({
      "keychain://wanex/openai": "sk-openai",
      "keychain://wanex/google": "AIza-google",
    })
    const openaiPort = createLocalAudioTranscriptionPort({
      shell: createMockShell({
        connections: [
          {
            id: "conn-openai",
            providerId: "openai",
            baseUrl: "https://api.openai.com/v1",
            secretRef: "keychain://wanex/openai",
          },
        ],
      }),
      secretResolver,
    })
    expect((await openaiPort.readConfig()).readiness).toMatchObject({
      ready: true,
      source: "auto_openai",
      modelId: "gpt-transcribe",
    })

    let capturedBody: { contents?: Array<{ parts?: Array<Record<string, unknown>> }> } | undefined
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body)) as typeof capturedBody
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "hello" }] } }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    })
    const googlePort = createLocalAudioTranscriptionPort({
      shell: createMockShell({
        connections: [
          {
            id: "conn-google",
            providerId: "google",
            baseUrl: "https://generativelanguage.googleapis.com",
            secretRef: "keychain://wanex/google",
          },
        ],
      }),
      secretResolver,
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })
    expect((await googlePort.readConfig()).readiness).toMatchObject({
      ready: true,
      source: "auto_google",
      modelId: "gemini-3.5-transcribe",
    })
    await googlePort.transcribeAudio({ content: AUDIO_BYTES, mediaType: "audio/webm" })
    expect(capturedBody?.contents?.[0]?.parts).toHaveLength(1)
    expect(capturedBody?.contents?.[0]?.parts?.[0]).toHaveProperty("inline_data")
  })
})

describe("Phase 2069-R: web-host audio transcription GET/PUT/POST routes", () => {
  it("enforces hostSessionToken across GET, PUT, and POST and serves microphone=(self)", async () => {
    const readConfig = vi.fn(async () => ({
      config: { mode: "auto" as const, credentialConfigured: false },
      readiness: { ready: false, source: "none" as const, reason: "no_transcription_provider" as const },
    }))
    const saveConfig = vi.fn(async (req) => ({
      config: {
        mode: req.mode,
        protocol: req.protocol,
        baseUrl: req.baseUrl,
        modelId: req.modelId,
        credentialConfigured: Boolean(req.credential),
      },
      readiness: {
        ready: true,
        source: "custom" as const,
        protocol: req.protocol,
        providerLabel: "api.siliconflow.cn",
        modelId: req.modelId,
      },
    }))
    const transcribeAudio = vi.fn(async (req) => ({
      kind: "assistant-host.audio-transcribed" as const,
      text: `transcribed ${req.content.byteLength} bytes`,
      modelId: "FunAudioLLM/SenseVoiceSmall",
      providerId: "openai-compatible",
    }))

    const handler = createWebNodeRequestHandler({
      controller: {
        snapshot: () => ({ kind: "web.snapshot" }),
        refresh: async () => ({ kind: "web.snapshot" }),
        reconcileEvents: async () => ({ kind: "web.snapshot" }),
        dispatchAction: async () => ({ ok: true }),
      } as never,
      surfaceEvents: {
        readSurfaceEvents: async () => ({ kind: "assistant.events", events: [], cursor: 0 }),
        subscribeSurfaceEvents: () => () => {},
      } as never,
      attachments: { uploadAttachment: vi.fn() } as never,
      resourceDeliveries: { close: vi.fn() } as never,
      audioTranscription: { readConfig, saveConfig, transcribeAudio },
      browserAssets: {
        clientScript: "console.log('client');",
        stylesheet: "body{}",
        diagramScript: "console.log('diagram');",
      },
    })

    const server = createServer(handler)
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    try {
      const port = (server.address() as AddressInfo).port
      const baseUrl = `http://127.0.0.1:${port}`

      const page = await fetch(`${baseUrl}/`)
      expect(page.headers.get("permissions-policy")).toBe(
        "camera=(), microphone=(self), geolocation=()"
      )
      const html = await page.text()
      const token = html.match(/data-host-session-token="([^"]+)"/)![1]!
      const routePath = html.match(/data-audio-transcription-path="([^"]+)"/)![1]!

      // Missing session token rejected on GET, PUT, POST.
      expect((await fetch(`${baseUrl}${routePath}`)).status).toBe(403)
      expect((await fetch(`${baseUrl}${routePath}`, { method: "PUT", body: "{}" })).status).toBe(403)
      expect((await fetch(`${baseUrl}${routePath}`, { method: "POST", body: AUDIO_BYTES })).status).toBe(403)

      // Authorized GET returns config & readiness.
      const got = await fetch(`${baseUrl}${routePath}`, {
        headers: { "x-wanex-host-session": token },
      })
      expect(got.status).toBe(200)
      await expect(got.json()).resolves.toMatchObject({
        ok: true,
        kind: "web.audio-transcription-config",
        readiness: { ready: false },
      })

      // Authorized PUT saves custom config.
      const saved = await fetch(`${baseUrl}${routePath}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-wanex-host-session": token,
        },
        body: JSON.stringify({
          mode: "custom",
          protocol: "openai-compatible",
          baseUrl: "https://api.siliconflow.cn/v1",
          modelId: "FunAudioLLM/SenseVoiceSmall",
          credential: "sk-sf",
        }),
      })
      expect(saved.status).toBe(200)
      await expect(saved.json()).resolves.toMatchObject({
        ok: true,
        readiness: { ready: true, modelId: "FunAudioLLM/SenseVoiceSmall" },
      })

      // Authorized POST transcribes audio.
      const ok = await fetch(`${baseUrl}${routePath}`, {
        method: "POST",
        headers: {
          "content-type": "audio/webm",
          "x-wanex-host-session": token,
          "x-wanex-audio-language": "zh-CN",
        },
        body: AUDIO_BYTES,
      })
      expect(ok.status).toBe(200)
      await expect(ok.json()).resolves.toEqual({
        ok: true,
        kind: "web.audio-transcribed",
        text: `transcribed ${AUDIO_BYTES.byteLength} bytes`,
        modelId: "FunAudioLLM/SenseVoiceSmall",
        providerId: "openai-compatible",
      })

      // Structured port error maps to status code & error code.
      transcribeAudio.mockRejectedValueOnce(
        new LocalAudioTranscriptionError(412, "no_transcription_provider", "No provider")
      )
      const missing = await fetch(`${baseUrl}${routePath}`, {
        method: "POST",
        headers: {
          "content-type": "audio/webm",
          "x-wanex-host-session": token,
        },
        body: AUDIO_BYTES,
      })
      expect(missing.status).toBe(412)
      await expect(missing.json()).resolves.toMatchObject({
        ok: false,
        kind: "web.audio-transcription-error",
        error: { code: "no_transcription_provider", message: "No provider" },
      })
    } finally {
      handler.closeActiveStreams()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
