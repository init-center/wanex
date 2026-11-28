import type { RuntimeAbortSignal } from "@wanex/protocol"
import type { ProviderStreamBody } from "./sse.js"
import type { ProviderErrorEvent } from "./types.js"

export interface ProviderFetch {
  (
    input: string,
    init: {
      readonly method: "POST"
      readonly headers: Readonly<Record<string, string>>
      readonly body: string
      readonly signal?: RuntimeAbortSignal
    }
  ): Promise<ProviderFetchResponse>
}

export interface ProviderFetchResponse {
  readonly ok: boolean
  readonly status: number
  readonly statusText: string
  readonly body: ProviderStreamBody | null
  readonly headers?: { get(name: string): string | null }
  text(): Promise<string>
}

export function globalProviderFetch(
  input: string,
  init: Parameters<ProviderFetch>[1]
): Promise<ProviderFetchResponse> {
  const fetchImpl = (globalThis as unknown as { readonly fetch?: ProviderFetch }).fetch
  if (fetchImpl === undefined) {
    throw new Error("global fetch is not available")
  }
  return fetchImpl(input, init)
}

const MAX_HTTP_ERROR_BODY_BYTES = 8_192

export async function httpProviderError(options: {
  readonly response: ProviderFetchResponse
  readonly providerId: string
  readonly modelId: string
}): Promise<ProviderErrorEvent> {
  const status = options.response.status
  const retryAfter = options.response.headers?.get("retry-after")
  const retryAfterMs = parseRetryAfter(retryAfter)
  const bodyText = await readBoundedErrorBody(options.response)
  return {
    type: "error",
    error: {
      category:
        status === 401
          ? "authentication"
          : status === 403
            ? "authorization"
            : status === 404
              ? "not_found"
              : status === 409
                ? "conflict"
                : status === 429
                  ? "rate_limit"
                  : status >= 500
                    ? "server"
                    : "invalid_request",
      message: `provider request failed: ${status} ${options.response.statusText} ${bodyText}`.trim(),
      retryable: status === 408 || status === 409 || status === 429 || status >= 500,
      providerId: options.providerId,
      modelId: options.modelId,
      phase: "request",
      statusCode: status,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs })
    }
  }
}

async function readBoundedErrorBody(
  response: ProviderFetchResponse
): Promise<string> {
  if (response.body === null) {
    const text = await response.text()
    return text.length > MAX_HTTP_ERROR_BODY_BYTES
      ? `${text.slice(0, MAX_HTTP_ERROR_BODY_BYTES)}…`
      : text
  }
  const chunks: Uint8Array[] = []
  let total = 0
  let truncated = false
  const encoder = new TextEncoder()
  const iterator = response.body[Symbol.asyncIterator]()
  try {
    while (true) {
      const { value, done } = await iterator.next()
      if (done) break
      const bytes = typeof value === "string" ? encoder.encode(value) : value
      const remaining = MAX_HTTP_ERROR_BODY_BYTES - total
      if (bytes.byteLength >= remaining) {
        if (remaining > 0) chunks.push(bytes.subarray(0, remaining))
        total = MAX_HTTP_ERROR_BODY_BYTES
        truncated = bytes.byteLength > remaining
        await iterator.return?.()
        break
      }
      chunks.push(bytes)
      total += bytes.byteLength
    }
  } catch {
    await iterator.return?.().catch(() => {})
  }
  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  const text = new TextDecoder().decode(combined)
  return truncated ? `${text}…` : text
}

export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (value === null || value === undefined || value.length === 0) {
    return undefined
  }
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000)
  }
  const at = Date.parse(value)
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now())
}
