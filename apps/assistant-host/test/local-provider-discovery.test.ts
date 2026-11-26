import { describe, expect, it, vi } from "vite-plus/test"
import { EventEmitter } from "node:events"
import type { ServerResponse } from "node:http"
import {
  discoverLocalModelServers,
  LOCAL_MODEL_SERVER_DISCOVERY_MAX_BYTES,
  LOCAL_MODEL_SERVER_TARGETS,
} from "../src/provider/local-discovery.js"
import { handleLocalProviderDiscovery } from "../src/web-host/routes/provider-models.js"
import type { LocalProviderCommands } from "../src/model.js"

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

describe("discoverLocalModelServers", () => {
  it("probes only fixed loopback targets in parallel and returns running servers with deduplicated model IDs", async () => {
    const requestedUrls: string[] = []
    const result = await discoverLocalModelServers({
      timeoutMs: 500,
      fetch: async (url, init) => {
        requestedUrls.push(url)
        expect(init.method).toBe("GET")
        expect(init.redirect).toBe("error")
        if (url === "http://127.0.0.1:11434/v1/models") {
          return jsonResponse({
            object: "list",
            data: [
              { id: "qwen2.5:14b" },
              { id: "llama3.3:70b" },
              { id: "qwen2.5:14b" },
              { id: "  " },
            ],
          })
        }
        if (url === "http://127.0.0.1:1234/v1/models") {
          return jsonResponse({ data: [{ id: "deepseek-r1-distill" }] })
        }
        throw new Error("ECONNREFUSED")
      },
    })

    expect(requestedUrls).toEqual(
      LOCAL_MODEL_SERVER_TARGETS.map((target) => `${target.baseUrl}/models`),
    )
    expect(result).toEqual({
      kind: "assistant-host.local-provider-servers",
      servers: [
        {
          id: "ollama",
          label: "Ollama",
          baseUrl: "http://127.0.0.1:11434/v1",
          models: ["qwen2.5:14b", "llama3.3:70b"],
        },
        {
          id: "lm-studio",
          label: "LM Studio",
          baseUrl: "http://127.0.0.1:1234/v1",
          models: ["deepseek-r1-distill"],
        },
      ],
    })
  })

  it("ignores timeouts, oversized bodies, non-OK statuses, and malformed JSON", async () => {
    const huge = JSON.stringify({
      data: Array.from({ length: 4000 }, (_, i) => ({ id: `model-${i}-${"x".repeat(32)}` })),
    })
    expect(Buffer.byteLength(huge, "utf8")).toBeGreaterThan(
      LOCAL_MODEL_SERVER_DISCOVERY_MAX_BYTES,
    )

    const result = await discoverLocalModelServers({
      timeoutMs: 40,
      fetch: async (url, init) => {
        if (url === "http://127.0.0.1:11434/v1/models") {
          return new Promise<Response>((_, reject) => {
            init.signal.addEventListener("abort", () => reject(new Error("aborted")), {
              once: true,
            })
          })
        }
        if (url === "http://127.0.0.1:1234/v1/models") {
          return new Response(huge, { status: 200 })
        }
        return new Response("not-json", { status: 200 })
      },
    })

    expect(result.servers).toEqual([])
  })
})

describe("handleLocalProviderDiscovery", () => {
  function fakeResponse() {
    const emitter = new EventEmitter()
    let statusCode = 0
    let body = ""
    const headers = new Map<string, string>()
    let ended = false
    const res = Object.assign(emitter, {
      get writableEnded() {
        return ended
      },
      destroyed: false,
      writeHead(code: number, hdrs?: Record<string, string>) {
        statusCode = code
        if (hdrs) {
          for (const [k, v] of Object.entries(hdrs)) headers.set(k.toLowerCase(), v)
        }
        return res
      },
      setHeader(k: string, v: string) {
        headers.set(k.toLowerCase(), v)
      },
      end(chunk?: string) {
        if (chunk) body += chunk
        ended = true
        return res
      },
    }) as unknown as ServerResponse
    return {
      res,
      status: () => statusCode,
      json: () => JSON.parse(body) as Record<string, unknown>,
    }
  }

  it("returns 200 with discovered servers when available", async () => {
    const discoverLocalServers = vi.fn(async () => ({
      kind: "assistant-host.local-provider-servers" as const,
      servers: [
        {
          id: "ollama" as const,
          label: "Ollama",
          baseUrl: "http://127.0.0.1:11434/v1",
          models: ["qwen2.5:14b"],
        },
      ],
    }))
    const mock = fakeResponse()
    await handleLocalProviderDiscovery({
      providers: { discoverLocalServers } as unknown as LocalProviderCommands,
      response: mock.res,
    })
    expect(discoverLocalServers).toHaveBeenCalledTimes(1)
    expect(mock.status()).toBe(200)
    expect(mock.json()).toEqual({
      ok: true,
      servers: [
        {
          id: "ollama",
          label: "Ollama",
          baseUrl: "http://127.0.0.1:11434/v1",
          models: ["qwen2.5:14b"],
        },
      ],
    })
  })

  it("returns 404 when local discovery is not configured on providers", async () => {
    const mock = fakeResponse()
    await handleLocalProviderDiscovery({
      providers: undefined,
      response: mock.res,
    })
    expect(mock.status()).toBe(404)
    expect(mock.json().ok).toBe(false)
  })
})
