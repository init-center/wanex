import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vite-plus/test"
import { createStorageTestStore } from "@wanex/storage/testing"
import { WanexAgentRuntime } from "../src/execution/agent-runtime/index.js"
import {
  MissingRequiredProviderStateError,
  OpenAIResponsesAdapter,
  consumeProviderStream,
  providerFromModelEndpoint,
  providerTokenCounts
} from "../src/provider/index.js"
import { EnvSecretProvider, SecretResolver } from "../src/secrets/index.js"
import type { ModelDescriptor } from "@wanex/protocol"

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`
)
const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  )
})

function responsesModel(overrides: Partial<ModelDescriptor> = {}): ModelDescriptor {
  return {
    id: "o4-mini",
    operations: ["conversation"],
    inputModalities: ["text", "image", "document"],
    outputModalities: ["text"],
    features: ["tool_calling", "parallel_tool_calls", "reasoning"],
    reasoning: {
      kind: "openai-effort",
      options: [
        { id: "low", value: "low" },
        { id: "high", value: "high" }
      ]
    },
    catalog: { source: "custom", catalogId: "fixture", revision: "1" },
    ...overrides
  }
}

function sseResponse(events: readonly { readonly event?: string; readonly data: unknown }[]): Response {
  const body = events
    .map((entry) => {
      const lines: string[] = []
      if (entry.event) lines.push(`event: ${entry.event}`)
      lines.push(`data: ${typeof entry.data === "string" ? entry.data : JSON.stringify(entry.data)}`)
      return `${lines.join("\n")}\n\n`
    })
    .join("")
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8" }
  })
}

describe("OpenAIResponsesAdapter", () => {
  it("streams text, reasoning summary, encrypted reasoning providerState, and exact cache/reasoning usage", async () => {
    let capturedUrl = ""
    let capturedBody: Record<string, unknown> = {}
    const adapter = new OpenAIResponsesAdapter({
      providerId: "openai",
      model: responsesModel(),
      reasoningOptionId: "high",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      fetch: async (url, init) => {
        capturedUrl = String(url)
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return sseResponse([
          {
            event: "response.reasoning_summary_text.delta",
            data: { type: "response.reasoning_summary_text.delta", output_index: 0, summary_index: 0, delta: "Checking facts." }
          },
          {
            event: "response.output_item.done",
            data: {
              type: "response.output_item.done",
              output_index: 0,
              item: {
                id: "rs_123",
                type: "reasoning",
                summary: [{ type: "summary_text", text: "Checking facts." }],
                encrypted_content: "enc_blob_abc"
              }
            }
          },
          {
            event: "response.output_text.delta",
            data: { type: "response.output_text.delta", output_index: 1, content_index: 0, delta: "Hello " }
          },
          {
            event: "response.output_text.delta",
            data: { type: "response.output_text.delta", output_index: 1, content_index: 0, delta: "Responses!" }
          },
          {
            event: "response.completed",
            data: {
              type: "response.completed",
              response: {
                id: "resp_001",
                status: "completed",
                usage: {
                  input_tokens: 120,
                  output_tokens: 45,
                  input_tokens_details: { cached_tokens: 80 },
                  output_tokens_details: { reasoning_tokens: 25 }
                }
              }
            }
          }
        ])
      }
    })

    const result = await consumeProviderStream({
      provider: adapter,
      request: {
        messages: [
          { role: "system", content: [{ type: "text", id: "s0", text: "Be concise." }] },
          { role: "user", content: [{ type: "text", id: "u0", text: "Hi" }] }
        ]
      }
    })

    expect(capturedUrl).toBe("https://api.openai.com/v1/responses")
    expect(capturedBody.store).toBe(false)
    expect(capturedBody.include).toEqual(["reasoning.encrypted_content"])
    expect(capturedBody.reasoning).toEqual({ effort: "high", summary: "auto" })
    expect(result.finish.reason).toBe("stop")
    expect(result.parts).toEqual([
      expect.objectContaining({ type: "reasoning", text: "Checking facts." }),
      expect.objectContaining({ type: "text", text: "Hello Responses!" })
    ])
    expect(result.providerState).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stateKind: "reasoning",
          payload: expect.objectContaining({
            protocol: "openai-responses",
            item: expect.objectContaining({ id: "rs_123", encrypted_content: "enc_blob_abc" })
          })
        }),
        expect.objectContaining({
          stateKind: "response_id",
          payload: { protocol: "openai-responses", responseId: "resp_001" }
        })
      ])
    )
    expect(providerTokenCounts(result.usage, "openai-responses")).toEqual({
      inputTokens: 120,
      outputTokens: 45,
      cacheReadTokens: 80,
      reasoningTokens: 25
    })
  })

  it("streams function calls and replays reasoning state, function calls/outputs, images, and native PDFs", async () => {
    const adapter = new OpenAIResponsesAdapter({
      providerId: "openai",
      model: responsesModel(),
      baseUrl: "http://127.0.0.1:9999/v1",
      apiKey: "sk-test",
      fetch: async () =>
        sseResponse([
          {
            event: "response.output_item.added",
            data: {
              type: "response.output_item.added",
              output_index: 0,
              item: { id: "fc_1", type: "function_call", call_id: "call_weather", name: "get_weather", arguments: "" }
            }
          },
          {
            event: "response.function_call_arguments.delta",
            data: { type: "response.function_call_arguments.delta", item_id: "fc_1", output_index: 0, delta: '{"city":' }
          },
          {
            event: "response.function_call_arguments.delta",
            data: { type: "response.function_call_arguments.delta", item_id: "fc_1", output_index: 0, delta: '"Shenzhen"}' }
          },
          {
            event: "response.output_item.done",
            data: {
              type: "response.output_item.done",
              output_index: 0,
              item: { id: "fc_1", type: "function_call", call_id: "call_weather", name: "get_weather", arguments: '{"city":"Shenzhen"}' }
            }
          },
          {
            event: "response.completed",
            data: { type: "response.completed", response: { id: "resp_002", status: "completed" } }
          }
        ])
    })

    const toolTurn = await consumeProviderStream({
      provider: adapter,
      request: {
        messages: [{ role: "user", content: [{ type: "text", id: "u0", text: "Weather?" }] }],
        tools: [
          {
            name: "get_weather",
            description: "Read weather",
            inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] }
          }
        ],
        toolChoice: "auto",
        parallelToolCalls: true
      }
    })
    expect(toolTurn.finish.reason).toBe("tool_calls")
    expect(toolTurn.parts).toEqual([
      expect.objectContaining({
        type: "tool_call",
        toolCallId: "call_weather",
        toolName: "get_weather",
        input: { city: "Shenzhen" }
      })
    ])

    const replay = adapter.buildReplayMessages([
      {
        role: "user",
        content: [
          { type: "text", id: "u1", text: "Inspect these" },
          {
            type: "resource",
            id: "r_img",
            resourceId: "res_img",
            sha256: "a".repeat(64),
            sizeBytes: 3,
            kind: "image",
            mediaType: "image/png",
            bytes: Uint8Array.from([1, 2, 3])
          },
          {
            type: "resource",
            id: "r_pdf",
            resourceId: "res_pdf",
            sha256: "b".repeat(64),
            sizeBytes: 4,
            kind: "document",
            mediaType: "application/pdf",
            bytes: Buffer.from("%PDF", "utf8")
          }
        ]
      },
      {
        role: "assistant",
        content: [
          { type: "tool_call", id: "tc_1", toolCallId: "call_weather", toolName: "get_weather", input: { city: "Shenzhen" } }
        ],
        providerState: [
          {
            providerId: "openai",
            modelId: "o4-mini",
            stateKind: "reasoning",
            replayPolicy: "optional",
            payload: {
              protocol: "openai-responses",
              item: { id: "rs_1", type: "reasoning", summary: [], encrypted_content: "enc_1" }
            }
          },
          {
            providerId: "openai",
            modelId: "other-model",
            stateKind: "reasoning",
            replayPolicy: "optional",
            payload: {
              protocol: "openai-responses",
              item: { id: "rs_wrong", type: "reasoning", summary: [], encrypted_content: "enc_wrong" }
            }
          }
        ]
      },
      {
        role: "tool",
        content: [
          {
            type: "tool_result",
            id: "tr_1",
            toolCallId: "call_weather",
            content: [{ type: "text", text: "26C sunny" }],
            contentDigest: "c".repeat(64),
            isError: false
          }
        ]
      }
    ])

    expect(replay).toEqual([
      {
        type: "message",
        role: "user",
        content: [
          { type: "input_text", text: "Inspect these" },
          { type: "input_text", text: expect.stringContaining("res_img") },
          { type: "input_image", image_url: "data:image/png;base64,AQID" },
          { type: "input_text", text: expect.stringContaining("res_pdf") },
          { type: "input_file", filename: "res_pdf.pdf", file_data: "data:application/pdf;base64,JVBERg==" }
        ]
      },
      { id: "rs_1", type: "reasoning", summary: [], encrypted_content: "enc_1" },
      { type: "function_call", call_id: "call_weather", name: "get_weather", arguments: '{"city":"Shenzhen"}' },
      { type: "function_call_output", call_id: "call_weather", output: '[{"text":"26C sunny","type":"text"}]' }
    ])
  })

  it("handles incomplete max_output_tokens, failed events, truncated streams, and endpoint resolution", async () => {
    const incompleteAdapter = new OpenAIResponsesAdapter({
      providerId: "openai",
      model: responsesModel(),
      baseUrl: "http://127.0.0.1:9999/v1",
      apiKey: "sk-test",
      fetch: async () =>
        sseResponse([
          {
            event: "response.output_text.delta",
            data: { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "Partial" }
          },
          {
            event: "response.incomplete",
            data: {
              type: "response.incomplete",
              response: { id: "resp_inc", status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }
            }
          }
        ])
    })
    const inc = await consumeProviderStream({
      provider: incompleteAdapter,
      request: { messages: [{ role: "user", content: [{ type: "text", id: "u0", text: "Long" }] }] }
    })
    expect(inc.finish).toEqual({ type: "finish", reason: "length", rawReason: "max_output_tokens" })

    const truncatedAdapter = new OpenAIResponsesAdapter({
      providerId: "openai",
      model: responsesModel(),
      baseUrl: "http://127.0.0.1:9999/v1",
      apiKey: "sk-test",
      fetch: async () =>
        sseResponse([
          {
            event: "response.output_text.delta",
            data: { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "Cut off" }
          }
        ])
    })
    await expect(
      consumeProviderStream({
        provider: truncatedAdapter,
        request: { messages: [{ role: "user", content: [{ type: "text", id: "u0", text: "Cut" }] }] }
      })
    ).rejects.toThrow("without a terminal response event")

    const failedAdapter = new OpenAIResponsesAdapter({
      providerId: "openai",
      model: responsesModel(),
      baseUrl: "http://127.0.0.1:9999/v1",
      apiKey: "sk-test",
      fetch: async () =>
        sseResponse([
          {
            event: "response.failed",
            data: {
              type: "response.failed",
              response: { id: "resp_fail", error: { message: "upstream server error" } }
            }
          }
        ])
    })
    await expect(
      consumeProviderStream({
        provider: failedAdapter,
        request: { messages: [{ role: "user", content: [{ type: "text", id: "u0", text: "Fail" }] }] }
      })
    ).rejects.toThrow("upstream server error")

    const httpErrorAdapter = new OpenAIResponsesAdapter({
      providerId: "openai",
      model: responsesModel(),
      baseUrl: "http://127.0.0.1:9999/v1",
      apiKey: "sk-test",
      fetch: async () => new Response(JSON.stringify({ error: { message: "bad gateway" } }), { status: 502 })
    })
    await expect(
      consumeProviderStream({
        provider: httpErrorAdapter,
        request: { messages: [{ role: "user", content: [{ type: "text", id: "u0", text: "Err" }] }] }
      })
    ).rejects.toThrow()

    const abortController = new AbortController()
    abortController.abort()
    await expect(
      consumeProviderStream({
        provider: incompleteAdapter,
        request: {
          messages: [{ role: "user", content: [{ type: "text", id: "u0", text: "Abort" }] }],
          signal: abortController.signal
        }
      })
    ).rejects.toThrow()

    const requiredReasoningAdapter = new OpenAIResponsesAdapter({
      providerId: "openai",
      model: responsesModel({ behavior: { reasoningReplay: "required" } }),
      baseUrl: "http://127.0.0.1:9999/v1",
      apiKey: "sk-test"
    })
    expect(() =>
      requiredReasoningAdapter.buildReplayMessages([
        {
          role: "assistant",
          content: [
            { type: "tool_call", id: "tc_req", toolCallId: "call_1", toolName: "ping", input: {} }
          ]
        }
      ])
    ).toThrow(MissingRequiredProviderStateError)

    const resolved = await providerFromModelEndpoint(
      {
        id: "ep_responses",
        protocol: { id: "openai-responses" },
        connection: {
          id: "conn_openai",
          providerId: "openai",
          baseUrl: "https://api.openai.com/v1",
          secretRef: "env://OPENAI_API_KEY"
        },
        model: responsesModel(),
        reasoningOptionId: "low"
      },
      new SecretResolver([new EnvSecretProvider({ OPENAI_API_KEY: "sk-resolved" })])
    )
    expect(resolved).toBeInstanceOf(OpenAIResponsesAdapter)
    expect(resolved.protocol.id).toBe("openai-responses")
  })

  it("executes multi-turn durable sessions through WanexAgentRuntime with native PDF and persisted reasoning replay", async () => {
    const storeDir = await mkdtemp(join(tmpdir(), "wanex-responses-runtime-"))
    tempDirs.push(storeDir)
    const storage = createStorageTestStore({
      kind: "local-system-service",
      mode: "persistent",
      storeDir,
      serviceBin
    })
    const pdfBytes = Buffer.from("%PDF-1.4\n%%EOF\n", "utf8")
    const resource = await storage.ingestResource({
      content: pdfBytes,
      mediaType: "application/pdf",
      kind: "document",
      origin: "user_upload",
      label: "brief.pdf"
    })
    const capturedBodies: Array<Record<string, unknown>> = []
    const provider = new OpenAIResponsesAdapter({
      providerId: "openai",
      model: responsesModel(),
      reasoningOptionId: "low",
      baseUrl: "http://127.0.0.1:9999/v1",
      apiKey: "sk-test",
      fetch: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body)) as Record<string, unknown>
        capturedBodies.push(parsed)
        const turnNumber = capturedBodies.length
        return sseResponse([
          {
            event: "response.output_item.done",
            data: {
              type: "response.output_item.done",
              output_index: 0,
              item: {
                id: `rs_turn_${turnNumber}`,
                type: "reasoning",
                summary: [{ type: "summary_text", text: `Thought ${turnNumber}` }],
                encrypted_content: `enc_turn_${turnNumber}`
              }
            }
          },
          {
            event: "response.output_text.delta",
            data: {
              type: "response.output_text.delta",
              output_index: 1,
              content_index: 0,
              delta: `Answer ${turnNumber}`
            }
          },
          {
            event: "response.completed",
            data: {
              type: "response.completed",
              response: {
                id: `resp_turn_${turnNumber}`,
                status: "completed",
                usage: {
                  input_tokens: 50,
                  output_tokens: 10,
                  input_tokens_details: { cached_tokens: 20 },
                  output_tokens_details: { reasoning_tokens: 4 }
                }
              }
            }
          }
        ])
      }
    })
    const runtime = new WanexAgentRuntime({
      storage,
      workerId: "responses_runtime_worker",
      provider
    })

    try {
      const first = await runtime.submitAndRunUserTurn({
        sessionId: "ses_openai_responses",
        content: [
          { type: "text", text: "Summarize this PDF" },
          { type: "resource", resourceId: resource.id }
        ]
      })
      if (first.run.worker.status === "failed") throw first.run.worker.error
      expect(first.run.worker.status).toBe("completed")

      const second = await runtime.submitAndRunUserTurn({
        sessionId: "ses_openai_responses",
        content: [{ type: "text", text: "Follow up" }]
      })
      if (second.run.worker.status === "failed") throw second.run.worker.error
      expect(second.run.worker.status).toBe("completed")

      expect(capturedBodies).toHaveLength(2)
      expect(JSON.stringify(capturedBodies[0]?.input)).toContain('"type":"input_file"')
      expect(JSON.stringify(first.messages)).not.toContain("JVBERi")
      expect(JSON.stringify(capturedBodies[1]?.input)).toContain('"encrypted_content":"enc_turn_1"')
      expect(capturedBodies[1]?.reasoning).toEqual({ effort: "low", summary: "auto" })
    } finally {
      await runtime.stop()
      await storage.dispose()
    }
  })
})
