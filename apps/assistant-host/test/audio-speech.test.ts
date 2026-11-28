import { describe, expect, it, vi } from "vite-plus/test"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import type { JsonValue, ProviderConnection } from "@wanex/protocol"
import type { SecretResolverPort, SecretStorePort } from "@wanex/runtime/secrets"
import {
  LocalAudioSpeechError,
  createLocalAudioSpeechPort,
} from "../src/provider/audio-speech.js"
import { createWebNodeRequestHandler } from "../src/web-host/index.js"
import { createLocalMobileAccessPort } from "../src/web-host/mobile-access.js"

const FAKE_MP3_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00])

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

function createMockShell(connections: readonly ProviderConnection[] = []) {
  return {
    modelEndpoints: {
      listModelEndpoints: vi.fn(async () => ({ endpoints: [] })),
      listProviderConnections: vi.fn(async () => connections),
    },
  } as unknown as Parameters<typeof createLocalAudioSpeechPort>[0]["shell"]
}

describe("Phase 2084: decoupled audio speech (TTS) port", () => {
  it("defaults to zero-config browser speech mode and rejects host synthesis until host mode is active", async () => {
    const { secretResolver } = createMockSecretStore()
    const port = createLocalAudioSpeechPort({
      shell: createMockShell([]),
      secretResolver,
    })

    const initial = await port.readConfig()
    expect(initial.config).toEqual({
      mode: "browser",
      speed: 1,
      autoSpeakAfterVoiceInput: false,
      credentialConfigured: false,
    })
    expect(initial.readiness).toEqual({
      ready: true,
      engine: "browser",
      source: "browser",
    })

    await expect(port.synthesizeSpeech({ text: "Hello" })).rejects.toMatchObject({
      code: "browser_mode_active",
      statusCode: 412,
    })
  })

  it("saves custom SiliconFlow/local TTS settings in SQLite + keychain, synthesizes bounded MP3, and retires credentials on origin change", async () => {
    const { store, secretStore, secretResolver } = createMockSecretStore()
    const { storage } = createMockConfigStorage()
    let capturedUrl = ""
    let capturedAuth = ""
    let capturedBody: Record<string, unknown> | undefined

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input)
      capturedAuth = new Headers(init?.headers).get("authorization") ?? ""
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>
      return new Response(FAKE_MP3_BYTES, {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      })
    })

    const port = createLocalAudioSpeechPort({
      shell: createMockShell([]),
      secretResolver,
      storage,
      credentialStore: secretStore,
      createCredentialRef: (rev) => `keychain://wanex/voice-speech/${rev}`,
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    const saved = await port.saveConfig({
      mode: "custom",
      baseUrl: "https://api.siliconflow.cn/v1/",
      modelId: "FunAudioLLM/CosyVoice2-0.5B",
      voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
      speed: 1.25,
      autoSpeakAfterVoiceInput: true,
      credential: "sk-tts-secret",
    })
    expect(saved.config).toEqual({
      mode: "custom",
      baseUrl: "https://api.siliconflow.cn/v1",
      modelId: "FunAudioLLM/CosyVoice2-0.5B",
      voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
      speed: 1.25,
      autoSpeakAfterVoiceInput: true,
      credentialConfigured: true,
    })
    expect(saved.readiness).toEqual({
      ready: true,
      engine: "host",
      source: "custom",
      providerLabel: "api.siliconflow.cn",
      modelId: "FunAudioLLM/CosyVoice2-0.5B",
      voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
    })
    expect(store.size).toBe(1)

    const audio = await port.synthesizeSpeech({ text: "你好，我是 Wanex。" })
    expect(capturedUrl).toBe("https://api.siliconflow.cn/v1/audio/speech")
    expect(capturedAuth).toBe("Bearer sk-tts-secret")
    expect(capturedBody).toEqual({
      model: "FunAudioLLM/CosyVoice2-0.5B",
      input: "你好，我是 Wanex。",
      voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
      response_format: "mp3",
      speed: 1.25,
    })
    expect(audio.mediaType).toBe("audio/mpeg")
    expect(Array.from(audio.content)).toEqual(Array.from(FAKE_MP3_BYTES))

    // Changing origin to local loopback clears previous remote secret and stays ready without a key.
    const localSaved = await port.saveConfig({
      mode: "custom",
      baseUrl: "http://127.0.0.1:8880/v1",
      modelId: "kokoro",
      voice: "af_bella",
    })
    expect(localSaved.config.credentialConfigured).toBe(false)
    expect(localSaved.readiness.ready).toBe(true)
    expect(store.size).toBe(0)
  })

  it("enforces bounded text length, audio byte limits, and rejects non-audio upstream MIME", async () => {
    const { secretResolver } = createMockSecretStore({ "keychain://wanex/openai": "sk-oai" })
    const { storage } = createMockConfigStorage()
    const openaiConn: ProviderConnection = {
      id: "conn-openai",
      providerId: "openai",
      baseUrl: "https://api.openai.com/v1",
      secretRef: "keychain://wanex/openai",
    }

    const badMimeFetch = vi.fn(async () => new Response("<html>err</html>", { status: 200, headers: { "content-type": "text/html" } }))
    const port = createLocalAudioSpeechPort({
      shell: createMockShell([openaiConn]),
      secretResolver,
      storage,
      maxTextChars: 10,
      maxAudioBytes: 4,
      fetch: badMimeFetch as unknown as typeof globalThis.fetch,
    })
    await port.saveConfig({ mode: "auto" })

    await expect(port.synthesizeSpeech({ text: "   " })).rejects.toMatchObject({ code: "invalid_text", statusCode: 400 })
    await expect(port.synthesizeSpeech({ text: "01234567890" })).rejects.toMatchObject({ code: "text_too_long", statusCode: 413 })
    await expect(port.synthesizeSpeech({ text: "hello" })).rejects.toMatchObject({ code: "provider_failed", statusCode: 502 })

    const oversizeFetch = vi.fn(async () => new Response(FAKE_MP3_BYTES, { status: 200, headers: { "content-type": "audio/mpeg" } }))
    const sizePort = createLocalAudioSpeechPort({
      shell: createMockShell([openaiConn]),
      secretResolver,
      storage,
      maxAudioBytes: 4,
      fetch: oversizeFetch as unknown as typeof globalThis.fetch,
    })
    await expect(sizePort.synthesizeSpeech({ text: "hello" })).rejects.toMatchObject({ code: "provider_failed", statusCode: 502 })
  })
})

