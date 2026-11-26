import { randomUUID } from "node:crypto"
import type { Shell } from "@wanex/assistant"
import type { JsonValue, ProviderConnection } from "@wanex/protocol"
import type { SecretResolverPort, SecretStorePort } from "@wanex/runtime/secrets"
import type { CoreStore } from "@wanex/storage"

export const MAX_AUDIO_SPEECH_TEXT_CHARS = 4_096
export const MAX_AUDIO_SPEECH_BYTES = 10 * 1024 * 1024
export const DEFAULT_OPENAI_SPEECH_BASE_URL = "https://api.openai.com/v1"
export const DEFAULT_OPENAI_SPEECH_MODEL_ID = "gpt-4o-mini-tts"
export const DEFAULT_COMPATIBLE_SPEECH_MODEL_ID = "tts-1"
export const DEFAULT_SPEECH_VOICE = "alloy"
export const VOICE_SPEECH_CONFIG_KEY = "assistant.voice_speech.config.v1"
const DEFAULT_TIMEOUT_MS = 60_000

const ALLOWED_AUDIO_MEDIA_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/opus",
  "audio/aac",
  "audio/flac",
  "audio/webm",
  "audio/mp4",
])

export type AudioSpeechMode = "browser" | "auto" | "custom"

export type LocalAudioSpeechErrorCode =
  | "invalid_text"
  | "text_too_long"
  | "invalid_configuration"
  | "browser_mode_active"
  | "no_speech_provider"
  | "missing_credential"
  | "provider_failed"

export class LocalAudioSpeechError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: LocalAudioSpeechErrorCode,
    message: string
  ) {
    super(message)
    this.name = "LocalAudioSpeechError"
  }
}

export interface AudioSpeechConfigView {
  readonly mode: AudioSpeechMode
  readonly baseUrl?: string
  readonly modelId?: string
  readonly voice?: string
  readonly speed: number
  readonly autoSpeakAfterVoiceInput: boolean
  readonly credentialConfigured: boolean
}

export interface AudioSpeechReadiness {
  readonly ready: boolean
  readonly engine: "browser" | "host"
  readonly source: "browser" | "custom" | "auto_openai" | "auto_openai_compatible" | "none"
  readonly providerLabel?: string
  readonly modelId?: string
  readonly voice?: string
  readonly reason?: "no_speech_provider" | "missing_credential" | "invalid_configuration"
}

export interface AudioSpeechConfigSnapshot {
  readonly config: AudioSpeechConfigView
  readonly readiness: AudioSpeechReadiness
}

export interface SaveAudioSpeechConfigRequest {
  readonly mode: AudioSpeechMode
  readonly baseUrl?: string
  readonly modelId?: string
  readonly voice?: string
  readonly speed?: number
  readonly autoSpeakAfterVoiceInput?: boolean
  readonly credential?: string
  readonly clearCredential?: boolean
}

export interface LocalAudioSpeechRequest {
  readonly text: string
  readonly voice?: string
  readonly speed?: number
}

export interface LocalAudioSpeechResult {
  readonly kind: "assistant-host.audio-synthesized"
  readonly content: Uint8Array
  readonly mediaType: string
  readonly modelId: string
  readonly providerId: string
}

export interface LocalAudioSpeechPort {
  readConfig(): Promise<AudioSpeechConfigSnapshot>
  saveConfig(request: SaveAudioSpeechConfigRequest): Promise<AudioSpeechConfigSnapshot>
  synthesizeSpeech(request: LocalAudioSpeechRequest): Promise<LocalAudioSpeechResult>
}

interface StoredVoiceSpeechConfig {
  readonly mode: AudioSpeechMode
  readonly baseUrl?: string
  readonly modelId?: string
  readonly voice?: string
  readonly speed: number
  readonly autoSpeakAfterVoiceInput: boolean
  readonly secretRef?: string
}

