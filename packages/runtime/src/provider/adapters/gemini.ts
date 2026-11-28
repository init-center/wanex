import { reasoningRequestFields } from "../reasoning.js"
import type { JsonValue, ModelDescriptor } from "@wanex/protocol"
import { randomUUID } from "node:crypto"
import { ProviderStreamError, providerStreamFailureEvent, providerErrorEvent } from "../errors.js"
import { globalProviderFetch, parseRetryAfter, type ProviderFetch } from "../http.js"
import { decodeImageOutput, IMAGE_OUTPUT_LIMITS, validateImageOutput } from "../image-output.js"
import { assertConversationModelSupported } from "../model-descriptor.js"
import { geminiReplay } from "./gemini/replay.js"
import { geminiFunctionCall, geminiToolRequest } from "./gemini/tools.js"
import { parseServerSentEvents } from "../sse.js"
import type { PreparedProviderReplayMessage, ProviderAdapter, ProviderEvent, ProviderRequest, ProviderUsage } from "../types.js"
import { expectRecord, expectString } from "../utils.js"

export interface GeminiAdapterOptions {
  readonly reasoningOptionId?: string
  readonly providerId: string
  readonly model: ModelDescriptor
  readonly baseUrl: string
  readonly apiKey: string
  readonly fetch?: ProviderFetch
}

export class GeminiAdapter implements ProviderAdapter {
  readonly protocol = { id: "gemini-generate-content" } as const
  readonly outputModalities = ["text", "image"] as const
  readonly providerId: string
  readonly model: ModelDescriptor
  private readonly fetchImpl: ProviderFetch

  constructor(private readonly options: GeminiAdapterOptions) {
    this.providerId = options.providerId
    this.model = assertConversationModelSupported(this.protocol.id, options.model)
    this.fetchImpl = options.fetch ?? globalProviderFetch
  }

  buildReplayMessages(messages: readonly PreparedProviderReplayMessage[]): JsonValue[] {
    return geminiReplay(messages, this.providerId, this.model)
  }

