import { ProviderStreamError } from "./errors.js"
import type { ProviderAdapter, ProviderEvent, ProviderRequest } from "./types.js"

const TEXT_PROGRESS_TIMEOUT_MS = 120_000
const IMAGE_PROGRESS_TIMEOUT_MS = 300_000

/** Bounds provider I/O waits, not downstream checkpoints or tool execution. */
export async function* providerEventsWithDeadline(
  provider: ProviderAdapter,
  request: ProviderRequest
): AsyncIterable<ProviderEvent> {
  const controller = new AbortController()
  const timeoutMs = request.outputModalities?.includes("image")
    ? IMAGE_PROGRESS_TIMEOUT_MS : TEXT_PROGRESS_TIMEOUT_MS
  let outputObserved = false
  let remainingMs = timeoutMs
  let interrupted: ProviderStreamError | undefined
  let rejectWait: ((error: ProviderStreamError) => void) | undefined
  const interrupt = (category: "aborted" | "timeout"): void => {
    if (interrupted !== undefined) return
    interrupted = new ProviderStreamError({
      category,
      message: category === "aborted" ? "provider request aborted"
        : outputObserved ? "provider stopped producing output before the response completed"
          : "provider did not produce output before the response deadline",
      retryable: category === "timeout",
      providerId: provider.providerId,
      modelId: provider.model.id,
      phase: outputObserved ? "stream" : "request"
    }, outputObserved)
    // Set the public reason before aborting: fetch may reject synchronously on abort.
    rejectWait?.(interrupted)
    controller.abort()
  }
  const parentAbort = (): void => interrupt("aborted")
  request.signal?.addEventListener("abort", parentAbort, { once: true })
  let iterator: AsyncIterator<ProviderEvent> | undefined
  let pendingNext: Promise<IteratorResult<ProviderEvent>> | undefined
  let complete = false
  try {
    if (request.signal?.aborted) parentAbort()
    if (interrupted !== undefined) throw interrupted
    iterator = provider.stream({ ...request, signal: controller.signal })[Symbol.asyncIterator]()
    while (true) {
      if (remainingMs <= 0) interrupt("timeout")
      if (interrupted !== undefined) throw interrupted
      let timer: ReturnType<typeof setTimeout> | undefined
      const started = performance.now()
      let next: IteratorResult<ProviderEvent>
      try {
        next = await Promise.race([
          new Promise<never>((_, reject) => {
            rejectWait = reject
            timer = setTimeout(() => interrupt("timeout"), remainingMs)
          }),
          pendingNext = iterator.next()
        ])
        if (interrupted !== undefined) throw interrupted
      } finally {
        clearTimeout(timer)
        rejectWait = undefined
        remainingMs = Math.max(0, remainingMs - (performance.now() - started))
      }
      if (next.done) { complete = true; return }
      if (isProgress(next.value)) {
        outputObserved = true
        remainingMs = timeoutMs
      }
      yield next.value
    }
  } finally {
    request.signal?.removeEventListener("abort", parentAbort)
    controller.abort()
    // Join owned adapter cleanup before Host/Store disposal. Adapters must honor
    // cancellation; racing the caller alone would orphan work, not cancel it.
    if (!complete) {
      await pendingNext?.catch(() => {})
      if (iterator?.return !== undefined) {
        try { await iterator.return() } catch { /* preserve the original failure */ }
      }
    }
  }
}

function isProgress(event: ProviderEvent): boolean {
  switch (event.type) {
    case "text_delta":
    case "reasoning_delta": return event.delta.length > 0
    case "tool_call_delta": return Boolean(event.toolNameDelta?.length || event.inputJsonDelta?.length)
    case "tool_call_start":
    case "tool_call_end":
    case "image_output":
    case "provider_state": return true
    default: return false
  }
}
