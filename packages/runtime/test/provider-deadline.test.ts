import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { createServer } from "node:http"
import { consumeProviderStream, consumeTextProviderStream, FakeProviderAdapter, OpenAICompatibleAdapter,
  type ProviderAdapter, type ProviderEvent, type ProviderRequest } from "../src/provider/index.js"
import { testConversationModel } from "./model-endpoint-fixture.js"

afterEach(() => vi.useRealTimers())

function pendingProvider(): { provider: ProviderAdapter; signal: () => ProviderRequest["signal"]; release: (event: ProviderEvent) => void } {
  let signal: ProviderRequest["signal"]
  let release: (event: ProviderEvent) => void = () => {}
  return {
    provider: { ...base(), stream(request) {
      signal = request.signal
      return { [Symbol.asyncIterator]() { return {
        next: () => new Promise<IteratorResult<ProviderEvent>>((resolve) => {
          const abort = (): void => resolve({ done: true, value: undefined })
          signal!.addEventListener("abort", abort, { once: true })
          release = event => { signal!.removeEventListener("abort", abort); resolve({ done: false, value: event }) }
        }),
        return: async () => ({ done: true, value: undefined })
      } } }
    } },
    signal: () => signal,
    release: event => release(event)
  }
}

function base(): ProviderAdapter {
  return new FakeProviderAdapter({ responseText: "ok" })
}

