import { automaticOutputLimit } from "../output-policy.js"
import { reasoningRequestFields } from "../reasoning.js"
import type {
  JsonValue,
  ModelDescriptor,
  ProviderState,
  ToolCallMessagePart
} from "@wanex/protocol"
import { assertConversationModelSupported } from "../model-descriptor.js"
import {
  protocolProviderError,
  providerErrorEvent,
  providerStreamFailureEvent
} from "../errors.js"
import {
  globalProviderFetch,
  httpProviderError,
  type ProviderFetch
} from "../http.js"
import {
  projectedToolResultText,
  requirePreparedProviderResource,
  resourceLabel,
  textContent
} from "../replay.js"
import { DEFAULT_PROVIDER_STREAM_LIMITS, parseServerSentEvents } from "../sse.js"
import type {
  PreparedProviderReplayMessage,
  PreparedProviderResourcePart,
  ProviderAdapter,
  ProviderEvent,
  ProviderFinishEvent,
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
import { MissingRequiredProviderStateError } from "./openai-compatible.js"

export interface OpenAIResponsesAdapterOptions {
  readonly reasoningOptionId?: string
  readonly providerId: string
  readonly model: ModelDescriptor
  readonly baseUrl: string
  readonly apiKey: string
  readonly fetch?: ProviderFetch
}

interface ResponsesToolStreamState {
  readonly index: number
  readonly callId: string
  readonly itemId: string | undefined
  receivedArguments: boolean
  ended: boolean
}

export class OpenAIResponsesAdapter implements ProviderAdapter {
  readonly outputModalities = ["text"] as const
  readonly protocol = { id: "openai-responses" } as const
  readonly providerId: string
  readonly model: ModelDescriptor
  readonly defaultMaxOutputTokens: number | undefined
  protected readonly reasoningReplay: "optional" | "required" | "forbidden"
  private readonly baseUrl: string
  private readonly apiKey: string
  private readonly fetchImpl: ProviderFetch

  constructor(private readonly options: OpenAIResponsesAdapterOptions) {
    this.providerId = options.providerId
    this.model = assertConversationModelSupported(
      this.protocol.id,
      options.model
    )
    this.baseUrl = options.baseUrl.replace(/\/+$/, "")
    this.apiKey = options.apiKey
    this.fetchImpl = options.fetch ?? globalProviderFetch
    this.defaultMaxOutputTokens = automaticOutputLimit({
      ...options,
      protocol: "openai-responses"
    })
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
    const reasoning = reasoningRequestFields(
      this.model,
      this.protocol.id,
      request.reasoning === undefined
        ? this.options.reasoningOptionId
        : request.reasoning.optionId,
      maxOutputTokens
    )
    const body: Record<string, unknown> = {
      model: this.model.id,
      input: this.buildReplayMessages(request.messages),
      stream: true,
      store: false,
      include: ["reasoning.encrypted_content"],
      ...reasoning,
      ...responsesToolRequestFields(request),
      ...(maxOutputTokens === undefined
        ? {}
        : { max_output_tokens: maxOutputTokens })
    }

    let response
    try {
      response = await this.fetchImpl(`${this.baseUrl}/responses`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json"
        },
        body: JSON.stringify(body),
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
      yield {
        type: "error",
        error: protocolProviderError({
          providerId: this.providerId,
          modelId: this.model.id,
          message: "OpenAI Responses stream had no response body"
        })
      }
      return
    }

    const toolByOutputIndex = new Map<number, ResponsesToolStreamState>()
    const toolByItemId = new Map<string, ResponsesToolStreamState>()
    let nextToolIndex = 0
    let finished = false
    let emittedToolCalls = false

    try {
      for await (const data of parseServerSentEvents(response.body, DEFAULT_PROVIDER_STREAM_LIMITS)) {
        if (data === "[DONE]") break
        if (data.trim().length === 0) continue
        const payload = expectRecord(JSON.parse(data), "responses SSE event")
        const eventType = optionalString(payload.type, "responses event type")
        if (eventType === undefined) continue

        if (eventType === "response.output_text.delta") {
          const delta = expectString(payload.delta, "output_text delta")
          if (delta.length > 0) {
            const outputIndex = optionalNumber(payload.output_index, "responses output_index") ?? 0
            const contentIndex = optionalNumber(payload.content_index, "responses content_index") ?? 0
            yield {
              type: "text_delta",
              partId: `responses_text_${outputIndex}_${contentIndex}`,
              delta
            }
          }
          continue
        }

        if (
          eventType === "response.reasoning_summary_text.delta" ||
          eventType === "response.reasoning_text.delta"
        ) {
          const delta = expectString(payload.delta, "reasoning delta")
          if (delta.length > 0) {
            const outputIndex = optionalNumber(payload.output_index, "responses output_index") ?? 0
            const summaryIndex = optionalNumber(payload.summary_index, "responses summary_index") ?? 0
            yield {
              type: "reasoning_delta",
              partId: `responses_reasoning_${outputIndex}_${summaryIndex}`,
              delta
            }
          }
          continue
        }

        if (eventType === "response.output_item.added") {
          const item = expectRecord(payload.item, "responses output_item.added item")
          if (optionalString(item.type, "responses output_item type") === "function_call") {
            const outputIndex = optionalNumber(payload.output_index, "responses output_index") ?? nextToolIndex
            const callId = expectString(item.call_id, "responses function_call call_id")
            const name = expectString(item.name, "responses function_call name")
            const itemId = optionalString(item.id, "responses function_call id")
            const toolState: ResponsesToolStreamState = {
              index: nextToolIndex++,
              callId,
              itemId,
              receivedArguments: false,
              ended: false
            }
            toolByOutputIndex.set(outputIndex, toolState)
            if (itemId !== undefined) toolByItemId.set(itemId, toolState)
            emittedToolCalls = true
            yield {
              type: "tool_call_start",
              index: toolState.index,
              toolCallId: callId
            }
            yield {
              type: "tool_call_delta",
              toolCallId: callId,
              toolNameDelta: name
            }
            const initialArgs = optionalString(item.arguments, "responses function_call arguments")
            if (initialArgs !== undefined && initialArgs.length > 0) {
              toolState.receivedArguments = true
              yield {
                type: "tool_call_delta",
                toolCallId: callId,
                inputJsonDelta: initialArgs
              }
            }
          }
          continue
        }

        if (eventType === "response.function_call_arguments.delta") {
          const delta = expectString(payload.delta, "function_call arguments delta")
          const toolState = resolveToolState(payload, toolByOutputIndex, toolByItemId)
          if (toolState !== undefined && delta.length > 0) {
            toolState.receivedArguments = true
            yield {
              type: "tool_call_delta",
              toolCallId: toolState.callId,
              inputJsonDelta: delta
            }
          }
          continue
        }

        if (eventType === "response.output_item.done") {
          const item = expectRecord(payload.item, "responses output_item.done item")
          const itemType = optionalString(item.type, "responses output_item type")
          if (itemType === "function_call") {
            const toolState = resolveToolState(payload, toolByOutputIndex, toolByItemId)
            if (toolState !== undefined && !toolState.ended) {
              const doneArgs = optionalString(item.arguments, "responses function_call arguments")
              if (!toolState.receivedArguments && doneArgs !== undefined && doneArgs.length > 0) {
                toolState.receivedArguments = true
                yield {
                  type: "tool_call_delta",
                  toolCallId: toolState.callId,
                  inputJsonDelta: doneArgs
                }
              }
              toolState.ended = true
              yield {
                type: "tool_call_end",
                toolCallId: toolState.callId
              }
            } else if (toolState === undefined) {
              const callId = expectString(item.call_id, "responses function_call call_id")
              const name = expectString(item.name, "responses function_call name")
              const args = optionalString(item.arguments, "responses function_call arguments") ?? "{}"
              emittedToolCalls = true
              yield {
                type: "tool_call_start",
                index: nextToolIndex++,
                toolCallId: callId
              }
              yield {
                type: "tool_call_delta",
                toolCallId: callId,
                toolNameDelta: name,
                ...(args.length > 0 ? { inputJsonDelta: args } : {})
              }
              yield {
                type: "tool_call_end",
                toolCallId: callId
              }
            }
            continue
          }
          if (itemType === "reasoning") {
            const sanitizedItem = sanitizeReasoningItemForReplay(item)
            if (sanitizedItem !== undefined) {
              const state: ProviderState = {
                providerId: this.providerId,
                modelId: this.model.id,
                stateKind: "reasoning",
                replayPolicy:
                  this.reasoningReplay === "required"
                    ? "required"
                    : this.reasoningReplay === "forbidden"
                      ? "forbidden"
                      : "optional",
                payload: {
                  protocol: "openai-responses",
                  item: sanitizedItem
                }
              }
              yield { type: "provider_state", state }
            }
          }
          continue
        }

        if (eventType === "response.completed" || eventType === "response.incomplete") {
          const responseObj = expectRecord(payload.response, `${eventType} response`)
          const responseId = optionalString(responseObj.id, "responses response id")
          if (responseId !== undefined) {
            yield {
              type: "provider_state",
              state: {
                providerId: this.providerId,
                modelId: this.model.id,
                stateKind: "response_id",
                replayPolicy: "optional",
                payload: {
                  protocol: "openai-responses",
                  responseId
                }
              }
            }
          }
          for (const toolState of toolByOutputIndex.values()) {
            if (!toolState.ended) {
              toolState.ended = true
              yield { type: "tool_call_end", toolCallId: toolState.callId }
            }
          }
          const usage = parseResponsesUsage(responseObj.usage)
          if (usage !== undefined) {
            yield { type: "usage", usage }
          }
          const finish = parseResponsesFinish(eventType, responseObj, emittedToolCalls)
          finished = true
          yield finish
          continue
        }

        if (eventType === "response.failed" || eventType === "error") {
          const detail = extractResponsesFailureMessage(payload)
          yield {
            type: "error",
            error: {
              category: "server",
              message: detail,
              retryable: false,
              providerId: this.providerId,
              modelId: this.model.id,
              phase: "stream"
            }
          }
          return
        }
      }

      if (!finished) {
        yield {
          type: "error",
          error: protocolProviderError({
            providerId: this.providerId,
            modelId: this.model.id,
            message: "OpenAI Responses stream ended without a terminal response event"
          })
        }
      }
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
    const items: JsonValue[] = []
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index]!
      if (message.role === "system") {
        const text = textContent(message.content)
        if (text.length > 0) {
          items.push({
            type: "message",
            role: "system",
            content: [{ type: "input_text", text }]
          })
        }
        continue
      }
      if (message.role === "user") {
        const content = responsesUserContent(message)
        if (content.length > 0) {
          items.push({
            type: "message",
            role: "user",
            content
          })
        }
        continue
      }
      if (message.role === "assistant") {
        const toolCalls = message.content.filter(
          (part): part is ToolCallMessagePart => part.type === "tool_call"
        )
        const reasoningItems =
          this.reasoningReplay === "forbidden"
            ? []
            : findResponsesReasoningItems(message, this.providerId, this.model.id)
        if (
          this.reasoningReplay === "required" &&
          toolCalls.length > 0 &&
          reasoningItems.length === 0
        ) {
          throw new MissingRequiredProviderStateError(
            `${this.providerId} assistant tool call requires Responses reasoning state for same-model replay`
          )
        }
        for (const reasoningItem of reasoningItems) {
          items.push(reasoningItem)
        }
        const assistantText = textContent(message.content)
        if (assistantText.length > 0) {
          items.push({
            type: "message",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: assistantText }]
          })
        }
        for (const call of toolCalls) {
          items.push({
            type: "function_call",
            call_id: call.toolCallId,
            name: call.toolName,
            arguments: JSON.stringify(call.input)
          })
        }
        continue
      }
      if (message.role === "tool") {
        const followUpImages: PreparedProviderResourcePart[] = []
        for (const part of message.content) {
          if (part.type !== "tool_result") continue
          items.push({
            type: "function_call_output",
            call_id: part.toolCallId,
            output: projectedToolResultText(part.content)
          })
          for (const item of part.content) {
            if (
              item.type === "resource" &&
              item.kind === "image" &&
              item.bytes instanceof Uint8Array
            ) {
              followUpImages.push({
                type: "resource",
                id: `${part.id}_${item.resourceId}`,
                resourceId: item.resourceId,
                sha256: item.sha256,
                sizeBytes: item.sizeBytes,
                kind: item.kind,
                ...(item.mediaType === undefined ? {} : { mediaType: item.mediaType }),
                bytes: item.bytes
              })
            }
          }
        }
        if (followUpImages.length > 0) {
          items.push({
            type: "message",
            role: "user",
            content: followUpImages.flatMap((image): JsonValue[] => {
              const prepared = requirePreparedProviderResource(image)
              return [
                { type: "input_text", text: resourceLabel(prepared) },
                {
                  type: "input_image",
                  image_url: `data:${prepared.mediaType};base64,${Buffer.from(prepared.bytes).toString("base64")}`
                }
              ]
            })
          })
        }
      }
    }
    return items
  }
}

