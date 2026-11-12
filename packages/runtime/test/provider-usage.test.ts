import { expect, it } from "vite-plus/test"
import { providerTokenCounts } from "../src/provider/usage.js"

it("keeps OpenAI cached input and reasoning as subsets, including older checkpoint metadata", () => {
  expect(providerTokenCounts({ inputTokens: 100, outputTokens: 20, metadata: {
    prompt_tokens_details: { cached_tokens: 80 }, completion_tokens_details: { reasoning_tokens: 12 }
  } }, "openai-chat-completions")).toEqual({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 80, reasoningTokens: 12 })
})
it("adds Anthropic's separate cache buckets and Gemini's separate thoughts exactly once", () => {
  expect(providerTokenCounts({ inputTokens: 10, outputTokens: 20, cacheReadTokens: 80, cacheWriteTokens: 10 }, "anthropic-messages"))
    .toEqual({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 80, cacheWriteTokens: 10 })
  expect(providerTokenCounts({ inputTokens: 100, outputTokens: 8, reasoningTokens: 12, cacheReadTokens: 80 }, "gemini-generate-content"))
    .toEqual({ inputTokens: 100, outputTokens: 20, reasoningTokens: 12, cacheReadTokens: 80 })
})
it("preserves missing versus zero and rejects invalid counts, contradictory subsets and unknown protocols with explicit inclusive counts", () => {
  expect(providerTokenCounts(undefined, "fake")).toEqual({})
  expect(providerTokenCounts({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }, "fake"))
    .toEqual({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 })
  expect(providerTokenCounts({ inputTokens: 10, outputTokens: 2, cacheReadTokens: 11, reasoningTokens: 3 }, "openai-chat-completions"))
    .toEqual({ inputTokens: 10, outputTokens: 2 })
  for (const bad of [-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    expect(providerTokenCounts({ inputTokens: bad, outputTokens: bad }, "fake")).toEqual({})
  expect(providerTokenCounts({ inputTokens: 100, outputTokens: 20 }, "unrecognized")).toEqual({ inputTokens: 100, outputTokens: 20 })
  expect(providerTokenCounts({ inputTokens: Number.MAX_SAFE_INTEGER, cacheReadTokens: 1 }, "anthropic-messages")).toEqual({})
  expect(providerTokenCounts({ outputTokens: Number.MAX_SAFE_INTEGER, reasoningTokens: 1 }, "gemini-generate-content")).toEqual({})
})