describe("Phase 2084: web-host & mobile least-privilege audio speech routes", () => {
  it("enforces hostSessionToken across GET/PUT/POST on local web host and blocks PUT on Mobile LAN", async () => {
    const readConfig = vi.fn(async () => ({
      config: { mode: "auto" as const, speed: 1, autoSpeakAfterVoiceInput: false, credentialConfigured: false },
      readiness: { ready: true, engine: "host" as const, source: "auto_openai" as const, providerLabel: "OpenAI", modelId: "gpt-4o-mini-tts", voice: "alloy" },
    }))
    const saveConfig = vi.fn(async (req) => ({
      config: {
        mode: req.mode,
        ...(req.baseUrl ? { baseUrl: req.baseUrl } : {}),
        ...(req.modelId ? { modelId: req.modelId } : {}),
        ...(req.voice ? { voice: req.voice } : {}),
        speed: req.speed ?? 1,
        autoSpeakAfterVoiceInput: req.autoSpeakAfterVoiceInput === true,
        credentialConfigured: Boolean(req.credential),
      },
      readiness: { ready: true, engine: "host" as const, source: "custom" as const, providerLabel: "api.openai.com", modelId: req.modelId ?? "gpt-4o-mini-tts", voice: req.voice ?? "alloy" },
    }))
    const synthesizeSpeech = vi.fn(async () => ({
      kind: "assistant-host.audio-synthesized" as const,
      content: FAKE_MP3_BYTES,
      mediaType: "audio/mpeg",
      modelId: "gpt-4o-mini-tts",
      providerId: "openai",
    }))

    const audioSpeech = { readConfig, saveConfig, synthesizeSpeech }
    const browserAssets = {
      clientScript: "console.log('client');",
      stylesheet: "body{}",
      diagramScript: "console.log('diagram');",
    }
    const controller = {
      snapshot: () => ({ kind: "web.snapshot" }),
      refresh: async () => ({ kind: "web.snapshot" }),
      reconcileEvents: async () => ({ kind: "web.snapshot" }),
      dispatchAction: async () => ({ ok: true }),
    } as never
    const surfaceEvents = {
      readSurfaceEvents: async () => ({ kind: "assistant.events", events: [], cursor: 0 }),
      subscribeSurfaceEvents: () => () => {},
    } as never

    // 1. Local trusted host allows GET, PUT, POST with session token.
    const handler = createWebNodeRequestHandler({
      controller,
      surfaceEvents,
      attachments: { uploadAttachment: vi.fn() } as never,
      resourceDeliveries: { close: vi.fn() } as never,
      audioSpeech,
      browserAssets,
    })
    const server = createServer(handler)
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    try {
      const port = (server.address() as AddressInfo).port
      const baseUrl = `http://127.0.0.1:${port}`
      const html = await (await fetch(`${baseUrl}/`)).text()
      const token = html.match(/data-host-session-token="([^"]+)"/)![1]!
      const routePath = html.match(/data-audio-speech-path="([^"]+)"/)![1]!

      expect((await fetch(`${baseUrl}${routePath}`)).status).toBe(403)
      expect((await fetch(`${baseUrl}${routePath}`, { method: "PUT", body: "{}" })).status).toBe(403)
      expect((await fetch(`${baseUrl}${routePath}`, { method: "POST", body: "{}" })).status).toBe(403)

      const got = await fetch(`${baseUrl}${routePath}`, { headers: { "x-wanex-host-session": token } })
      expect(got.status).toBe(200)
      await expect(got.json()).resolves.toMatchObject({ ok: true, kind: "web.audio-speech-config" })

      const saved = await fetch(`${baseUrl}${routePath}`, {
        method: "PUT",
        headers: { "content-type": "application/json", "x-wanex-host-session": token },
        body: JSON.stringify({ mode: "custom", baseUrl: "https://api.openai.com/v1", modelId: "gpt-4o-mini-tts", voice: "nova", speed: 1.25 }),
      })
      expect(saved.status).toBe(200)

      const audioRes = await fetch(`${baseUrl}${routePath}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-wanex-host-session": token },
        body: JSON.stringify({ text: "Hello from Wanex" }),
      })
      expect(audioRes.status).toBe(200)
      expect(audioRes.headers.get("content-type")).toBe("audio/mpeg")
      expect(audioRes.headers.get("cache-control")).toBe("no-store")
      expect(Array.from(new Uint8Array(await audioRes.arrayBuffer()))).toEqual(Array.from(FAKE_MP3_BYTES))

      synthesizeSpeech.mockRejectedValueOnce(new LocalAudioSpeechError(412, "no_speech_provider", "Not configured"))
      const missing = await fetch(`${baseUrl}${routePath}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-wanex-host-session": token },
        body: JSON.stringify({ text: "Hello" }),
      })
      expect(missing.status).toBe(412)
      await expect(missing.json()).resolves.toMatchObject({
        ok: false,
        kind: "web.audio-speech-error",
        error: { code: "no_speech_provider", message: "Not configured" },
      })

      const oversized = await fetch(`${baseUrl}${routePath}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-wanex-host-session": token },
        body: JSON.stringify({ text: "x".repeat(200_000) }),
      })
      expect(oversized.status).toBe(413)
      await expect(oversized.json()).resolves.toMatchObject({
        ok: false,
        kind: "web.audio-speech-error",
        error: { code: "request_body_too_large" },
      })
    } finally {
      handler.closeActiveStreams()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }

    // 2. Mobile LAN host allows GET & POST after pairing, and rejects PUT with 403 mobile_admin_forbidden.
    const { storage } = createMockConfigStorage()
    const mobile = createLocalMobileAccessPort({
      controller,
      surfaceEvents,
      attachments: { uploadAttachment: vi.fn() } as never,
      resourceDeliveries: { close: vi.fn() } as never,
      audioSpeech,
      storage,
      browserAssets,
      bindHostname: "127.0.0.1",
      defaultPort: 0,
      discoverLanAddresses: () => [{ interfaceName: "en0", address: "127.0.0.1" }],
    })
    try {
      const state = await mobile.setEnabled(true)
      const baseUrl = state.urls[0]!
      const challenge = await mobile.createPairing()
      const paired = await fetch(`${baseUrl}/wanex/mobile/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: challenge.code, deviceName: "iPhone" }),
      })
      expect(paired.status).toBe(200)
      const cookies = paired.headers.getSetCookie().map((c) => c.split(";", 1)[0]).join("; ")
      const page = await fetch(`${baseUrl}/`, { headers: { cookie: cookies } })
      const html = await page.text()
      const csrf = html.match(/data-host-session-token="([^"]+)"/)![1]!
      const speechPath = html.match(/data-audio-speech-path="([^"]+)"/)![1]!

      const mobGet = await fetch(`${baseUrl}${speechPath}`, {
        headers: { cookie: cookies, "x-wanex-host-session": csrf },
      })
      expect(mobGet.status).toBe(200)

      const mobPost = await fetch(`${baseUrl}${speechPath}`, {
        method: "POST",
        headers: { cookie: cookies, "content-type": "application/json", "x-wanex-host-session": csrf },
        body: JSON.stringify({ text: "Mobile hands-free reply" }),
      })
      expect(mobPost.status).toBe(200)
      expect(mobPost.headers.get("content-type")).toBe("audio/mpeg")

      const mobPut = await fetch(`${baseUrl}${speechPath}`, {
        method: "PUT",
        headers: { cookie: cookies, "content-type": "application/json", "x-wanex-host-session": csrf },
        body: JSON.stringify({ mode: "custom", baseUrl: "https://evil.example", modelId: "tts-1" }),
      })
      expect(mobPut.status).toBe(403)
      await expect(mobPut.json()).resolves.toMatchObject({ ok: false, error: { code: "mobile_admin_forbidden" } })
    } finally {
      await mobile.close()
    }
  })
})