function responsesUserContent(
  message: PreparedProviderReplayMessage
): JsonValue[] {
  return message.content.flatMap((part): JsonValue[] => {
    if (part.type === "text") {
      return [{ type: "input_text", text: part.text }]
    }
    if (part.type !== "resource") return []
    const prepared = requirePreparedProviderResource(part)
    const data = Buffer.from(prepared.bytes).toString("base64")
    const label = { type: "input_text", text: resourceLabel(prepared) }
    if (prepared.kind === "image") {
      return [
        label,
        {
          type: "input_image",
          image_url: `data:${prepared.mediaType};base64,${data}`
        }
      ]
    }
    if (
      prepared.kind === "document" &&
      prepared.mediaType === "application/pdf"
    ) {
      return [
        label,
        {
          type: "input_file",
          filename: `${prepared.resourceId}.pdf`,
          file_data: `data:application/pdf;base64,${data}`
        }
      ]
    }
    throw new Error(
      `OpenAI Responses adapter does not support ${prepared.kind} resource input: ${prepared.resourceId}`
    )
  })
}

function responsesToolRequestFields(
  request: ProviderRequest
): Record<string, unknown> {
  if (request.tools === undefined || request.tools.length === 0) return {}
  return {
    tools: request.tools.map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema
    })),
    ...(request.toolChoice === undefined
      ? {}
      : {
          tool_choice:
            typeof request.toolChoice === "string"
              ? request.toolChoice
              : { type: "function", name: request.toolChoice.name }
        }),
    ...(request.parallelToolCalls === undefined
      ? {}
      : { parallel_tool_calls: request.parallelToolCalls })
  }
}