describe("provider response progress deadlines", () => {
  it("joins adapter cleanup after a timeout and never publishes late output", async () => {
    vi.useFakeTimers()
    let release!: () => void
    const cleanup = new Promise<void>(resolve => { release = resolve })
    const checkpoint = vi.fn()
    const settled = vi.fn()
    let cleaned = false
    const provider: ProviderAdapter = { ...base(), async *stream(request) {
      await new Promise<void>(resolve => request.signal!.addEventListener("abort", () => resolve(), { once: true }))
      await cleanup
      cleaned = true
      yield { type: "text_delta", partId: "late", delta: "late" }
    } }
    const result = consumeTextProviderStream({ provider, request: { messages: [] }, checkpoint }).catch(error => { settled(); return error })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(settled).not.toHaveBeenCalled()
    expect(cleaned).toBe(false)
    release()
    expect(await result).toMatchObject({ detail: { category: "timeout" } })
    expect(cleaned).toBe(true)
    expect(checkpoint).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("aborts a real local HTTP response kept open by the provider", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] })
    let received!: () => void
    let disconnected!: () => void
    const requested = new Promise<void>(resolve => { received = resolve })
    const closed = new Promise<void>(resolve => { disconnected = resolve })
    const server = createServer((_, response) => {
      response.writeHead(200, { "Content-Type": "text/event-stream" })
      response.write(": keep-alive\n\n")
      response.on("close", disconnected)
      received()
    })
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    try {
      const address = server.address()
      if (address === null || typeof address === "string") throw new Error("missing local fixture address")
      const provider = new OpenAICompatibleAdapter({ providerId: "local-fixture", model: testConversationModel("fixture"),
        baseUrl: `http://127.0.0.1:${address.port}`, apiKey: "fixture-only" })
      const result = consumeTextProviderStream({ provider, request: { messages: [] } }).catch(error => error)
      await requested
      await vi.advanceTimersByTimeAsync(120_000)
      expect(await result).toMatchObject({ detail: { category: "timeout", phase: "request", retryable: false } })
      await closed
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
  })

  it("aborts a silent request at the deadline, not before, without a hidden retry", async () => {
    vi.useFakeTimers()
    const pending = pendingProvider()
    const settled = vi.fn()
    const result = consumeTextProviderStream({ provider: pending.provider, request: { messages: [] } }).catch(error => { settled(); return error })
    await vi.advanceTimersByTimeAsync(119_999)
    expect(settled).not.toHaveBeenCalled()
    expect(pending.signal()?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toMatchObject({ detail: { category: "timeout", phase: "request", retryable: false, outputObserved: false } })
    expect(pending.signal()?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("does not let usage-only events extend the first-output deadline", async () => {
    vi.useFakeTimers()
    const pending = pendingProvider()
    const result = consumeTextProviderStream({ provider: pending.provider, request: { messages: [] } }).catch(error => error)
    await vi.advanceTimersByTimeAsync(60_000)
    pending.release({ type: "usage", usage: { inputTokens: 3 } })
    await vi.advanceTimersByTimeAsync(30_000)
    pending.release({ type: "usage", usage: { inputTokens: 3, outputTokens: 0 } })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await result).toMatchObject({ detail: { category: "timeout", retryable: false } })
    expect(vi.getTimerCount()).toBe(0)
  })

  it("counts hidden reasoning as progress and does not impose a short total duration", async () => {
    vi.useFakeTimers()
    const pending = pendingProvider()
    const settled = vi.fn()
    const result = consumeTextProviderStream({ provider: pending.provider, request: { messages: [] } }).catch(error => { settled(); return error })
    for (let index = 0; index < 3; index++) {
      await vi.advanceTimersByTimeAsync(100_000)
      pending.release({ type: "reasoning_delta", partId: "reason", delta: "thinking", visibility: "provider_replay_only" })
      await vi.advanceTimersByTimeAsync(0)
      expect(settled).not.toHaveBeenCalled()
    }
    await vi.advanceTimersByTimeAsync(120_000)
    expect(await result).toMatchObject({ detail: { category: "timeout", phase: "stream", outputObserved: true } })
  })

  it("does not count downstream durable checkpoint work as provider inactivity", async () => {
    vi.useFakeTimers()
    let release!: () => void
    let checkpointStarted = false
    const held = new Promise<void>(resolve => { release = resolve })
    const result = consumeTextProviderStream({ provider: base(), request: { messages: [] }, checkpoint: async event => {
      if (event.type === "text_delta") { checkpointStarted = true; await held }
    } })
    await vi.advanceTimersByTimeAsync(0)
    expect(checkpointStarted).toBe(true)
    await vi.advanceTimersByTimeAsync(300_000)
    release()
    expect((await result).parts).toMatchObject([{ type: "text", text: "ok" }])
    expect(vi.getTimerCount()).toBe(0)
  })

  it("cancels a pending adapter and fences its late output", async () => {
    vi.useFakeTimers()
    const pending = pendingProvider()
    const controller = new AbortController()
    const remove = vi.spyOn(controller.signal, "removeEventListener")
    const checkpoint = vi.fn()
    const result = consumeTextProviderStream({ provider: pending.provider, request: { messages: [], signal: controller.signal }, checkpoint }).catch(error => error)
    await vi.advanceTimersByTimeAsync(5)
    controller.abort()
    expect(await result).toMatchObject({ detail: { category: "aborted", retryable: false } })
    expect(pending.signal()?.aborted).toBe(true)
    pending.release({ type: "text_delta", partId: "late", delta: "must not publish" })
    await vi.advanceTimersByTimeAsync(0)
    expect(checkpoint).not.toHaveBeenCalled()
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
  })

  it("uses the image-output wait bound without accidentally applying the text-only bound", async () => {
    vi.useFakeTimers()
    const pending = pendingProvider()
    const provider: ProviderAdapter = { ...pending.provider, outputModalities: ["text", "image"],
      model: { ...pending.provider.model, outputModalities: ["text", "image"] } }
    const settled = vi.fn()
    const result = consumeProviderStream({ provider, request: { messages: [], outputModalities: ["text", "image"] } }).catch(error => { settled(); return error })
    await vi.advanceTimersByTimeAsync(299_999)
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toMatchObject({ detail: { category: "timeout" } })
  })

  it("terminates an SSE stream that sends only keepalive comments and closes its body", async () => {
    vi.useFakeTimers()
    let closed = false
    const provider = new OpenAICompatibleAdapter({ providerId: "deepseek-fixture", model: testConversationModel("fixture"), baseUrl: "https://fixture.invalid", apiKey: "fixture",
      fetch: async (_, init) => ({ ok: true, status: 200, statusText: "OK", text: async () => "", body: (async function* () {
        try {
          yield ": keep-alive\n\n"
          await new Promise<void>(resolve => init.signal!.addEventListener("abort", () => resolve(), { once: true }))
        } finally { closed = true }
      })() })
    })
    const result = consumeTextProviderStream({ provider, request: { messages: [] } }).catch(error => error)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(await result).toMatchObject({ detail: { category: "timeout", phase: "request", outputObserved: false } })
    expect(closed).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})
