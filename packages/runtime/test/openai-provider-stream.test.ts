import { describe, expect, it } from "vite-plus/test"
import {
  OpenAICompatibleAdapter,
  consumeTextProviderStream,
  type ProviderFetch
} from "../src/provider/index.js"
import { testConversationModel } from "./model-endpoint-fixture.js"

describe("OpenAI-compatible streaming provider", () => {
  it.each(["completion_tokens_details", "output_tokens_details"])("parses split SSE text, reasoning, tool calls, usage, and finish (%s)", async detailsKey => {
    const requests: unknown[] = []
    const adapter = new OpenAICompatibleAdapter({
      providerId: "openai-compatible",
      model: testConversationModel("model-a"),
      baseUrl: "https://api.example/v1/",
      apiKey: "secret",
      fetch: fixtureFetch([
        'data: {"choices":[{"delta":{"reasoning_content":"think "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"do", "tool_calls":[{"index":0,"id":"call_1","function":{"name":"look","arguments":"{\\"q\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"ne","tool_calls":[{"index":0,"function":{"name":"up","arguments":"\\"wanex\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        `data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":4,"${detailsKey}":{"reasoning_tokens":2},"prompt_tokens_details":{"cached_tokens":8}}}\n\n`,
        'data: [DONE]\n\n'
      ], requests)
    })

    const result = await consumeTextProviderStream({
      provider: adapter,
      request: { messages: [{ role: "user", content: [{ type: "text", id: "u", text: "hi" }] }] }
    })

    expect(requests[0]).toMatchObject({
      model: "model-a",
      stream: true,
      stream_options: { include_usage: true }
    })
    expect(result.parts).toMatchObject([
      { type: "reasoning", text: "think " },
      { type: "text", text: "done" },
      { type: "tool_call", toolCallId: "call_1", toolName: "lookup", input: { q: "wanex" } }
    ])
    expect(result.usage).toMatchObject({ inputTokens: 10, outputTokens: 4, reasoningTokens: 2, cacheReadTokens: 8 })
    expect(result.finish.reason).toBe("tool_calls")
  })

  it("classifies HTTP errors and retry-after", async () => {
    const adapter = new OpenAICompatibleAdapter({
      providerId: "openai",
      model: testConversationModel("model"),
      baseUrl: "https://api.example/v1",
      apiKey: "secret",
      fetch: async () => ({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        body: null,
        headers: { get: () => "2" },
        async text() { return "limited" }
      })
    })
    await expect(consumeTextProviderStream({ provider: adapter, request: { messages: [] } }))
      .rejects.toMatchObject({ detail: { category: "rate_limit", retryable: true, retryAfterMs: 2000 } })
  })

  it("accepts normal EOF after finish and classifies malformed wire data", async () => {
    const eofAdapter = new OpenAICompatibleAdapter({
      providerId: "compatible",
      model: testConversationModel("model"),
      baseUrl: "https://api.example/v1",
      apiKey: "secret",
      fetch: fixtureFetch([
        'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n'
      ])
    })
    await expect(consumeTextProviderStream({ provider: eofAdapter, request: { messages: [] } }))
      .resolves.toMatchObject({ finish: { reason: "stop" } })

    const malformedAdapter = new OpenAICompatibleAdapter({
      providerId: "compatible",
      model: testConversationModel("model"),
      baseUrl: "https://api.example/v1",
      apiKey: "secret",
      fetch: fixtureFetch(["data: {not-json}\n\n"])
    })
    await expect(consumeTextProviderStream({ provider: malformedAdapter, request: { messages: [] } }))
      .rejects.toMatchObject({ detail: { category: "protocol", retryable: false } })
  })

  it("preserves required DeepSeek reasoning for same-model replay", async () => {
    const adapter = new OpenAICompatibleAdapter({
      providerId: "deepseek",
      model: testConversationModel("deepseek-v4", {
        behavior: { reasoningReplay: "required" }
      }),
      baseUrl: "https://api.deepseek.example/v1",
      apiKey: "secret",
      fetch: fixtureFetch([
        'data: {"choices":[{"delta":{"reasoning_content":"private","tool_calls":[{"index":0,"id":"call_1","function":{"name":"lookup","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n'
      ])
    })
    const result = await consumeTextProviderStream({ provider: adapter, request: { messages: [] } })
    expect(result.parts[0]).toMatchObject({
      type: "reasoning",
      providerState: { replayPolicy: "required", payload: { reasoning_content: "private" } }
    })
    expect(adapter.buildReplayMessages([{ role: "assistant", content: result.parts }])[0])
      .toMatchObject({ reasoning_content: "private" })
  })
})

function fixtureFetch(
  chunks: readonly string[],
  requests: unknown[] = []
): ProviderFetch {
  return async (_input, init) => {
    requests.push(JSON.parse(init.body))
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      body: splitChunks(chunks.join(""), [1, 7, 2, 19, 3, 41]),
      async text() { return "" }
    }
  }
}

async function* splitChunks(value: string, sizes: readonly number[]) {
  let offset = 0
  let index = 0
  while (offset < value.length) {
    const size = sizes[index % sizes.length]!
    yield new TextEncoder().encode(value.slice(offset, offset + size))
    offset += size
    index += 1
  }
}