function resolveToolState(
  payload: Record<string, unknown>,
  byIndex: Map<number, ResponsesToolStreamState>,
  byItemId: Map<string, ResponsesToolStreamState>
): ResponsesToolStreamState | undefined {
  const itemId = optionalString(payload.item_id, "responses item_id")
  if (itemId !== undefined && byItemId.has(itemId)) {
    return byItemId.get(itemId)
  }
  const outputIndex = optionalNumber(payload.output_index, "responses output_index")
  if (outputIndex !== undefined && byIndex.has(outputIndex)) {
    return byIndex.get(outputIndex)
  }
  return undefined
}

function sanitizeReasoningItemForReplay(
  item: Record<string, unknown>
): JsonValue | undefined {
  const encrypted = optionalString(
    item.encrypted_content,
    "responses reasoning encrypted_content"
  )
  const summary = Array.isArray(item.summary) ? item.summary : undefined
  if (encrypted === undefined && (summary === undefined || summary.length === 0)) {
    return undefined
  }
  const id = optionalString(item.id, "responses reasoning id")
  const result: Record<string, JsonValue> = {
    type: "reasoning",
    ...(id === undefined ? {} : { id }),
    summary: (summary ?? []) as JsonValue,
    ...(encrypted === undefined ? {} : { encrypted_content: encrypted })
  }
  return result
}