interface ResolvedSpeechTarget {
  readonly source: "custom" | "auto_openai" | "auto_openai_compatible"
  readonly providerId: string
  readonly providerLabel: string
  readonly modelId: string
  readonly voice: string
  readonly baseUrl: string
  readonly secretRef?: string
  readonly requiresCredential: boolean
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  if (lower === "localhost" || lower === "::1" || lower === "[::1]") return true
  const parts = lower.split(".")
  return (
    parts.length === 4 &&
    parts[0] === "127" &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  )
}

function normalizeHttpBaseUrl(raw: string | undefined, fallback?: string): string | undefined {
  const candidate = (raw ?? fallback ?? "").trim()
  if (candidate.length === 0 || candidate.length > 2_048) return undefined
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return undefined
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined
  if (parsed.username.length > 0 || parsed.password.length > 0) return undefined
  return candidate.replace(/\/+$/, "")
}

function urlOrigin(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    return new URL(raw).origin
  } catch {
    return undefined
  }
}

function normalizeIdentifier(raw: string | undefined, maxLen = 200): string | undefined {
  const value = raw?.trim()
  if (!value || value.length > maxLen || /[\x00-\x1f\x7f]/.test(value)) return undefined
  return value
}

function normalizeSpeed(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 1
  const clamped = Math.min(2, Math.max(0.5, raw))
  return Math.round(clamped * 100) / 100
}

function parseStoredConfig(value: JsonValue | undefined): StoredVoiceSpeechConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { mode: "browser", speed: 1, autoSpeakAfterVoiceInput: false }
  }
  const rec = value as Record<string, unknown>
  const mode: AudioSpeechMode =
    rec.mode === "auto" || rec.mode === "custom" || rec.mode === "browser"
      ? rec.mode
      : "browser"
  const baseUrl = typeof rec.baseUrl === "string" ? normalizeHttpBaseUrl(rec.baseUrl) : undefined
  const modelId = typeof rec.modelId === "string" ? normalizeIdentifier(rec.modelId, 200) : undefined
  const voice = typeof rec.voice === "string" ? normalizeIdentifier(rec.voice, 160) : undefined
  const speed = normalizeSpeed(rec.speed)
  const autoSpeakAfterVoiceInput = rec.autoSpeakAfterVoiceInput === true
  const secretRef =
    typeof rec.secretRef === "string" && rec.secretRef.trim().length > 0
      ? rec.secretRef.trim()
      : undefined
  return {
    mode,
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(modelId === undefined ? {} : { modelId }),
    ...(voice === undefined ? {} : { voice }),
    speed,
    autoSpeakAfterVoiceInput,
    ...(secretRef === undefined ? {} : { secretRef }),
  }
}

function toConfigView(stored: StoredVoiceSpeechConfig): AudioSpeechConfigView {
  return {
    mode: stored.mode,
    ...(stored.baseUrl === undefined ? {} : { baseUrl: stored.baseUrl }),
    ...(stored.modelId === undefined ? {} : { modelId: stored.modelId }),
    ...(stored.voice === undefined ? {} : { voice: stored.voice }),
    speed: stored.speed,
    autoSpeakAfterVoiceInput: stored.autoSpeakAfterVoiceInput,
    credentialConfigured: stored.secretRef !== undefined,
  }
}

