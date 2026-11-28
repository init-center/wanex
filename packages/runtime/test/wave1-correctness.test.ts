import { describe, expect, it, vi } from "vite-plus/test"
import { GeminiAdapter } from "../src/provider/adapters/gemini.js"
import { WanexConfigCore } from "../src/config/core.js"

describe("Wave 1 runtime regressions", () => {
  it("accepts benign forward-compatible fields on Gemini streaming parts", async () => {
    const sse = [
      'data: {"candidates":[{"index":0,"content":{"role":"model","parts":[{"text":"hello","groundingMetadata":{"score":1}}]}}]}\n\n',
      'data: {"candidates":[{"index":0,"finishReason":"STOP"}]}\n\n'
    ]
    const adapter = new GeminiAdapter({
      providerId: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "test-key",
      model: {
        id: "gemini-2.5-flash",
        operations: ["conversation"],
        inputModalities: ["text"],
        outputModalities: ["text"],
        features: [],
        catalog: { source: "builtin", catalogId: "google", revision: "test" }
      },
      fetch: async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              for (const chunk of sse) controller.enqueue(new TextEncoder().encode(chunk))
              controller.close()
            }
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } }
        )
    })

    const events = []
    for await (const event of adapter.stream({
      messages: [{ role: "user", content: [{ id: "part_1", type: "text", text: "hi" }] }]
    })) {
      events.push(event)
    }

    expect(events.some((event) => event.type === "text_delta" && event.delta === "hello")).toBe(true)
    expect(events.some((event) => event.type === "finish" && event.reason === "stop")).toBe(true)
  })

  it("filters config invalidation polls to config.updated events and cleans up abort listener", async () => {
    const queries: unknown[] = []
    const core = new WanexConfigCore({
      storage: {
        getConfig: async () => null,
        putConfig: async () => undefined,
        deleteConfig: async () => false,
        listConfig: async () => [],
        queryEvents: async (query: unknown) => {
          queries.push(query)
          return []
        }
      } as never
    })

    await core.pollInvalidationsOnce()
    expect(queries).toEqual([{ type: "config.updated", limit: 100 }])

    const ac = new AbortController()
    const removeSpy = vi.spyOn(ac.signal, "removeEventListener")
    const watcher = core.watchInvalidations({ signal: ac.signal, intervalMs: 60_000 })
    watcher.stop()
    await watcher.waitForIdle()
    expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function))
  })
})
