import type { IncomingMessage, ServerResponse } from "node:http"
import {
  LocalAudioTranscriptionError,
  MAX_AUDIO_TRANSCRIPTION_BYTES,
  type LocalAudioTranscriptionPort,
  type SaveAudioTranscriptionConfigRequest,
} from "../../provider/audio-transcription.js"
import { WebHostHttpError } from "../http-error.js"
import { readJsonBody } from "../request-body.js"
import { sendJson } from "../response.js"

async function readBoundedBinaryBody(
  input: IncomingMessage,
  maxBytes: number
): Promise<Uint8Array> {
  const declared = input.headers["content-length"]
  if (declared !== undefined) {
    const length = Number(Array.isArray(declared) ? declared[0] : declared)
    if (Number.isFinite(length) && length > maxBytes) {
      throw new LocalAudioTranscriptionError(
        413,
        "audio_too_large",
        `Request exceeds maximum size of ${maxBytes} bytes.`
      )
    }
  }
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of input) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.byteLength
    if (total > maxBytes) {
      throw new LocalAudioTranscriptionError(
        413,
        "audio_too_large",
        `Request exceeds maximum size of ${maxBytes} bytes.`
      )
    }
    chunks.push(buffer)
  }
  return new Uint8Array(Buffer.concat(chunks, total))
}

function headerValue(input: IncomingMessage, name: string): string | undefined {
  const raw = input.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined
}

function parseSaveRequest(raw: unknown): SaveAudioTranscriptionConfigRequest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new LocalAudioTranscriptionError(
      400,
      "invalid_configuration",
      "Voice transcription config payload must be a JSON object."
    )
  }
  const rec = raw as Record<string, unknown>
  if (rec.mode !== "auto" && rec.mode !== "custom") {
    throw new LocalAudioTranscriptionError(
      400,
      "invalid_configuration",
      "Voice transcription mode must be auto or custom."
    )
  }
  return {
    mode: rec.mode,
    ...(rec.protocol === "openai-compatible" || rec.protocol === "gemini"
      ? { protocol: rec.protocol }
      : {}),
    ...(typeof rec.baseUrl === "string" ? { baseUrl: rec.baseUrl } : {}),
    ...(typeof rec.modelId === "string" ? { modelId: rec.modelId } : {}),
    ...(typeof rec.credential === "string" ? { credential: rec.credential } : {}),
    ...(rec.clearCredential === true ? { clearCredential: true } : {}),
  }
}

function sendTranscriptionError(response: ServerResponse, error: unknown): void {
  if (error instanceof WebHostHttpError) {
    sendJson(response, error.statusCode, {
      ok: false,
      kind: "web.audio-transcription-error",
      error: {
        code: error.code,
        message: error.message,
      },
    })
    return
  }
  if (error instanceof LocalAudioTranscriptionError) {
    sendJson(response, error.statusCode, {
      ok: false,
      kind: "web.audio-transcription-error",
      error: {
        code: error.code,
        message: error.message,
      },
    })
    return
  }
  sendJson(response, 500, {
    ok: false,
    kind: "web.audio-transcription-error",
    error: {
      code: "provider_failed",
      message: error instanceof Error ? error.message : "Audio transcription failed.",
    },
  })
}

export async function handleAudioTranscriptionConfigRead(request: {
  readonly audioTranscription: LocalAudioTranscriptionPort
  readonly response: ServerResponse
}): Promise<void> {
  try {
    const snapshot = await request.audioTranscription.readConfig()
    sendJson(request.response, 200, {
      ok: true,
      kind: "web.audio-transcription-config",
      config: snapshot.config,
      readiness: snapshot.readiness,
    })
  } catch (error) {
    sendTranscriptionError(request.response, error)
  }
}

export async function handleAudioTranscriptionConfigSave(request: {
  readonly audioTranscription: LocalAudioTranscriptionPort
  readonly maxBodyBytes: number
  readonly request: IncomingMessage
  readonly response: ServerResponse
}): Promise<void> {
  try {
    const parsed = await readJsonBody(request.request, request.maxBodyBytes)
    const snapshot = await request.audioTranscription.saveConfig(parseSaveRequest(parsed))
    sendJson(request.response, 200, {
      ok: true,
      kind: "web.audio-transcription-config",
      config: snapshot.config,
      readiness: snapshot.readiness,
    })
  } catch (error) {
    sendTranscriptionError(request.response, error)
  }
}

export async function handleAudioTranscription(request: {
  readonly audioTranscription: LocalAudioTranscriptionPort
  readonly maxAudioBytes?: number
  readonly request: IncomingMessage
  readonly response: ServerResponse
}): Promise<void> {
  const maxBytes = request.maxAudioBytes ?? MAX_AUDIO_TRANSCRIPTION_BYTES
  try {
    const contentType = headerValue(request.request, "content-type") ?? ""
    const language = headerValue(request.request, "x-wanex-audio-language")
    const filename = headerValue(request.request, "x-wanex-audio-filename")
    const content = await readBoundedBinaryBody(request.request, maxBytes)
    const transcribed = await request.audioTranscription.transcribeAudio({
      content,
      mediaType: contentType,
      ...(language === undefined ? {} : { language }),
      ...(filename === undefined ? {} : { filename }),
    })
    sendJson(request.response, 200, {
      ok: true,
      kind: "web.audio-transcribed",
      text: transcribed.text,
      modelId: transcribed.modelId,
      providerId: transcribed.providerId,
    })
  } catch (error) {
    sendTranscriptionError(request.response, error)
  }
}
