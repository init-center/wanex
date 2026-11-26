import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import type { ModelEndpoint } from "@wanex/protocol"
import { createStorageTestStore } from "@wanex/storage/testing"
import { OpenAIResponsesImageAdapter, imageGenerationOptionCatalog, prepareMediaGenerationOperationBinding, WanexMediaGenerationRuntime, type MediaGenerationSubmitRequest } from "../src/media-generation/index.js"
import { modelEndpointExecutionBinding } from "../src/provider/index.js"
import { InMemoryResolvedSecret } from "../src/secrets/index.js"

const endpoint: ModelEndpoint = { id: "responses-image", connection: { id: "gateway", providerId: "openai-compatible", baseUrl: "https://gateway.invalid/v1", secretRef: "test://image" }, protocol: { id: "openai-responses-image" }, model: { id: "mainline", operations: ["image.generate"], inputModalities: ["text", "image"], outputModalities: ["image"], features: [], generationOptions: imageGenerationOptionCatalog("openai-responses-image", "mainline"), catalog: { source: "custom", catalogId: "test", revision: "1" } } }
const b64 = Buffer.from("generated-image").toString("base64")
function output(extra: Record<string, unknown> = {}) { return { id: "resp_exact", status: "completed", output: [{ id: "ig_exact", type: "image_generation_call", status: "completed", result: b64, revised_prompt: "A soft blue moon", output_format: "webp" }], usage: { input_tokens: 12, output_tokens: 18, total_tokens: 30 }, ...extra } }
function request(options?: { readonly inputs?: MediaGenerationSubmitRequest["inputs"]; readonly options?: Record<string, string | number>; readonly signal?: AbortSignal }): MediaGenerationSubmitRequest {
  return { operationId: "op-image", binding: prepareMediaGenerationOperationBinding({ operation: "image.generate", modelEndpoint: modelEndpointExecutionBinding(endpoint), prompt: "Draw a blue moon", outputModality: "image", inputResources: options?.inputs?.map(input => input.resource) ?? [], options: options?.options ?? null }), inputs: options?.inputs ?? [], signal: options?.signal ?? new AbortController().signal }
}
function fixture(fetch: (url: string, init?: RequestInit) => Promise<Response>, maxResponseBytes?: number) {
  const secrets: InMemoryResolvedSecret[] = []
  const adapter = new OpenAIResponsesImageAdapter({ fetch, ...(maxResponseBytes === undefined ? {} : { maxResponseBytes }), secretResolver: { async resolve(ref, context) { expect(context?.modelEndpointId).toBe(endpoint.id); const secret = new InMemoryResolvedSecret({ ref, provider: "test", value: "test-key" }); secrets.push(secret); return secret } } })
  return { adapter, secrets }
}
function json(value: unknown, status = 200) { return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", "x-request-id": "req_exact" } }) }

describe("Responses hosted image generation", () => {
  it("uses frozen mainline model, forces the hosted tool, and preserves output identity and usage once", async () => {
    let count = 0
    const f = fixture(async (url, init) => {
      count++
      expect(url).toBe("https://gateway.invalid/v1/responses")
      expect(init).toMatchObject({ method: "POST", redirect: "error", headers: { authorization: "Bearer test-key" } })
      expect(JSON.parse(String(init?.body))).toEqual({ model: "mainline", store: false, stream: false, input: [{ role: "user", content: [{ type: "input_text", text: "Draw a blue moon" }] }], tools: [{ type: "image_generation", model: "gpt-image-1.5", output_format: "webp" }], tool_choice: { type: "image_generation" } })
      const a = output()
      return json({ ...a, output: [...a.output, { ...a.output[0], id: "ig_second" }] })
    })
    const result = await f.adapter.submit(request({ options: { image_model: "gpt-image-1.5", output_format: "webp" } }))
    expect(result).toMatchObject({ status: "completed", outputs: [{ mediaType: "image/webp", metadata: { responseId: "resp_exact", callId: "ig_exact", requestId: "req_exact", usage: { total_tokens: 30 } } }, { metadata: { callId: "ig_second" } }] })
    if (result.status !== "completed") throw new Error("missing image")
    expect(result.outputs[1]?.metadata).not.toHaveProperty("usage")
    expect(f.secrets[0]?.disposed).toBe(true)
    expect(count).toBe(1)
    expect(f.adapter.canExecute(endpoint)).toBe(true)
    expect(f.adapter.canExecute({ ...endpoint, protocol: { id: "openai-chat-completions" } })).toBe(false)
  })
  it("edits with verified image bytes in order without relying on server-side conversation state", async () => {
    const inputs = [1, 2].map(n => ({ resource: { resourceId: `res-${n}`, kind: "image" as const, mediaType: "image/png", sizeBytes: 1, sha256: String(n).repeat(64) }, bytes: Uint8Array.of(n) }))
    const f = fixture(async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      expect(body).not.toHaveProperty("previous_response_id")
      expect(body.input[0].content).toEqual([{ type: "input_text", text: "Draw a blue moon" }, ...inputs.map(input => ({ type: "input_image", image_url: `data:image/png;base64,${Buffer.from(input.bytes).toString("base64")}` }))])
      expect(body.tools).toEqual([{ type: "image_generation", action: "edit" }])
      return json(output())
    })
    await expect(f.adapter.submit(request({ inputs, options: { action: "edit" } }))).resolves.toMatchObject({ status: "completed" })
  })
  it.each(["incomplete", "failed", "cancelled"])("does not report %s responses as completed", async status => {
    const f = fixture(async () => json(output({ status })))
    await expect(f.adapter.submit(request())).resolves.toMatchObject({ status: "rejected", error: { type: "image_generation_incomplete" } })
  })
  it("reports a text-only refusal as no image", async () => {
    const f = fixture(async () => json(output({ output: [{ type: "message", content: [{ type: "refusal", refusal: "Cannot comply" }] }] })))
    await expect(f.adapter.submit(request())).resolves.toMatchObject({ status: "rejected", error: { type: "image_generation_empty" } })
  })
  it.each([{ output: [{ id: "ig", type: "image_generation_call", status: "in_progress", result: b64 }] }, { output: [{ id: "ig", type: "image_generation_call", status: "completed", result: "bad" }] }, { status: "queued" }, { output: null }])("retains unconfirmed acceptance for malformed or nonterminal responses", async patch => {
    const f = fixture(async () => json(output(patch)))
    await expect(f.adapter.submit(request())).rejects.toThrow()
    expect(f.secrets[0]?.disposed).toBe(true)
  })
  it("rejects invalid options and pre-aborted calls before credentials or network", async () => {
    let count = 0
    const f = fixture(async () => { count++; return json(output()) })
    const controller = new AbortController(); controller.abort()
    await expect(f.adapter.submit(request({ signal: controller.signal }))).resolves.toMatchObject({ status: "rejected", error: { type: "invalid_request" } })
    expect(() => request({ options: { model: "other" } })).toThrow("unsupported")
    expect(count).toBe(0); expect(f.secrets).toHaveLength(0)
  })
  it("distinguishes explicit rejection from oversized or disconnected accepted responses", async () => {
    const auth = fixture(async () => json({ error: { message: "Invalid key" } }, 401))
    await expect(auth.adapter.submit(request())).resolves.toMatchObject({ status: "rejected", error: { statusCode: 401 } })
    const oversized = fixture(async () => json(output()), 20)
    await expect(oversized.adapter.submit(request())).rejects.toThrow("exceeds")
    const disconnected = fixture(async () => { throw new Error("connection reset") })
    await expect(disconnected.adapter.submit(request())).rejects.toThrow("connection reset")
    expect(disconnected.secrets[0]?.disposed).toBe(true)
  })
  it("persists resources across restart, deduplicates and never resubmits an unconfirmed generation", async () => {
    const storeDir = await mkdtemp(join(tmpdir(), "wanex-responses-image-"))
    const storage = createStorageTestStore({ kind: "local-system-service", storeDir, mode: "oneshot", serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") })
    let count = 0; let disconnect = false
    const f = fixture(async () => { count++; if (disconnect) throw new Error("connection reset after POST"); return json(output()) })
    const runtime = () => new WanexMediaGenerationRuntime({ storage, adapters: [f.adapter] })
    try {
      const a = runtime()
      const req = { operation: "image.generate" as const, modelEndpoint: modelEndpointExecutionBinding(endpoint), prompt: "Draw a moon", outputModality: "image" as const, idempotencyKey: "exact-image-operation" }
      const first = await a.submit(req)
      expect((await a.runOnce()).operation?.state).toBe("succeeded")
      const b = runtime()
      expect((await b.submit(req)).operation.id).toBe(first.operation.id)
      expect((await b.runOnce()).status).toBe("idle")
      const resourceId = (await b.get(first.operation.id))!.outputResourceIds[0]!
      expect(await storage.getResource({ resourceId })).toMatchObject({ mediaType: "image/webp", state: "available", metadata: { responseId: "resp_exact", usage: { total_tokens: 30 } } })
      expect(count).toBe(1)
      disconnect = true
      const uncertain = await b.submit({ ...req, idempotencyKey: "unconfirmed-image-operation" })
      expect((await b.runOnce()).operation?.state).toBe("recovery_required")
      const c = runtime()
      expect((await c.submit({ ...req, idempotencyKey: "unconfirmed-image-operation" })).operation.id).toBe(uncertain.operation.id)
      await c.runOnce()
      expect(count).toBe(2)
    } finally { await storage.dispose(); await rm(storeDir, { recursive: true, force: true }) }
  })
})
