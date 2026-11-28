import { automaticOutputLimit } from "../output-policy.js"
import { reasoningRequestFields } from "../reasoning.js"
import type {
  JsonValue,
  MessagePart,
  ModelDescriptor,
  ProviderState,
  ToolCallMessagePart
} from "@wanex/protocol"
import { assertConversationModelSupported } from "../model-descriptor.js"
import {
  providerErrorEvent,
  providerStreamFailureEvent
} from "../errors.js"
import {
  globalProviderFetch,
  httpProviderError,
  type ProviderFetch
} from "../http.js"
import {
  requirePreparedProviderResource,
  projectedToolResultText,
  resourceLabel,
  textContent,
  toolCallsToOpenAI
} from "../replay.js"
import { DEFAULT_PROVIDER_STREAM_LIMITS, parseServerSentEvents } from "../sse.js"
import type {
  ProviderAdapter,
  ProviderEvent,
  ProviderFinishEvent,
  PreparedProviderResourcePart,
  PreparedProviderReplayMessage,
  ProviderRequest,
  ProviderUsage
} from "../types.js"
import {
  expectRecord,
  expectString,
  jsonMetadata,
  optionalNumber,
  optionalString
} from "../utils.js"

export interface OpenAICompatibleAdapterOptions {
  readonly reasoningOptionId?: string
  readonly providerId: string
  readonly model: ModelDescriptor
  readonly baseUrl: string
  readonly apiKey: string
  readonly fetch?: ProviderFetch
}

interface OpenAIToolStreamState {
  readonly index: number
  id: string | undefined
}

export class OpenAICompatibleAdapter implements ProviderAdapter {
  readonly outputModalities = ["text"] as const
  readonly protocol = { id: "openai-chat-completions" } as const
  readonly providerId: string
  readonly model: ModelDescriptor
  readonly defaultMaxOutputTokens: number | undefined
  protected readonly reasoningReplay: "optional" | "required" | "forbidden"
  private readonly baseUrl: string
  private readonly apiKey: string
  private readonly fetchImpl: ProviderFetch