function resolveTarget(
  stored: StoredVoiceSpeechConfig,
  connections: readonly ProviderConnection[]
): { readonly target?: ResolvedSpeechTarget; readonly readiness: AudioSpeechReadiness } {
  if (stored.mode === "browser") {
    return {
      readiness: {
        ready: true,
        engine: "browser",
        source: "browser",
        ...(stored.voice === undefined ? {} : { voice: stored.voice }),
      },
    }
  }

  if (stored.mode === "custom") {
    const baseUrl = normalizeHttpBaseUrl(stored.baseUrl)
    const modelId = normalizeIdentifier(stored.modelId, 200)
    const voice = normalizeIdentifier(stored.voice, 160) ?? DEFAULT_SPEECH_VOICE
    if (baseUrl === undefined || modelId === undefined) {
      return {
        readiness: {
          ready: false,
          engine: "host",
          source: "custom",
          reason: "invalid_configuration",
        },
      }
    }
    const parsedUrl = new URL(baseUrl)
    const host = parsedUrl.host
    const requiresCredential = !isLoopbackHost(parsedUrl.hostname)
    if (requiresCredential && stored.secretRef === undefined) {
      return {
        readiness: {
          ready: false,
          engine: "host",
          source: "custom",
          providerLabel: host,
          modelId,
          voice,
          reason: "missing_credential",
        },
      }
    }
    return {
      target: {
        source: "custom",
        providerId: "openai-compatible",
        providerLabel: host,
        modelId,
        voice,
        baseUrl,
        ...(stored.secretRef === undefined ? {} : { secretRef: stored.secretRef }),
        requiresCredential,
      },
      readiness: {
        ready: true,
        engine: "host",
        source: "custom",
        providerLabel: host,
        modelId,
        voice,
      },
    }
  }

  const voice = normalizeIdentifier(stored.voice, 160) ?? DEFAULT_SPEECH_VOICE
  const openaiConnection = connections.find(
    (conn) => conn.providerId === "openai" && conn.secretRef !== undefined
  )
  if (openaiConnection !== undefined) {
    const baseUrl = normalizeHttpBaseUrl(openaiConnection.baseUrl, DEFAULT_OPENAI_SPEECH_BASE_URL)
    if (baseUrl !== undefined) {
      return {
        target: {
          source: "auto_openai",
          providerId: "openai",
          providerLabel: "OpenAI",
          modelId: DEFAULT_OPENAI_SPEECH_MODEL_ID,
          voice,
          baseUrl,
          ...(openaiConnection.secretRef === undefined
            ? {}
            : { secretRef: openaiConnection.secretRef }),
          requiresCredential: true,
        },
        readiness: {
          ready: true,
          engine: "host",
          source: "auto_openai",
          providerLabel: "OpenAI",
          modelId: DEFAULT_OPENAI_SPEECH_MODEL_ID,
          voice,
        },
      }
    }
  }

  const compatibleConnection = connections.find(
    (conn) =>
      conn.providerId === "openai-compatible" &&
      normalizeHttpBaseUrl(conn.baseUrl) !== undefined
  )
  if (compatibleConnection !== undefined) {
    const baseUrl = normalizeHttpBaseUrl(compatibleConnection.baseUrl)!
    const host = new URL(baseUrl).host
    return {
      target: {
        source: "auto_openai_compatible",
        providerId: "openai-compatible",
        providerLabel: host,
        modelId: DEFAULT_COMPATIBLE_SPEECH_MODEL_ID,
        voice,
        baseUrl,
        ...(compatibleConnection.secretRef === undefined
          ? {}
          : { secretRef: compatibleConnection.secretRef }),
        requiresCredential: false,
      },
      readiness: {
        ready: true,
        engine: "host",
        source: "auto_openai_compatible",
        providerLabel: host,
        modelId: DEFAULT_COMPATIBLE_SPEECH_MODEL_ID,
        voice,
      },
    }
  }

  return {
    readiness: {
      ready: false,
      engine: "host",
      source: "none",
      reason: "no_speech_provider",
    },
  }
}

async function extractProviderErrorDetail(response: Response): Promise<string> {
  let detail = `status ${response.status}`
  try {
    const raw = await response.text()
    const parsed = JSON.parse(raw) as { error?: { message?: unknown } }
    if (typeof parsed?.error?.message === "string" && parsed.error.message.trim().length > 0) {
      detail = parsed.error.message.trim().slice(0, 240)
    }
  } catch {
    // Keep HTTP status fallback.
  }
  return detail
}

