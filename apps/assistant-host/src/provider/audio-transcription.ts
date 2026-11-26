import { randomUUID } from "node:crypto"
import type { Shell } from "@wanex/assistant"
import type { JsonValue, ModelEndpoint, ProviderConnection } from "@wanex/protocol"
import type { SecretResolverPort, SecretStorePort } from "@wanex/runtime/secrets"
import type { CoreStore } from "@wanex/storage"

export const MAX_AUDIO_TRANSCRIPTION_BYTES = 25 * 1024 * 1024
export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
export const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com"
export const DEFAULT_OPENAI_TRANSCRIPTION_MODEL_ID = "gpt-transcribe"
export const DEFAULT_TRANSCRIPTION_MODEL_ID = "whisper-1"
export const DEFAULT_GEMINI_TRANSCRIPTION_MODEL_ID = "gemini-3.5-transcribe"
export const VOICE_TRANSCRIPTION_CONFIG_KEY = "assistant.voice_transcription.config.v1"
const DEFAULT_TIMEOUT_MS = 60_000

const SUPPORTED_AUDIO_MEDIA_TYPES: Readonly<Record<string, string>> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
}

export type AudioTranscriptionProtocol = "openai-compatible" | "gemini"
export type AudioTranscriptionMode = "auto" | "custom"

export type LocalAudioTranscriptionErrorCode =
  | "invalid_audio"
  | "audio_too_large"
  | "invalid_configuration"
  | "no_transcription_provider"
  | "missing_credential"
  | "provider_failed"

export class LocalAudioTranscriptionError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: LocalAudioTranscriptionErrorCode,
    message: string
  ) {
    super(message)
    this.name = "LocalAudioTranscriptionError"
  }
}

export interface AudioTranscriptionConfigView {
  readonly mode: AudioTranscriptionMode
  readonly protocol?: AudioTranscriptionProtocol
  readonly baseUrl?: string
  readonly modelId?: string
  readonly credentialConfigured: boolean
}

export interface AudioTranscriptionReadiness {
  readonly ready: boolean
  readonly source:
    | "custom"
    | "explicit_endpoint"
    | "auto_google"
    | "auto_openai"
    | "auto_openai_compatible"
    | "none"
  readonly protocol?: AudioTranscriptionProtocol
  readonly providerLabel?: string
  readonly modelId?: string
  readonly reason?: "no_transcription_provider" | "missing_credential" | "invalid_configuration"
}

export interface AudioTranscriptionConfigSnapshot {
  readonly config: AudioTranscriptionConfigView
  readonly readiness: AudioTranscriptionReadiness
}

export interface SaveAudioTranscriptionConfigRequest {
  readonly mode: AudioTranscriptionMode
  readonly protocol?: AudioTranscriptionProtocol
  readonly baseUrl?: string
  readonly modelId?: string
  readonly credential?: string
  readonly clearCredential?: boolean
}

export interface LocalAudioTranscriptionRequest {
  readonly content: Uint8Array
  readonly mediaType: string
  readonly filename?: string
  readonly language?: string
}

export interface LocalAudioTranscriptionResult {
  readonly kind: "assistant-host.audio-transcribed"
  readonly text: string
  readonly modelId: string
  readonly providerId: string
}

export interface LocalAudioTranscriptionPort {
  readConfig(): Promise<AudioTranscriptionConfigSnapshot>
  saveConfig(
    request: SaveAudioTranscriptionConfigRequest
  ): Promise<AudioTranscriptionConfigSnapshot>
  transcribeAudio(
    request: LocalAudioTranscriptionRequest
  ): Promise<LocalAudioTranscriptionResult>
}

interface StoredVoiceTranscriptionConfig {
  readonly mode: AudioTranscriptionMode
  readonly protocol?: AudioTranscriptionProtocol
  readonly baseUrl?: string
  readonly modelId?: string
  readonly secretRef?: string
}

interface ResolvedTranscriptionTarget {
  readonly source: Exclude<AudioTranscriptionReadiness["source"], "none">
  readonly protocol: AudioTranscriptionProtocol
  readonly providerId: string
  readonly providerLabel: string
  readonly modelId: string
  readonly baseUrl: string
  readonly secretRef?: string
  readonly requiresCredential: boolean
}