  constructor(private readonly options: OpenAICompatibleAdapterOptions) {
    this.providerId = options.providerId
    this.model = assertConversationModelSupported(
      this.protocol.id,
      options.model
    )
    this.baseUrl = options.baseUrl.replace(/\/+$/, "")
    this.apiKey = options.apiKey
    this.fetchImpl = options.fetch ?? globalProviderFetch
    this.defaultMaxOutputTokens = automaticOutputLimit({ ...options, protocol: "openai-chat-completions" })
    this.reasoningReplay = this.model.behavior?.reasoningReplay ?? "optional"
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

    const maxOutputTokens = request.maxOutputTokens ?? this.defaultMaxOutputTokens
    const reasoning = reasoningRequestFields(this.model, this.protocol.id, (request.reasoning === undefined ? this.options.reasoningOptionId : request.reasoning.optionId), maxOutputTokens)
    let response
    try {
      response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          ...reasoning,
          model: this.model.id,
          messages: this.buildReplayMessages(request.messages),
          stream: true,
          stream_options: { include_usage: true },
          ...openAIToolRequestFields(request),
          ...(maxOutputTokens === undefined
            ? {}
            : this.providerId === "openai" && this.model.reasoning?.kind === "openai-effort"
              ? { max_completion_tokens: maxOutputTokens }
              : { max_tokens: maxOutputTokens })
        }),
        ...(request.signal === undefined ? {} : { signal: request.signal })
      })
    } catch (error) {
      yield providerErrorEvent({
        providerId: this.providerId,
        modelId: this.model.id,
        error,
        phase: "request",
        ...(request.signal === undefined
          ? {}
          : { signalAborted: request.signal.aborted })
      })
      return
    }

    if (!response.ok) {
      yield await httpProviderError({
        response,
        providerId: this.providerId,
        modelId: this.model.id
      })
      return
    }
    if (response.body === null) {
      yield this.protocolError("provider streaming response has no body")
      return
    }

    try {
      yield* this.translateSse(response.body)
    } catch (error) {
      yield providerStreamFailureEvent({
        providerId: this.providerId,
        modelId: this.model.id,
        error,
        ...(request.signal === undefined
          ? {}
          : { signalAborted: request.signal.aborted })
      })
    }
  }

  buildReplayMessages(
    messages: readonly PreparedProviderReplayMessage[]
  ): JsonValue[] {
    // Tool messages cannot carry images, so images returned by a contiguous
    // block of tool results follow it in one user message.
    const wire: JsonValue[] = []
    let toolImages: JsonValue[] = []
    const flushToolImages = (): void => {
      if (toolImages.length === 0) return
      wire.push({
        role: "user",
        content: [
          { type: "text", text: "Images returned by the tool calls above:" },
          ...toolImages
        ]
      })
      toolImages = []
    }
    for (const message of messages) {
      if (message.role !== "tool") flushToolImages()
      wire.push(...this.buildReplayMessage(message, (images) => {
        toolImages = [...toolImages, ...images]
      }))
    }
    flushToolImages()
    return wire
  }

  private buildReplayMessage(
    message: PreparedProviderReplayMessage,
    collectToolImages: (images: readonly JsonValue[]) => void
  ): JsonValue[] {
    const toolCalls = message.content.filter(
      (part): part is ToolCallMessagePart => part.type === "tool_call"
    )
    const toolResults = message.content.filter(
      (part) => part.type === "tool_result"
    )
    if (message.role === "tool") {
      if (toolResults.length !== message.content.length) {
        throw new Error("OpenAI tool replay message contains a non-tool result part")
      }
      return toolResults.map((part) => {
        collectToolImages(openAIToolResultImages(part))
        return {
          role: "tool",
          tool_call_id: part.toolCallId,
          content: projectedToolResultText(part.content)
        }
      })
    }
    const storedReasoningContent = findReasoningContent(
      message,
      this.providerId,
      this.model.id
    )
    const reasoningContent = message.role === "assistant" && this.reasoningReplay !== "forbidden"
      ? storedReasoningContent : undefined
    if (message.role === "assistant" && toolCalls.length === 0 && reasoningContent === undefined &&
        !message.content.some(part => part.type === "resource" || (part.type === "text" && part.text.length > 0))) return []
    if (
      this.reasoningReplay === "required" &&
      message.role === "assistant" &&
      toolCalls.length > 0 &&
      storedReasoningContent === undefined
    ) {
      throw new MissingRequiredProviderStateError(
        `${this.providerId} assistant tool call requires reasoning state for same-model replay`
      )
    }
    return [{
      role: message.role,
      content: openAIMessageContent(message),
      ...(reasoningContent === undefined
        ? {}
        : { reasoning_content: reasoningContent }),
      ...(toolCalls.length === 0 ? {} : { tool_calls: toolCallsToOpenAI(toolCalls) })
    }]
  }

  private async *translateSse(
    body: AsyncIterable<Uint8Array | string>
  ): AsyncIterable<ProviderEvent> {
    const tools = new Map<number, OpenAIToolStreamState>()
    let finish: ProviderFinishEvent | undefined
    let reasoning = ""
    let done = false

    for await (const data of parseServerSentEvents(body, DEFAULT_PROVIDER_STREAM_LIMITS)) {
      if (data === "[DONE]") {
        done = true
        break
      }
      const chunk = expectRecord(JSON.parse(data), "OpenAI stream chunk")
      const usage = normalizeOpenAIUsage(chunk.usage)
      if (usage !== undefined) {
        yield { type: "usage", usage }
      }
      const choices = Array.isArray(chunk.choices) ? chunk.choices : []
      for (const rawChoice of choices) {
        const choice = expectRecord(rawChoice, "OpenAI stream choice")
        const delta = expectRecord(choice.delta ?? {}, "OpenAI stream delta")
        const content = optionalString(delta.content, "OpenAI delta content")
        if (content !== undefined && content.length > 0) {
          yield { type: "text_delta", partId: "text_0", delta: content }
        }
        const reasoningDelta = optionalString(
          delta.reasoning_content ?? delta.reasoning,
          "OpenAI reasoning delta"
        )
        if (reasoningDelta !== undefined && reasoningDelta.length > 0) {
          reasoning += reasoningDelta
          yield {
            type: "reasoning_delta",
            partId: "reasoning_0",
            delta: reasoningDelta,
            visibility: "assistant"
          }
        }
        const toolDeltas = Array.isArray(delta.tool_calls) ? delta.tool_calls : []
        for (const rawTool of toolDeltas) {
          const tool = expectRecord(rawTool, "OpenAI tool-call delta")
          const index = optionalNumber(tool.index, "OpenAI tool-call index")
          if (index === undefined || !Number.isSafeInteger(index) || index < 0) {
            throw new Error("OpenAI tool-call index must be a non-negative integer")
          }
          let state = tools.get(index)
          const id = optionalString(tool.id, "OpenAI tool-call id")
          if (state === undefined) {
            if (id === undefined || id.length === 0) {
              throw new Error("OpenAI tool-call start requires id")
            }
            state = { index, id }
            tools.set(index, state)
            yield { type: "tool_call_start", index, toolCallId: id }
          } else if (id !== undefined && id !== state.id) {
            throw new Error("OpenAI tool-call id changed during streaming")
          }
          const fn = expectRecord(tool.function ?? {}, "OpenAI tool-call function")
          const name = optionalString(fn.name, "OpenAI tool name delta")
          const input = optionalString(fn.arguments, "OpenAI tool input delta")
          if ((name !== undefined && name.length > 0) || input !== undefined) {
            yield {
              type: "tool_call_delta",
              toolCallId: state.id!,
              ...(name === undefined || name.length === 0 ? {} : { toolNameDelta: name }),
              ...(input === undefined ? {} : { inputJsonDelta: input })
            }
          }
        }
        const rawFinish = optionalString(choice.finish_reason, "OpenAI finish reason")
        if (rawFinish !== undefined) {
          finish = normalizeFinish(rawFinish)
        }
      }
    }

    if (finish === undefined) {
      yield done ? this.protocolError("OpenAI stream ended without finish_reason")
        : providerErrorEvent({ providerId: this.providerId, modelId: this.model.id,
            error: new Error("OpenAI connection closed before finish_reason"), phase: "stream" })
      return
    }
    for (const tool of [...tools.values()].sort((a, b) => a.index - b.index)) {
      yield { type: "tool_call_end", toolCallId: tool.id! }
    }
    if (reasoning.length > 0) {
      const state: ProviderState = {
        providerId: this.providerId,
        modelId: this.model.id,
        stateKind: "reasoning",
        replayPolicy: this.reasoningReplay,
        payload: { reasoning_content: reasoning }
      }
      yield { type: "provider_state", partId: "reasoning_0", state }
    } else if (this.reasoningReplay === "required") {
      // A complete response can contain text or tools without reasoning tokens.
      // Record that explicit absence so replay can distinguish it from lost state.
      yield {
        type: "provider_state",
        state: {
          providerId: this.providerId,
          modelId: this.model.id,
          stateKind: "reasoning",
          replayPolicy: this.reasoningReplay,
          payload: { reasoning_content: "" }
        }
      }
    }
    yield finish
  }

  private protocolError(message: string): ProviderEvent {
    return {
      type: "error",
      error: {
        category: "protocol",
        message,
        retryable: false,
        providerId: this.providerId,
        modelId: this.model.id,
        phase: "stream"
      }
    }
  }
}

