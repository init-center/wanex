import type { RuntimeAbortSignal } from "@wanex/protocol"
import {
  protocolProviderError,
  providerErrorEvent,
  providerStreamFailureEvent
} from "./errors.js"
import { httpProviderError, type ProviderFetch } from "./http.js"
import type { ProviderStreamBody } from "./sse.js"
import type { ProviderEvent } from "./types.js"

export async function* streamProviderSse(options: {
  readonly providerId: string
  readonly modelId: string
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: string | (() => string)
  readonly signal: RuntimeAbortSignal | undefined
  readonly fetchImpl: ProviderFetch
  readonly missingBodyMessage: string
  readonly translate: (body: ProviderStreamBody) => AsyncIterable<ProviderEvent>
}): AsyncIterable<ProviderEvent> {
  if (options.signal?.aborted === true) {
    yield providerErrorEvent({
      providerId: options.providerId,
      modelId: options.modelId,
      error: new Error("aborted"),
      phase: "request",
      signalAborted: true
    })
    return
  }

  let response
  try {
    const requestBody =
      typeof options.body === "function" ? options.body() : options.body
    response = await options.fetchImpl(options.url, {
      method: "POST",
      headers: options.headers,
      body: requestBody,
      ...(options.signal === undefined ? {} : { signal: options.signal })
    })
  } catch (error) {
    yield providerErrorEvent({
      providerId: options.providerId,
      modelId: options.modelId,
      error,
      phase: "request",
      ...(options.signal === undefined
        ? {}
        : { signalAborted: options.signal.aborted })
    })
    return
  }

  if (!response.ok) {
    yield await httpProviderError({
      response,
      providerId: options.providerId,
      modelId: options.modelId
    })
    return
  }

  if (response.body === null) {
    yield {
      type: "error",
      error: protocolProviderError({
        providerId: options.providerId,
        modelId: options.modelId,
        message: options.missingBodyMessage
      })
    }
    return
  }

  try {
    yield* options.translate(response.body)
  } catch (error) {
    yield providerStreamFailureEvent({
      providerId: options.providerId,
      modelId: options.modelId,
      error,
      ...(options.signal === undefined
        ? {}
        : { signalAborted: options.signal.aborted })
    })
  }
}