function baseMediaType(value: string): string {
  return value.split(";", 1)[0]?.trim().toLowerCase() ?? ""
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

function normalizeModelId(raw: string | undefined): string | undefined {
  const value = raw?.trim()
  if (!value || value.length > 200 || /[\x00-\x1f\x7f]/.test(value)) return undefined
  return value
}

function parseStoredConfig(value: JsonValue | undefined): StoredVoiceTranscriptionConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { mode: "auto" }
  }
  const rec = value as Record<string, unknown>
  const mode: AudioTranscriptionMode = rec.mode === "custom" ? "custom" : "auto"
  const protocol: AudioTranscriptionProtocol | undefined =
    rec.protocol === "openai-compatible" || rec.protocol === "gemini"
      ? rec.protocol
      : undefined
  const baseUrl = typeof rec.baseUrl === "string" ? normalizeHttpBaseUrl(rec.baseUrl) : undefined
  const modelId = typeof rec.modelId === "string" ? normalizeModelId(rec.modelId) : undefined
  const secretRef =
    typeof rec.secretRef === "string" && rec.secretRef.trim().length > 0
      ? rec.secretRef.trim()
      : undefined
  return {
    mode,
    ...(protocol === undefined ? {} : { protocol }),
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(modelId === undefined ? {} : { modelId }),
    ...(secretRef === undefined ? {} : { secretRef }),
  }
}

function toConfigView(stored: StoredVoiceTranscriptionConfig): AudioTranscriptionConfigView {
  return {
    mode: stored.mode,
    ...(stored.protocol === undefined ? {} : { protocol: stored.protocol }),
    ...(stored.baseUrl === undefined ? {} : { baseUrl: stored.baseUrl }),
    ...(stored.modelId === undefined ? {} : { modelId: stored.modelId }),
    credentialConfigured: stored.secretRef !== undefined,
  }
}