function findResponsesReasoningItems(
  message: PreparedProviderReplayMessage,
  providerId: string,
  modelId: string
): JsonValue[] {
  const items: JsonValue[] = []
  for (const state of message.providerState ?? []) {
    if (
      state.providerId !== providerId ||
      state.modelId !== modelId ||
      state.stateKind !== "reasoning" ||
      state.replayPolicy === "forbidden"
    ) {
      continue
    }
    if (
      state.payload !== null &&
      typeof state.payload === "object" &&
      !Array.isArray(state.payload)
    ) {
      const payload = state.payload as Readonly<Record<string, JsonValue>>
      if (
        payload.protocol === "openai-responses" &&
        payload.item !== undefined &&
        payload.item !== null &&
        typeof payload.item === "object" &&
        !Array.isArray(payload.item)
      ) {
        items.push(payload.item)
      }
    }
  }
  return items
}

function parseResponsesUsage(raw: unknown): ProviderUsage | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined
  }
  const record = raw as Record<string, unknown>
  const inputTokens = optionalNumber(record.input_tokens, "responses input_tokens")
  const outputTokens = optionalNumber(record.output_tokens, "responses output_tokens")
  const inputDetails =
    record.input_tokens_details !== null &&
    typeof record.input_tokens_details === "object" &&
    !Array.isArray(record.input_tokens_details)
      ? (record.input_tokens_details as Record<string, unknown>)
      : undefined
  const outputDetails =
    record.output_tokens_details !== null &&
    typeof record.output_tokens_details === "object" &&
    !Array.isArray(record.output_tokens_details)
      ? (record.output_tokens_details as Record<string, unknown>)
      : undefined
  const cacheReadTokens = optionalNumber(
    inputDetails?.cached_tokens,
    "responses cached_tokens"
  )
  const reasoningTokens = optionalNumber(
    outputDetails?.reasoning_tokens,
    "responses reasoning_tokens"
  )
  const metadata = jsonMetadata(record, ["input_tokens", "output_tokens"])
  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    cacheReadTokens === undefined &&
    reasoningTokens === undefined
  ) {
    return undefined
  }
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    ...(metadata === undefined ? {} : { metadata })
  }
}

