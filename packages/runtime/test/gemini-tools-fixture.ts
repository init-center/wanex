import { vi } from "vite-plus/test"
import { GeminiAdapter, type ProviderFetch } from "../src/provider/index.js"
import { testConversationModel } from "./model-endpoint-fixture.js"

export const geminiToolModel = testConversationModel("gemini-tools", { inputModalities: ["text", "image"], outputModalities: ["text", "image"] })
export const echoDefinition = { name: "echo", description: "Echo text", inputSchema: {
  type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false
} } as const
export function geminiChunk(parts: unknown[], finishReason?: string) {
  return { candidates: [{ content: { role: "model", parts }, ...(finishReason === undefined ? {} : { finishReason }) }] }
}
export function geminiFixture(responses: unknown[][], model = geminiToolModel) {
  let index = 0
  const fetch = vi.fn<ProviderFetch>(async () => {
    const chunks = responses[index++]
    if (chunks === undefined) throw new Error("unexpected extra provider request")
    return { ok: true, status: 200, statusText: "OK", text: async () => "", body: (async function* () {
      for (const chunk of chunks) yield `data: ${JSON.stringify(chunk)}\n\n`
    })() }
  })
  return { fetch, provider: new GeminiAdapter({ providerId: "google", model, baseUrl: "https://fixture.invalid/v1beta", apiKey: "private-key", fetch }) }
}