function resolveTarget(
  stored: StoredVoiceTranscriptionConfig,
  endpoints: readonly ModelEndpoint[],
  connections: readonly ProviderConnection[],
  envModelId?: string
): { readonly target?: ResolvedTranscriptionTarget; readonly readiness: AudioTranscriptionReadiness } {
  if (stored.mode === "custom") {
    const protocol = stored.protocol ?? "openai-compatible"
    const baseUrl = normalizeHttpBaseUrl(
      stored.baseUrl,
      protocol === "gemini" ? DEFAULT_GEMINI_BASE_URL : undefined
    )
    const modelId = normalizeModelId(stored.modelId)
    if (baseUrl === undefined || modelId === undefined) {
      return {
        readiness: {
          ready: false,
          source: "custom",
          protocol,
          reason: "invalid_configuration",
        },
      }
    }
    const host = new URL(baseUrl).host
    const loopback = isLoopbackHost(new URL(baseUrl).hostname)
    const requiresCredential = !loopback
    if (requiresCredential && stored.secretRef === undefined) {
      return {
        readiness: {
          ready: false,
          source: "custom",
          protocol,
          providerLabel: host,
          modelId,
          reason: "missing_credential",
        },
      }
    }
    const target: ResolvedTranscriptionTarget = {
      source: "custom",
      protocol,
      providerId: protocol === "gemini" ? "google" : "openai-compatible",
      providerLabel: host,
      modelId,
      baseUrl,
      ...(stored.secretRef === undefined ? {} : { secretRef: stored.secretRef }),
      requiresCredential,
    }
    return {
      target,
      readiness: {
        ready: true,
        source: "custom",
        protocol,
        providerLabel: host,
        modelId,
      },
    }
  }

  const connectionById = new Map(connections.map((conn) => [conn.id, conn]))

  // 1. Prefer an explicitly configured endpoint declaring `audio.transcribe`.
  for (const endpoint of endpoints) {
    if (!endpoint.model.operations.includes("audio.transcribe")) continue
    const connection = connectionById.get(endpoint.connection.id) ?? endpoint.connection
    const protocol: AudioTranscriptionProtocol =
      connection.providerId === "google" ? "gemini" : "openai-compatible"
    const baseUrl = normalizeHttpBaseUrl(
      connection.baseUrl,
      protocol === "gemini"
        ? DEFAULT_GEMINI_BASE_URL
        : connection.providerId === "openai"
          ? DEFAULT_OPENAI_BASE_URL
          : undefined
    )
    if (baseUrl !== undefined) {
      const target: ResolvedTranscriptionTarget = {
        source: "explicit_endpoint",
        protocol,
        providerId: connection.providerId,
        providerLabel: connection.providerId,
        modelId: endpoint.model.id,
        baseUrl,
        ...(connection.secretRef === undefined ? {} : { secretRef: connection.secretRef }),
        requiresCredential: connection.providerId !== "openai-compatible",
      }
      if (target.requiresCredential && target.secretRef === undefined) continue
      return {
        target,
        readiness: {
          ready: true,
          source: "explicit_endpoint",
          protocol,
          providerLabel: target.providerLabel,
          modelId: target.modelId,
        },
      }
    }
  }

  // 2. Auto-reuse configured Google Gemini connection (native audio transcription).
  const googleConnection = connections.find(
    (conn) => conn.providerId === "google" && conn.secretRef !== undefined
  )
  if (googleConnection !== undefined) {
    const baseUrl = normalizeHttpBaseUrl(googleConnection.baseUrl, DEFAULT_GEMINI_BASE_URL)
    if (baseUrl !== undefined) {
      const existingGeminiModel = endpoints.find(
        (ep) =>
          ep.connection.id === googleConnection.id &&
          ep.model.operations.includes("conversation")
      )?.model.id
      const modelId = existingGeminiModel ?? DEFAULT_GEMINI_TRANSCRIPTION_MODEL_ID
      return {
        target: {
          source: "auto_google",
          protocol: "gemini",
          providerId: "google",
          providerLabel: "Google Gemini",
          modelId,
          baseUrl,
          ...(googleConnection.secretRef === undefined
            ? {}
            : { secretRef: googleConnection.secretRef }),
          requiresCredential: true,
        },
        readiness: {
          ready: true,
          source: "auto_google",
          protocol: "gemini",
          providerLabel: "Google Gemini",
          modelId,
        },
      }
    }
  }

  const envOverrideModel =
    envModelId && envModelId.trim().length > 0 ? envModelId.trim() : undefined

  // 3. Auto-reuse configured OpenAI connection.
  const openaiConnection = connections.find(
    (conn) => conn.providerId === "openai" && conn.secretRef !== undefined
  )
  if (openaiConnection !== undefined) {
    const baseUrl = normalizeHttpBaseUrl(openaiConnection.baseUrl, DEFAULT_OPENAI_BASE_URL)
    if (baseUrl !== undefined) {
      const openaiModel = envOverrideModel ?? DEFAULT_OPENAI_TRANSCRIPTION_MODEL_ID
      return {
        target: {
          source: "auto_openai",
          protocol: "openai-compatible",
          providerId: "openai",
          providerLabel: "OpenAI",
          modelId: openaiModel,
          baseUrl,
          ...(openaiConnection.secretRef === undefined
            ? {}
            : { secretRef: openaiConnection.secretRef }),
          requiresCredential: true,
        },
        readiness: {
          ready: true,
          source: "auto_openai",
          protocol: "openai-compatible",
          providerLabel: "OpenAI",
          modelId: openaiModel,
        },
      }
    }
  }

  const fallbackModel = envOverrideModel ?? DEFAULT_TRANSCRIPTION_MODEL_ID

  // 4. Auto-reuse configured OpenAI-compatible connection.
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
        protocol: "openai-compatible",
        providerId: "openai-compatible",
        providerLabel: host,
        modelId: fallbackModel,
        baseUrl,
        ...(compatibleConnection.secretRef === undefined
          ? {}
          : { secretRef: compatibleConnection.secretRef }),
        requiresCredential: false,
      },
      readiness: {
        ready: true,
        source: "auto_openai_compatible",
        protocol: "openai-compatible",
        providerLabel: host,
        modelId: fallbackModel,
      },
    }
  }

  return {
    readiness: {
      ready: false,
      source: "none",
      reason: "no_transcription_provider",
    },
  }
}

function sanitizeLanguage(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const primary = value.trim().split(/[-_]/, 1)[0]?.toLowerCase() ?? ""
  return /^[a-z]{2,3}$/.test(primary) ? primary : undefined
}

function buildGeminiGenerateUrl(baseUrl: string, modelId: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "")
  const normalizedModel = modelId.startsWith("models/") ? modelId.slice("models/".length) : modelId
  if (/\/v1beta$/i.test(trimmed) || /\/v1$/i.test(trimmed)) {
    return `${trimmed}/models/${encodeURIComponent(normalizedModel)}:generateContent`
  }
  return `${trimmed}/v1beta/models/${encodeURIComponent(normalizedModel)}:generateContent`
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