function openAIToolResultImages(
  part: Extract<PreparedProviderReplayMessage["content"][number], { type: "tool_result" }>
): JsonValue[] {
  return part.content.flatMap((item): JsonValue[] => {
    if (item.type !== "resource" || !("bytes" in item) || !(item.bytes instanceof Uint8Array)) {
      return []
    }
    return [
      { type: "text", text: `Tool call ${part.toolCallId} returned ${resourceLabel(item)}` },
      {
        type: "image_url",
        image_url: {
          url: `data:${item.mediaType};base64,${Buffer.from(item.bytes).toString("base64")}`
        }
      }
    ]
  })
}

function openAIMessageContent(message: PreparedProviderReplayMessage): JsonValue {
  const resources = message.content.filter((part) => part.type === "resource")
  if (resources.length === 0) {
    return textContent(message.content)
  }
  if (message.role !== "user") {
    throw new Error("OpenAI resource input is only valid in user messages")
  }
  return message.content.flatMap((part): JsonValue[] => {
    if (part.type === "text") {
      return [{ type: "text", text: part.text }]
    }
    if (part.type !== "resource") {
      throw new Error(`OpenAI user resource message contains invalid part: ${part.type}`)
    }
    const prepared = requirePreparedProviderResource(part)
    if (
      prepared.kind !== "image" ||
      prepared.mediaType?.startsWith("image/") !== true
    ) {
      throw new Error(
        `OpenAI chat adapter does not support ${prepared.kind} resource input: ${prepared.resourceId}`
      )
    }
    return [
      { type: "text", text: resourceLabel(prepared) },
      {
        type: "image_url",
        image_url: {
          url: `data:${prepared.mediaType};base64,${Buffer.from(prepared.bytes).toString("base64")}`
        }
      }
    ]
  })
}