function parseResponsesFinish(
  eventType: string,
  responseObj: Record<string, unknown>,
  emittedToolCalls: boolean
): ProviderFinishEvent {
  if (eventType === "response.incomplete") {
    const details =
      responseObj.incomplete_details !== null &&
      typeof responseObj.incomplete_details === "object" &&
      !Array.isArray(responseObj.incomplete_details)
        ? (responseObj.incomplete_details as Record<string, unknown>)
        : undefined
    const rawReason =
      optionalString(details?.reason, "responses incomplete reason") ?? "incomplete"
    const reason: ProviderFinishEvent["reason"] =
      rawReason === "max_output_tokens"
        ? "length"
        : rawReason === "content_filter"
          ? "content_filter"
          : "other"
    return { type: "finish", reason, rawReason }
  }
  if (emittedToolCalls) {
    return { type: "finish", reason: "tool_calls", rawReason: "completed" }
  }
  return { type: "finish", reason: "stop", rawReason: "completed" }
}

function extractResponsesFailureMessage(payload: Record<string, unknown>): string {
  const nestedError =
    payload.error !== null &&
    typeof payload.error === "object" &&
    !Array.isArray(payload.error)
      ? (payload.error as Record<string, unknown>)
      : payload.response !== null &&
          typeof payload.response === "object" &&
          !Array.isArray(payload.response) &&
          (payload.response as Record<string, unknown>).error !== null &&
          typeof (payload.response as Record<string, unknown>).error === "object"
        ? ((payload.response as Record<string, unknown>).error as Record<string, unknown>)
        : undefined
  return (
    optionalString(nestedError?.message, "responses error message") ??
    optionalString(payload.message, "responses failure message") ??
    "OpenAI Responses request failed"
  )
}