  async *stream(request: ProviderRequest): AsyncIterable<ProviderEvent> {
    if (request.signal?.aborted === true) {
      yield providerErrorEvent({
        providerId: this.providerId,
        modelId: this.model.id,
        error: new Error("aborted"),
        phase: "request",
        signalAborted: true
      })
      return
    }
    const toolRequest = geminiToolRequest(this.model, request)
    const contents = this.buildReplayMessages(request.messages)
    const system = request.messages.filter((message) => message.role === "system").flatMap((message) =>
      message.content.map((part) => {
        if (part.type !== "text") throw new Error("Gemini system input requires text")
        return { text: part.text }
      }))
    const reasoning = reasoningRequestFields(this.model, this.protocol.id, (request.reasoning === undefined ? this.options.reasoningOptionId : request.reasoning.optionId), request.maxOutputTokens)
    let response
    try {
      response = await this.fetchImpl(`${this.options.baseUrl.replace(/\/+$/, "")}/models/${encodeURIComponent(this.model.id)}:streamGenerateContent?alt=sse`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": this.options.apiKey },
        body: JSON.stringify({ contents, ...toolRequest, ...(system.length ? { systemInstruction: { parts: system } } : {}),
          generationConfig: { ...reasoning, responseModalities: (request.outputModalities ?? ["text"]).map((value) => value.toUpperCase()),
            ...(request.maxOutputTokens === undefined ? {} : { maxOutputTokens: request.maxOutputTokens }) } }),
        ...(request.signal === undefined ? {} : { signal: request.signal })
      })
    } catch (error) {
      yield providerErrorEvent({ providerId: this.providerId, modelId: this.model.id,
        error: new Error("Gemini request could not be completed", { cause: error }), phase: "request",
        ...(request.signal === undefined ? {} : { signalAborted: request.signal.aborted }) })
      return
    }
    if (!response.ok) {
      // Error bodies can echo inline data or credentials. Close without exposing them.
      if (response.body !== null) await response.body[Symbol.asyncIterator]().return?.()
      const status = response.status
      const retryAfterMs = parseRetryAfter(response.headers?.get("retry-after"))
      yield { type: "error", error: { providerId: this.providerId, modelId: this.model.id,
        phase: "request", statusCode: status, message: `Gemini request failed (${status})`,
        category: status === 401 ? "authentication" : status === 403 ? "authorization" : status === 404 ? "not_found" : status === 409 ? "conflict" : status === 429 ? "rate_limit" : status >= 500 ? "server" : "invalid_request",
        retryable: status === 408 || status === 409 || status === 429 || status >= 500,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }) } }
      return
    }
    let observed = false
    let index = 0
    let lastPartId: string | undefined
    let textPart: { id: string; thought: boolean } | undefined
    let finishReason: string | undefined
    let callCount = 0
    const callIds = new Set<string>()
    const signatures = new Map<string, string>()
    try {
      if (response.body === null) throw new Error("missing body")
      for await (const data of parseServerSentEvents(response.body, IMAGE_OUTPUT_LIMITS)) {
        const chunk = expectRecord(JSON.parse(data), "Gemini chunk")
        if (chunk.error !== undefined) throw new Error("stream error")
        if (chunk.usageMetadata !== undefined) yield { type: "usage", usage: geminiUsage(chunk.usageMetadata) }
        if (chunk.promptFeedback !== undefined) {
          const feedback = expectRecord(chunk.promptFeedback, "Gemini prompt feedback")
          if (feedback.blockReason !== undefined) throw new Error("prompt blocked")
        }
        if (chunk.candidates === undefined) continue
        if (!Array.isArray(chunk.candidates) || chunk.candidates.length !== 1) throw new Error("expected one candidate")
        const candidate = expectRecord(chunk.candidates[0], "Gemini candidate")
        if (candidate.index !== undefined && candidate.index !== 0) throw new Error("unexpected candidate")
        if (candidate.content !== undefined) {
          if (finishReason !== undefined) throw new Error("content after finish")
          const content = expectRecord(candidate.content, "Gemini content")
          if (content.role !== undefined && content.role !== "model") throw new Error("invalid output role")
          if (!Array.isArray(content.parts)) throw new Error("missing output parts")
          for (const raw of content.parts) {
            observed = true
            const part = expectRecord(raw, "Gemini part")
            if (part.thought !== undefined && typeof part.thought !== "boolean") throw new Error("invalid thought flag")
            if ([part.text, part.inlineData, part.functionCall].filter((value) => value !== undefined).length > 1) throw new Error("ambiguous output part")
            let partId: string
            let functionCallId: string | null | undefined
            if (part.functionCall !== undefined) {
              if (part.thought === true) throw new Error("thought tool call is not executable")
              const call = geminiFunctionCall(part.functionCall, request)
              if (++callCount > 1 && (request.parallelToolCalls === false || !this.model.features.includes("parallel_tool_calls"))) throw new Error("parallel Gemini calls are not allowed")
              const toolCallId = call.id ?? `gemini_${randomUUID()}`
              if (callIds.has(toolCallId)) throw new Error("duplicate Gemini function ID")
              callIds.add(toolCallId)
              const callIndex = index++
              partId = `tool_call_${callIndex}`
              functionCallId = call.id ?? null
              textPart = undefined
              yield { type: "tool_call_start", index: callIndex, toolCallId }
              yield { type: "tool_call_delta", toolCallId, toolNameDelta: call.name, inputJsonDelta: JSON.stringify(call.args) }
              yield { type: "tool_call_end", toolCallId }
            } else if (part.text !== undefined && part.text !== "") {
              const thought = part.thought === true
              // Streaming text is incremental; images and signed parts remain boundaries.
              partId = part.thoughtSignature === undefined && textPart?.thought === thought
                ? textPart.id : `gemini_${index++}`
              textPart = { id: partId, thought }
              yield part.thought === true
                ? { type: "reasoning_delta", partId, delta: expectString(part.text, "Gemini thought"), visibility: "assistant" }
                : { type: "text_delta", partId, delta: expectString(part.text, "Gemini text") }
            } else if (part.inlineData !== undefined) {
              textPart = undefined
              if (part.thought === true) throw new Error("thought image output is not supported")
              partId = `gemini_${index++}`
              const inline = expectRecord(part.inlineData, "Gemini inline image")
              const event = { type: "image_output" as const, partId,
                mimeType: expectString(inline.mimeType, "Gemini image MIME"),
                bytes: decodeImageOutput(expectString(inline.data, "Gemini image data")) }
              validateImageOutput(event)
              yield event
            } else {
              if (lastPartId === undefined || part.thoughtSignature === undefined) throw new Error("unbound output signature")
              partId = lastPartId
            }
            lastPartId = partId
            if (part.inlineData !== undefined || part.thoughtSignature !== undefined || functionCallId !== undefined) {
              textPart = undefined
              const signature = part.thoughtSignature === undefined ? undefined : expectString(part.thoughtSignature, "Gemini signature")
              if (signature !== undefined && (signature.length === 0 || signature.length > 1024 * 1024)) throw new Error("invalid signature size")
              if (signature !== undefined) {
                const previous = signatures.get(partId)
                if (previous !== undefined && previous !== signature) throw new Error("conflicting output signature")
                signatures.set(partId, signature)
              }
              yield { type: "provider_state", state: { providerId: this.providerId, modelId: this.model.id,
                stateKind: "opaque", replayPolicy: "required",
                payload: { protocol: this.protocol.id, partId, ...(signature === undefined ? {} : { signature }),
                  ...(functionCallId === undefined ? {} : { functionCallId }) } } }
            }
          }
        }
        if (candidate.finishReason !== undefined) {
          if (finishReason !== undefined) throw new Error("duplicate finish")
          finishReason = expectString(candidate.finishReason, "Gemini finish")
        }
      }
      if (finishReason === undefined) {
        yield providerErrorEvent({ providerId: this.providerId, modelId: this.model.id,
          error: new Error("Gemini connection closed before finishReason"), phase: "stream" })
        return
      }
      if (callCount === 0 && (request.toolChoice === "required" || typeof request.toolChoice === "object")) throw new Error("required Gemini tool call missing")
      yield { type: "finish", reason: finishReason === "STOP" ? (callCount > 0 ? "tool_calls" : "stop") : finishReason === "MAX_TOKENS" ? "length" :
        ["SAFETY", "IMAGE_SAFETY", "RECITATION", "PROHIBITED_CONTENT"].includes(finishReason) ? "content_filter" : "other" }
    } catch (error) {
      const failure = providerStreamFailureEvent({ providerId: this.providerId, modelId: this.model.id,
        error, ...(request.signal === undefined ? {} : { signalAborted: request.signal.aborted }) })
      const message = failure.error.category === "aborted"
        ? failure.error.message
        : "Gemini stream is incomplete or contains unsupported output"
      throw new ProviderStreamError({ ...failure.error, message }, observed, error)
    }
  }
}

function geminiUsage(value: unknown): ProviderUsage {
  const record = expectRecord(value, "Gemini usage")
  const usage: Record<string, number> = {}
  for (const [wire, key] of [["promptTokenCount", "inputTokens"], ["candidatesTokenCount", "outputTokens"],
    ["thoughtsTokenCount", "reasoningTokens"], ["cachedContentTokenCount", "cacheReadTokens"]]) {
    const count = record[wire!]
    if (count === undefined) continue
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new Error("invalid usage")
    usage[key!] = count
  }
  return usage
}
