import type { JsonValue, ModelDescriptor } from "@wanex/protocol"
import { validateImageOutput } from "../../image-output.js"
import { projectedToolResultText, requirePreparedProviderResource } from "../../replay.js"
import type { PreparedProviderReplayMessage } from "../../types.js"
import { expectRecord, expectString } from "../../utils.js"

interface PendingCall { toolCallId: string; name: string; wireId?: string }

export function geminiReplay(messages: readonly PreparedProviderReplayMessage[], providerId: string, model: ModelDescriptor): JsonValue[] {
  const contents: JsonValue[] = []
  let pending: PendingCall[] = []
  const results = new Map<string, JsonValue>()
  for (const message of messages) {
    if (message.role === "system") continue
    if (message.role === "tool") {
      for (const part of message.content) {
        if (part.type !== "tool_result") throw new Error("Gemini tool message requires results")
        const call = pending.find((item) => item.toolCallId === part.toolCallId)
        if (call === undefined || results.has(part.toolCallId)) throw new Error("unmatched Gemini tool result")
        results.set(part.toolCallId, { functionResponse: {
          name: call.name, ...(call.wireId === undefined ? {} : { id: call.wireId }),
          response: { [part.isError ? "error" : "output"]: JSON.parse(projectedToolResultText(part.content)) as JsonValue }
        } })
      }
      if (pending.length > 0 && results.size === pending.length) {
        contents.push({ role: "user", parts: pending.map((call) => results.get(call.toolCallId)!) })
        pending = []
        results.clear()
      }
      continue
    }
    if (pending.length > 0) throw new Error("missing Gemini tool results")
    const parts = message.content.map((part): JsonValue => {
      const state = scopedState(message, part.id, providerId, model.id)
      let value: Record<string, JsonValue>
      if (part.type === "text" || part.type === "reasoning") {
        if (part.text === undefined) throw new Error("Gemini replay reasoning has no text")
        value = { text: part.text, ...(part.type === "reasoning" ? { thought: true } : {}) }
      } else if (part.type === "resource") {
        if (!model.inputModalities.includes("image")) throw new Error("Gemini model does not accept images")
        const prepared = requirePreparedProviderResource(part)
        validateImageOutput({ type: "image_output", partId: part.id, mimeType: part.mediaType ?? "", bytes: prepared.bytes })
        value = { inlineData: { mimeType: part.mediaType!, data: Buffer.from(prepared.bytes).toString("base64") } }
      } else if (part.type === "tool_call" && message.role === "assistant") {
        if (pending.some((call) => call.toolCallId === part.toolCallId)) throw new Error("duplicate Gemini replay call")
        const wireId = state.functionCallId == null ? undefined : expectString(state.functionCallId, "Gemini replay function ID")
        pending.push({ toolCallId: part.toolCallId, name: part.toolName, ...(wireId === undefined ? {} : { wireId }) })
        value = { functionCall: { name: part.toolName, args: part.input, ...(wireId === undefined ? {} : { id: wireId }) } }
      } else {
        throw new Error("unsupported Gemini replay part")
      }
      if (state.signature !== undefined) value.thoughtSignature = expectString(state.signature, "Gemini replay signature")
      return value
    })
    if (parts.length > 0) contents.push({ role: message.role === "assistant" ? "model" : "user", parts })
  }
  if (pending.length > 0) throw new Error("missing Gemini tool results")
  return contents
}

function scopedState(message: PreparedProviderReplayMessage, partId: string, providerId: string, modelId: string): Record<string, JsonValue> {
  const result: Record<string, JsonValue> = {}
  if (message.role !== "assistant") return result
  for (const state of message.providerState ?? []) {
    if (state.providerId !== providerId || state.modelId !== modelId || typeof state.payload !== "object" || state.payload === null || Array.isArray(state.payload)) continue
    const payload = expectRecord(state.payload, "Gemini replay state")
    if (payload.protocol !== "gemini-generate-content" || payload.partId !== partId) continue
    for (const key of ["signature", "functionCallId"]) {
      if (payload[key] === undefined) continue
      if (result[key] !== undefined && result[key] !== payload[key]) throw new Error("conflicting Gemini replay state")
      result[key] = payload[key] as JsonValue
    }
  }
  return result
}