export class MissingRequiredProviderStateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "MissingRequiredProviderStateError"
  }
}

function normalizeOpenAIUsage(value: unknown): ProviderUsage | undefined {
  if (value === undefined || value === null) {
    return undefined
  }
  const usage = expectRecord(value, "OpenAI usage")
  const details =
    (usage.completion_tokens_details ?? usage.output_tokens_details) === undefined
      ? undefined
      : expectRecord(usage.completion_tokens_details ?? usage.output_tokens_details, "OpenAI output token details")
  const promptDetails = usage.prompt_tokens_details === undefined ? undefined
    : expectRecord(usage.prompt_tokens_details, "OpenAI prompt token details")
  return {
    ...optionalToken(usage.prompt_tokens, "inputTokens", "OpenAI prompt tokens"),
    ...optionalToken(usage.completion_tokens, "outputTokens", "OpenAI completion tokens"),
    ...optionalToken(details?.reasoning_tokens, "reasoningTokens", "OpenAI reasoning tokens"),
    ...optionalToken(usage.prompt_cache_hit_tokens ?? promptDetails?.cached_tokens, "cacheReadTokens", "OpenAI cache tokens"),
    ...metadataField(jsonMetadata(usage, [
      "prompt_tokens",
      "completion_tokens",
      "total_tokens",
      "output_tokens_details",
      "prompt_cache_hit_tokens"
    ]))
  }
}

function optionalToken(value: unknown, key: keyof ProviderUsage, label: string) {
  const token = optionalNumber(value, label)
  return token === undefined ? {} : { [key]: token }
}

function metadataField(metadata: ProviderUsage["metadata"]) {
  return metadata === undefined ? {} : { metadata }
}

function normalizeFinish(rawReason: string): ProviderFinishEvent {
  return {
    type: "finish",
    reason:
      rawReason === "stop"
        ? "stop"
        : rawReason === "length"
          ? "length"
          : rawReason === "tool_calls" || rawReason === "function_call"
            ? "tool_calls"
            : rawReason === "content_filter"
              ? "content_filter"
              : "other",
    rawReason
  }
}

function findReasoningContent(
  message: PreparedProviderReplayMessage,
  providerId: string,
  modelId: string
): string | undefined {
  for (const part of message.content) {
    if (part.type !== "reasoning") {
      continue
    }
    const state = part.providerState
    if (state?.providerId !== providerId || state.modelId !== modelId || state.stateKind !== "reasoning" || state.replayPolicy === "forbidden") {
      continue
    }
    const payload = expectRecord(state.payload, "provider reasoning state")
    return expectString(payload.reasoning_content, "reasoning_content")
  }
  for (const state of message.providerState ?? []) {
    if (state.providerId !== providerId || state.modelId !== modelId || state.stateKind !== "reasoning" || state.replayPolicy === "forbidden") {
      continue
    }
    const payload = expectRecord(state.payload, "provider reasoning state")
    return expectString(payload.reasoning_content, "reasoning_content")
  }
  return undefined
}

function openAIToolRequestFields(request: ProviderRequest) {
  const tools = request.tools ?? []
  if (tools.length === 0) {
    return {}
  }
  return {
    tools: tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema
      }
    })),
    tool_choice: openAIToolChoice(request.toolChoice ?? "auto"),
    ...(request.parallelToolCalls === undefined
      ? {}
      : { parallel_tool_calls: request.parallelToolCalls })
  }
}

function openAIToolChoice(choice: NonNullable<ProviderRequest["toolChoice"]>) {
  return typeof choice === "string"
    ? choice
    : { type: "function", function: { name: choice.name } }
}
