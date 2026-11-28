import type { IncomingMessage, ServerResponse } from "node:http"
import {
  LocalAudioSpeechError,
  type LocalAudioSpeechPort,
  type SaveAudioSpeechConfigRequest,
} from "../../provider/audio-speech.js"
import { WebHostHttpError } from "../http-error.js"
import { readJsonBody } from "../request-body.js"
import { sendJson, setWebSecurityHeaders } from "../response.js"

function parseSaveRequest(raw: unknown): SaveAudioSpeechConfigRequest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new LocalAudioSpeechError(
      400,
      "invalid_configuration",
      "Voice output config payload must be a JSON object."
    )
  }
  const rec = raw as Record<string, unknown>
  if (rec.mode !== "browser" && rec.mode !== "auto" && rec.mode !== "custom") {
    throw new LocalAudioSpeechError(
      400,
      "invalid_configuration",
      "Voice output mode must be browser, auto, or custom."
    )
  }
  return {
    mode: rec.mode,
    ...(typeof rec.baseUrl === "string" ? { baseUrl: rec.baseUrl } : {}),
    ...(typeof rec.modelId === "string" ? { modelId: rec.modelId } : {}),
    ...(typeof rec.voice === "string" ? { voice: rec.voice } : {}),
    ...(typeof rec.speed === "number" && Number.isFinite(rec.speed) ? { speed: rec.speed } : {}),
    ...(typeof rec.autoSpeakAfterVoiceInput === "boolean"
      ? { autoSpeakAfterVoiceInput: rec.autoSpeakAfterVoiceInput }
      : {}),
    ...(typeof rec.credential === "string" ? { credential: rec.credential } : {}),
    ...(rec.clearCredential === true ? { clearCredential: true } : {}),
  }
}

function sendSpeechError(response: ServerResponse, error: unknown): void {
  if (error instanceof WebHostHttpError) {
    sendJson(response, error.statusCode, {
      ok: false,
      kind: "web.audio-speech-error",
      error: {
        code: error.code,
        message: error.message,
      },
    })
    return
  }
  if (error instanceof LocalAudioSpeechError) {
    sendJson(response, error.statusCode, {
      ok: false,
      kind: "web.audio-speech-error",
      error: {
        code: error.code,
        message: error.message,
      },
    })
    return
  }
  sendJson(response, 500, {
    ok: false,
    kind: "web.audio-speech-error",
    error: {
      code: "provider_failed",
      message: error instanceof Error ? error.message : "Speech synthesis failed.",
    },
  })
}

export async function handleAudioSpeechConfigRead(request: {
  readonly audioSpeech: LocalAudioSpeechPort
  readonly response: ServerResponse
}): Promise<void> {
  try {
    const snapshot = await request.audioSpeech.readConfig()
    sendJson(request.response, 200, {
      ok: true,
      kind: "web.audio-speech-config",
      config: snapshot.config,
      readiness: snapshot.readiness,
    })
  } catch (error) {
    sendSpeechError(request.response, error)
  }
}

export async function handleAudioSpeechConfigSave(request: {
  readonly audioSpeech: LocalAudioSpeechPort
  readonly maxBodyBytes: number
  readonly request: IncomingMessage
  readonly response: ServerResponse
}): Promise<void> {
  try {
    const parsed = await readJsonBody(request.request, request.maxBodyBytes)
    const snapshot = await request.audioSpeech.saveConfig(parseSaveRequest(parsed))
    sendJson(request.response, 200, {
      ok: true,
      kind: "web.audio-speech-config",
      config: snapshot.config,
      readiness: snapshot.readiness,
    })
  } catch (error) {
    sendSpeechError(request.response, error)
  }
}

export async function handleAudioSpeechSynthesize(request: {
  readonly audioSpeech: LocalAudioSpeechPort
  readonly maxBodyBytes: number
  readonly request: IncomingMessage
  readonly response: ServerResponse
}): Promise<void> {
  try {
    const parsed = await readJsonBody(request.request, request.maxBodyBytes)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new LocalAudioSpeechError(
        400,
        "invalid_text",
        "Speech synthesis request must be a JSON object."
      )
    }
    const rec = parsed as Record<string, unknown>
    if (typeof rec.text !== "string") {
      throw new LocalAudioSpeechError(400, "invalid_text", "Speech text must be a string.")
    }
    const synthesized = await request.audioSpeech.synthesizeSpeech({
      text: rec.text,
      ...(typeof rec.voice === "string" ? { voice: rec.voice } : {}),
      ...(typeof rec.speed === "number" && Number.isFinite(rec.speed) ? { speed: rec.speed } : {}),
    })
    setWebSecurityHeaders(request.response)
    request.response.statusCode = 200
    request.response.setHeader("content-type", synthesized.mediaType)
    request.response.setHeader("content-length", String(synthesized.content.byteLength))
    request.response.setHeader("cache-control", "no-store")
    request.response.setHeader("x-wanex-speech-model", synthesized.modelId)
    request.response.setHeader("x-wanex-speech-provider", synthesized.providerId)
    request.response.end(synthesized.content)
  } catch (error) {
    sendSpeechError(request.response, error)
  }
}