export function createLocalAudioTranscriptionPort(options: {
  readonly shell: Pick<Shell, "modelEndpoints">
  readonly secretResolver: SecretResolverPort
  readonly storage?: Pick<CoreStore, "getConfigEntry" | "compareAndApplyConfigMutations">
  readonly credentialStore?: Pick<SecretStorePort, "put" | "delete" | "scheme">
  readonly createCredentialRef?: (revisionId: string) => string
  readonly fetch?: typeof globalThis.fetch
  readonly maxBytes?: number
  readonly timeoutMs?: number
  readonly defaultModelId?: string
}): LocalAudioTranscriptionPort {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const maxBytes = options.maxBytes ?? MAX_AUDIO_TRANSCRIPTION_BYTES
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  async function readStoredConfig(): Promise<{
    readonly stored: StoredVoiceTranscriptionConfig
    readonly revision: number | null
  }> {
    if (options.storage === undefined) {
      return { stored: { mode: "auto" }, revision: null }
    }
    const entry = await options.storage.getConfigEntry(VOICE_TRANSCRIPTION_CONFIG_KEY)
    if (entry === null) {
      return { stored: { mode: "auto" }, revision: null }
    }
    return {
      stored: parseStoredConfig(entry.value),
      revision: entry.revision,
    }
  }

  async function resolveSnapshot(
    stored: StoredVoiceTranscriptionConfig
  ): Promise<{
    readonly snapshot: AudioTranscriptionConfigSnapshot
    readonly target?: ResolvedTranscriptionTarget
  }> {
    const [endpointList, connections] = await Promise.all([
      options.shell.modelEndpoints.listModelEndpoints(),
      options.shell.modelEndpoints.listProviderConnections(),
    ])
    const resolved = resolveTarget(
      stored,
      endpointList.endpoints,
      connections,
      options.defaultModelId
    )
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
        throw new LocalAudioTranscriptionError(
          400,
          "invalid_configuration",
          "Voice transcription configuration storage is unavailable."
        )
      }
      if (request.mode !== "auto" && request.mode !== "custom") {
        throw new LocalAudioTranscriptionError(
          400,
          "invalid_configuration",
          "Voice transcription mode must be auto or custom."
        )
      }
      const { stored: previous, revision } = await readStoredConfig()

      let nextStored: StoredVoiceTranscriptionConfig
      let refToDelete: string | undefined
      let newlyCreatedRef: string | undefined

      if (request.mode === "auto") {
        nextStored = { mode: "auto" }
        refToDelete = previous.secretRef
      } else {
        const protocol: AudioTranscriptionProtocol =
          request.protocol === "gemini" ? "gemini" : "openai-compatible"
        const baseUrl = normalizeHttpBaseUrl(
          request.baseUrl,
          protocol === "gemini" ? DEFAULT_GEMINI_BASE_URL : undefined
        )
        const modelId = normalizeModelId(request.modelId)
        if (baseUrl === undefined) {
          throw new LocalAudioTranscriptionError(
            400,
            "invalid_configuration",
            "A valid credential-free http(s) Base URL is required."
          )
        }
        if (modelId === undefined) {
          throw new LocalAudioTranscriptionError(
            400,
            "invalid_configuration",
            "A transcription model ID is required."
          )
        }

        const rawCredential = request.credential?.trim()
        let nextSecretRef: string | undefined
        if (request.clearCredential === true) {
          nextSecretRef = undefined
          refToDelete = previous.secretRef
        } else if (rawCredential !== undefined && rawCredential.length > 0) {
          if (rawCredential.length > 16_384 || /[^\x20-\x7e]/.test(rawCredential)) {
            throw new LocalAudioTranscriptionError(
              400,
              "invalid_configuration",
              "API key contains unsupported characters."
            )
          }
          if (
            options.credentialStore === undefined ||
            options.createCredentialRef === undefined
          ) {
            throw new LocalAudioTranscriptionError(
              400,
              "invalid_configuration",
              "Credential store is unavailable for saving a voice API key."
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
          // Host/origin changed without supplying a new key: never carry credentials across origins.
          nextSecretRef = undefined
          refToDelete = previous.secretRef
        }

        nextStored = {
          mode: "custom",
          protocol,
          baseUrl,
          modelId,
          ...(nextSecretRef === undefined ? {} : { secretRef: nextSecretRef }),
        }
      }

      const persisted: JsonValue = {
        mode: nextStored.mode,
        ...(nextStored.protocol === undefined ? {} : { protocol: nextStored.protocol }),
        ...(nextStored.baseUrl === undefined ? {} : { baseUrl: nextStored.baseUrl }),
        ...(nextStored.modelId === undefined ? {} : { modelId: nextStored.modelId }),
        ...(nextStored.secretRef === undefined ? {} : { secretRef: nextStored.secretRef }),
      }

      const applied = await options.storage.compareAndApplyConfigMutations({
        conditions: [{ key: VOICE_TRANSCRIPTION_CONFIG_KEY, expectedRevision: revision }],
        puts: [{ key: VOICE_TRANSCRIPTION_CONFIG_KEY, value: persisted }],
        deletes: [],
      })
      if (applied.kind !== "applied") {
        if (newlyCreatedRef !== undefined) {
          await options.credentialStore?.delete(newlyCreatedRef).catch(() => {})
        }
        throw new LocalAudioTranscriptionError(
          409,
          "invalid_configuration",
          "Voice transcription settings changed concurrently; please retry."
        )
      }
      if (refToDelete !== undefined && refToDelete !== nextStored.secretRef) {
        await options.credentialStore?.delete(refToDelete).catch(() => {})
      }

      return (await resolveSnapshot(nextStored)).snapshot
    },

    async transcribeAudio(request) {
      if (!(request.content instanceof Uint8Array) || request.content.byteLength === 0) {
        throw new LocalAudioTranscriptionError(
          400,
          "invalid_audio",
          "Recorded audio is empty."
        )
      }
      if (request.content.byteLength > maxBytes) {
        throw new LocalAudioTranscriptionError(
          413,
          "audio_too_large",
          `Audio exceeds maximum transcription size of ${maxBytes} bytes.`
        )
      }
      const mime = baseMediaType(request.mediaType)
      const extension = SUPPORTED_AUDIO_MEDIA_TYPES[mime]
      if (extension === undefined) {
        throw new LocalAudioTranscriptionError(
          400,
          "invalid_audio",
          `Unsupported audio format: ${mime || "unknown"}.`
        )
      }

      const { stored } = await readStoredConfig()
      const { target, snapshot } = await resolveSnapshot(stored)
      if (target === undefined) {
        if (snapshot.readiness.reason === "missing_credential") {
          throw new LocalAudioTranscriptionError(
            412,
            "missing_credential",
            "Voice transcription service requires an API key in Settings → Models."
          )
        }
        throw new LocalAudioTranscriptionError(
          412,
          "no_transcription_provider",
          "Configure a voice transcription service in Settings → Models to use voice input."
        )
      }

      const signal = AbortSignal.timeout(timeoutMs)
      let credential: string | undefined
      if (target.secretRef !== undefined) {
        try {
          const resolved = await options.secretResolver.resolve(target.secretRef, {
            signal,
          })
          try {
            credential = resolved.reveal()
          } finally {
            resolved.dispose()
          }
        } catch {
          throw new LocalAudioTranscriptionError(
            412,
            "missing_credential",
            "Could not resolve credentials for the transcription provider."
          )
        }
      } else if (target.requiresCredential) {
        throw new LocalAudioTranscriptionError(
          412,
          "missing_credential",
          "Transcription provider requires an API credential."
        )
      }

      const bytesCopy = new Uint8Array(
        request.content.buffer,
        request.content.byteOffset,
        request.content.byteLength
      ).slice()
      const language = sanitizeLanguage(request.language)

      if (target.protocol === "gemini") {
        const url = buildGeminiGenerateUrl(target.baseUrl, target.modelId)
        const headers = new Headers({
          "content-type": "application/json",
          ...(credential ? { "x-goog-api-key": credential } : {}),
        })
        const prompt =
          language !== undefined
            ? `Transcribe the following audio verbatim (primary language hint: ${language}). Return only the transcript with natural punctuation and no commentary.`
            : "Transcribe the following audio verbatim. Return only the transcript with natural punctuation and no commentary."
        const isDedicatedTranscribeModel = target.modelId.toLowerCase().includes("transcribe")
        const geminiParts = isDedicatedTranscribeModel
          ? [
              {
                inline_data: {
                  mime_type: mime,
                  data: Buffer.from(bytesCopy).toString("base64"),
                },
              },
            ]
          : [
              { text: prompt },
              {
                inline_data: {
                  mime_type: mime,
                  data: Buffer.from(bytesCopy).toString("base64"),
                },
              },
            ]
        let response: Response
        try {
          response = await fetchImpl(url, {
            method: "POST",
            headers,
            body: JSON.stringify({
              contents: [{ parts: geminiParts }],
              generationConfig: { temperature: 0 },
            }),
            signal,
          })
        } catch (error) {
          throw new LocalAudioTranscriptionError(
            502,
            "provider_failed",
            error instanceof Error ? error.message : "Audio transcription request failed."
          )
        }

        if (!response.ok) {
          const detail = await extractProviderErrorDetail(response)
          throw new LocalAudioTranscriptionError(
            502,
            "provider_failed",
            `Audio transcription failed (${detail}).`
          )
        }

        let payload: unknown
        try {
          payload = await response.json()
        } catch {
          throw new LocalAudioTranscriptionError(
            502,
            "provider_failed",
            "Transcription provider returned an invalid JSON response."
          )
        }

        const candidates =
          typeof payload === "object" && payload !== null && "candidates" in payload
            ? (payload as { candidates?: unknown }).candidates
            : undefined
        const firstParts =
          Array.isArray(candidates) &&
          typeof candidates[0] === "object" &&
          candidates[0] !== null &&
          "content" in candidates[0] &&
          typeof (candidates[0] as { content?: { parts?: unknown } }).content === "object"
            ? (candidates[0] as { content?: { parts?: unknown } }).content?.parts
            : undefined
        const text = Array.isArray(firstParts)
          ? firstParts
              .flatMap((part) =>
                typeof part === "object" &&
                part !== null &&
                "text" in part &&
                typeof (part as { text?: unknown }).text === "string"
                  ? [(part as { text: string }).text]
                  : []
              )
              .join("")
              .trim()
          : undefined
        if (text === undefined) {
          throw new LocalAudioTranscriptionError(
            502,
            "provider_failed",
            "Transcription provider response did not include text."
          )
        }
        return {
          kind: "assistant-host.audio-transcribed",
          text,
          modelId: target.modelId,
          providerId: target.providerId,
        }
      }

      const form = new FormData()
      const filename =
        request.filename && /^[a-zA-Z0-9._-]{1,80}$/.test(request.filename)
          ? request.filename
          : `voice-input.${extension}`
      form.append("file", new Blob([bytesCopy], { type: mime }), filename)
      form.append("model", target.modelId)
      form.append("response_format", "json")
      if (language !== undefined) {
        form.append("language", language)
      }

      const headers = new Headers()
      if (credential !== undefined && credential.length > 0) {
        headers.set("authorization", `Bearer ${credential}`)
      }

      let response: Response
      try {
        response = await fetchImpl(`${target.baseUrl}/audio/transcriptions`, {
          method: "POST",
          headers,
          body: form,
          signal,
        })
      } catch (error) {
        throw new LocalAudioTranscriptionError(
          502,
          "provider_failed",
          error instanceof Error ? error.message : "Audio transcription request failed."
        )
      }

      if (!response.ok) {
        const detail = await extractProviderErrorDetail(response)
        throw new LocalAudioTranscriptionError(
          502,
          "provider_failed",
          `Audio transcription failed (${detail}).`
        )
      }

      let payload: unknown
      try {
        payload = await response.json()
      } catch {
        throw new LocalAudioTranscriptionError(
          502,
          "provider_failed",
          "Transcription provider returned an invalid JSON response."
        )
      }

      const text =
        typeof payload === "object" &&
        payload !== null &&
        "text" in payload &&
        typeof (payload as { text?: unknown }).text === "string"
          ? (payload as { text: string }).text.trim()
          : undefined
      if (text === undefined) {
        throw new LocalAudioTranscriptionError(
          502,
          "provider_failed",
          "Transcription provider response did not include text."
        )
      }

      return {
        kind: "assistant-host.audio-transcribed",
        text,
        modelId: target.modelId,
        providerId: target.providerId,
      }
    },
  }
}