async function readBoundedResponseBytes(
  response: Response,
  maxBytes: number
): Promise<Uint8Array> {
  const declared = response.headers.get("content-length")
  if (declared !== null) {
    const length = Number(declared)
    if (Number.isFinite(length) && length > maxBytes) {
      throw new LocalAudioSpeechError(
        502,
        "provider_failed",
        `Synthesized audio exceeds maximum size of ${maxBytes} bytes.`
      )
    }
  }
  if (!response.body) {
    const arrayBuffer = await response.arrayBuffer()
    if (arrayBuffer.byteLength > maxBytes) {
      throw new LocalAudioSpeechError(
        502,
        "provider_failed",
        `Synthesized audio exceeds maximum size of ${maxBytes} bytes.`
      )
    }
    return new Uint8Array(arrayBuffer)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new LocalAudioSpeechError(
          502,
          "provider_failed",
          `Synthesized audio exceeds maximum size of ${maxBytes} bytes.`
        )
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

function normalizeAudioContentType(header: string | null): string {
  const base = header?.split(";", 1)[0]?.trim().toLowerCase() ?? ""
  if (ALLOWED_AUDIO_MEDIA_TYPES.has(base)) {
    return base === "audio/mp3" ? "audio/mpeg" : base
  }
  if (base === "" || base === "application/octet-stream") {
    return "audio/mpeg"
  }
  throw new LocalAudioSpeechError(
    502,
    "provider_failed",
    `Speech provider returned unsupported content type: ${base}.`
  )
}

export function createLocalAudioSpeechPort(options: {
  readonly shell: Pick<Shell, "modelEndpoints">
  readonly secretResolver: SecretResolverPort
  readonly storage?: Pick<CoreStore, "getConfigEntry" | "compareAndApplyConfigMutations">
  readonly credentialStore?: Pick<SecretStorePort, "put" | "delete" | "scheme">
  readonly createCredentialRef?: (revisionId: string) => string
  readonly fetch?: typeof globalThis.fetch
  readonly maxTextChars?: number
  readonly maxAudioBytes?: number
  readonly timeoutMs?: number
}): LocalAudioSpeechPort {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const maxTextChars = options.maxTextChars ?? MAX_AUDIO_SPEECH_TEXT_CHARS
  const maxAudioBytes = options.maxAudioBytes ?? MAX_AUDIO_SPEECH_BYTES
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  async function readStoredConfig(): Promise<{
    readonly stored: StoredVoiceSpeechConfig
    readonly revision: number | null
  }> {
    if (options.storage === undefined) {
      return {
        stored: { mode: "browser", speed: 1, autoSpeakAfterVoiceInput: false },
        revision: null,
      }
    }
    const entry = await options.storage.getConfigEntry(VOICE_SPEECH_CONFIG_KEY)
    if (entry === null) {
      return {
        stored: { mode: "browser", speed: 1, autoSpeakAfterVoiceInput: false },
        revision: null,
      }
    }
    return {
      stored: parseStoredConfig(entry.value),
      revision: entry.revision,
    }
  }

  async function resolveSnapshot(stored: StoredVoiceSpeechConfig): Promise<{
    readonly snapshot: AudioSpeechConfigSnapshot
    readonly target?: ResolvedSpeechTarget
  }> {
    const connections = await options.shell.modelEndpoints.listProviderConnections()
    const resolved = resolveTarget(stored, connections)
    return {
      snapshot: {
        config: toConfigView(stored),
        readiness: resolved.readiness,
      },
      ...(resolved.target === undefined ? {} : { target: resolved.target }),
    }
  }

  return {
    async readConfig() {
      const { stored } = await readStoredConfig()
      return (await resolveSnapshot(stored)).snapshot
    },

    async saveConfig(request) {
      if (options.storage === undefined) {
        throw new LocalAudioSpeechError(
          400,
          "invalid_configuration",
          "Voice output configuration storage is unavailable."
        )
      }
      if (request.mode !== "browser" && request.mode !== "auto" && request.mode !== "custom") {
        throw new LocalAudioSpeechError(
          400,
          "invalid_configuration",
          "Voice output mode must be browser, auto, or custom."
        )
      }
      const { stored: previous, revision } = await readStoredConfig()
      const speed = request.speed === undefined ? previous.speed : normalizeSpeed(request.speed)
      const autoSpeakAfterVoiceInput =
        request.autoSpeakAfterVoiceInput === undefined
          ? previous.autoSpeakAfterVoiceInput
          : request.autoSpeakAfterVoiceInput === true
      const voice =
        request.voice === undefined
          ? previous.voice
          : normalizeIdentifier(request.voice, 160)

      let nextStored: StoredVoiceSpeechConfig
      let refToDelete: string | undefined
      let newlyCreatedRef: string | undefined

      if (request.mode === "browser" || request.mode === "auto") {
        nextStored = {
          mode: request.mode,
          ...(voice === undefined ? {} : { voice }),
          speed,
          autoSpeakAfterVoiceInput,
        }
        refToDelete = previous.secretRef
      } else {
        const baseUrl = normalizeHttpBaseUrl(request.baseUrl)
        const modelId = normalizeIdentifier(request.modelId, 200)
        if (baseUrl === undefined) {
          throw new LocalAudioSpeechError(
            400,
            "invalid_configuration",
            "A valid credential-free http(s) Base URL is required."
          )
        }
        if (modelId === undefined) {
          throw new LocalAudioSpeechError(
            400,
            "invalid_configuration",
            "A speech synthesis model ID is required."
          )
        }

        const rawCredential = request.credential?.trim()
        let nextSecretRef: string | undefined
        if (request.clearCredential === true) {
          nextSecretRef = undefined
          refToDelete = previous.secretRef
        } else if (rawCredential !== undefined && rawCredential.length > 0) {
          if (rawCredential.length > 16_384 || /[^\x20-\x7e]/.test(rawCredential)) {
            throw new LocalAudioSpeechError(
              400,
              "invalid_configuration",
              "API key contains unsupported characters."
            )
          }
          if (
            options.credentialStore === undefined ||
            options.createCredentialRef === undefined
          ) {
            throw new LocalAudioSpeechError(
              400,
              "invalid_configuration",
              "Credential store is unavailable for saving a voice output API key."
            )
          }
          newlyCreatedRef = options.createCredentialRef(randomUUID())
          await options.credentialStore.put({ ref: newlyCreatedRef, value: rawCredential })
          nextSecretRef = newlyCreatedRef
          refToDelete = previous.secretRef
        } else if (
          previous.secretRef !== undefined &&
          urlOrigin(previous.baseUrl) === urlOrigin(baseUrl)
        ) {
          nextSecretRef = previous.secretRef
        } else if (previous.secretRef !== undefined) {
          nextSecretRef = undefined
          refToDelete = previous.secretRef
        }

        nextStored = {
          mode: "custom",
          baseUrl,
          modelId,
          ...(voice === undefined ? {} : { voice }),
          speed,
          autoSpeakAfterVoiceInput,
          ...(nextSecretRef === undefined ? {} : { secretRef: nextSecretRef }),
        }
      }

      const persisted: JsonValue = {
        mode: nextStored.mode,
        ...(nextStored.baseUrl === undefined ? {} : { baseUrl: nextStored.baseUrl }),
        ...(nextStored.modelId === undefined ? {} : { modelId: nextStored.modelId }),
        ...(nextStored.voice === undefined ? {} : { voice: nextStored.voice }),
        speed: nextStored.speed,
        autoSpeakAfterVoiceInput: nextStored.autoSpeakAfterVoiceInput,
        ...(nextStored.secretRef === undefined ? {} : { secretRef: nextStored.secretRef }),
      }

      const applied = await options.storage.compareAndApplyConfigMutations({
        conditions: [{ key: VOICE_SPEECH_CONFIG_KEY, expectedRevision: revision }],
        puts: [{ key: VOICE_SPEECH_CONFIG_KEY, value: persisted }],
        deletes: [],
      })
      if (applied.kind !== "applied") {
        if (newlyCreatedRef !== undefined) {
          await options.credentialStore?.delete(newlyCreatedRef).catch(() => {})
        }
        throw new LocalAudioSpeechError(
          409,
          "invalid_configuration",
          "Voice output settings changed concurrently; please retry."
        )
      }
      if (refToDelete !== undefined && refToDelete !== nextStored.secretRef) {
        await options.credentialStore?.delete(refToDelete).catch(() => {})
      }

      return (await resolveSnapshot(nextStored)).snapshot
    },

    async synthesizeSpeech(request) {
      const text = typeof request.text === "string" ? request.text.trim() : ""
      if (text.length === 0) {
        throw new LocalAudioSpeechError(400, "invalid_text", "Speech text must not be empty.")
      }
      if (text.length > maxTextChars) {
        throw new LocalAudioSpeechError(
          413,
          "text_too_long",
          `Speech text exceeds maximum length of ${maxTextChars} characters.`
        )
      }

      const { stored } = await readStoredConfig()
      if (stored.mode === "browser") {
        throw new LocalAudioSpeechError(
          412,
          "browser_mode_active",
          "Voice output is currently set to browser speech synthesis."
        )
      }
      const { target, snapshot } = await resolveSnapshot(stored)
      if (target === undefined) {
        if (snapshot.readiness.reason === "missing_credential") {
          throw new LocalAudioSpeechError(
            412,
            "missing_credential",
            "Voice output service requires an API key in Settings → Models."
          )
        }
        throw new LocalAudioSpeechError(
          412,
          "no_speech_provider",
          "Configure a voice output service in Settings → Models or use system speech."
        )
      }

      const signal = AbortSignal.timeout(timeoutMs)
      let credential: string | undefined
      if (target.secretRef !== undefined) {
        try {
          const resolved = await options.secretResolver.resolve(target.secretRef, { signal })
          try {
            credential = resolved.reveal()
          } finally {
            resolved.dispose()
          }
        } catch {
          throw new LocalAudioSpeechError(
            412,
            "missing_credential",
            "Could not resolve credentials for the voice output provider."
          )
        }
      } else if (target.requiresCredential) {
        throw new LocalAudioSpeechError(
          412,
          "missing_credential",
          "Voice output provider requires an API credential."
        )
      }

      const voice = normalizeIdentifier(request.voice, 160) ?? target.voice
      const speed = request.speed === undefined ? stored.speed : normalizeSpeed(request.speed)
      const headers = new Headers({
        "content-type": "application/json",
      })
      if (credential !== undefined && credential.length > 0) {
        headers.set("authorization", `Bearer ${credential}`)
      }

      let response: Response
      try {
        response = await fetchImpl(`${target.baseUrl}/audio/speech`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: target.modelId,
            input: text,
            voice,
            response_format: "mp3",
            speed,
          }),
          signal,
        })
      } catch (error) {
        throw new LocalAudioSpeechError(
          502,
          "provider_failed",
          error instanceof Error ? error.message : "Speech synthesis request failed."
        )
      }

      if (!response.ok) {
        const detail = await extractProviderErrorDetail(response)
        throw new LocalAudioSpeechError(
          502,
          "provider_failed",
          `Speech synthesis failed (${detail}).`
        )
      }

      const mediaType = normalizeAudioContentType(response.headers.get("content-type"))
      const content = await readBoundedResponseBytes(response, maxAudioBytes)
      if (content.byteLength === 0) {
        throw new LocalAudioSpeechError(
          502,
          "provider_failed",
          "Speech provider returned empty audio."
        )
      }

      return {
        kind: "assistant-host.audio-synthesized",
        content,
        mediaType,
        modelId: target.modelId,
        providerId: target.providerId,
      }
    },
  }
}
