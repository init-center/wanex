import { expect, it } from "vite-plus/test"
import { AnthropicAdapter, GeminiAdapter, OpenAICompatibleAdapter, consumeProviderStream, type ProviderFetch } from "../src/provider/index.js"
import { testConversationModel } from "./model-endpoint-fixture.js"

const wire = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`
const options = { providerId: "test", model: testConversationModel("test"), baseUrl: "https://example.test", apiKey: "fixture" }
const partials = [
  wire({ choices: [{ delta: { content: "partial" } }] }),
  wire({ type: "content_block_start", index: 0, content_block: { type: "text", text: "partial" } }),
  wire({ candidates: [{ content: { role: "model", parts: [{ text: "partial" }] } }] })
]

it.each(["openai", "anthropic", "gemini"] as const)("classifies %s premature EOF and a broken socket as retryable, while malformed wire data stays protocol", async kind => {
  const index = ["openai", "anthropic", "gemini"].indexOf(kind)
  for (const mode of ["eof", "socket", "malformed", "abort"] as const) {
    const fetch: ProviderFetch = async () => ({ ok: true, status: 200, statusText: "OK", async text() { return "" },
      body: { async *[Symbol.asyncIterator]() {
        yield partials[index]!
        if (mode === "socket") throw new TypeError("terminated")
        if (mode === "abort") throw new DOMException("cancelled", "AbortError")
        if (mode === "malformed") yield "data: {invalid}\n\n"
      } } })
    const provider = kind === "openai" ? new OpenAICompatibleAdapter({ ...options, fetch })
      : kind === "anthropic" ? new AnthropicAdapter({ ...options, fetch }) : new GeminiAdapter({ ...options, fetch })
    await expect(consumeProviderStream({ provider, request: { messages: [] } })).rejects.toMatchObject({ detail: {
      outputObserved: true, category: mode === "malformed" ? "protocol" : mode === "abort" ? "aborted" : "network",
      retryable: mode === "eof" || mode === "socket"
    } })
  }
})

it("keeps an explicit OpenAI terminal marker without a finish reason as protocol failure", async () => {
  const fetch: ProviderFetch = async () => ({ ok: true, status: 200, statusText: "OK", async text() { return "" },
    body: { async *[Symbol.asyncIterator]() { yield partials[0]!; yield "data: [DONE]\n\n" } } })
  await expect(consumeProviderStream({ provider: new OpenAICompatibleAdapter({ ...options, fetch }), request: { messages: [] } }))
    .rejects.toMatchObject({ detail: { category: "protocol", retryable: false, outputObserved: true } })
})
