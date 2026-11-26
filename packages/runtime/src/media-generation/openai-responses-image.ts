import { validateModelOptionValues, type JsonValue, type ModelEndpoint } from "@wanex/protocol"
import { modelEndpointFromExecutionBinding } from "../provider/model-endpoint.js"
import type { SecretResolverPort } from "../secrets/index.js"
import { assertSafeBaseUrl, globalImageFetch, inputDataUrl, MAX_IMAGE_OUTPUT_COUNT, optionalString, parseBase64ImageOutput, positiveBound, readBoundedResponse, record, rejected, rejectedHttp, requiredString, type ImageAdapterFetch } from "./image-adapter-helpers.js"
import type { MediaGenerationAdapter, MediaGenerationPollResult, MediaGenerationProviderOutput, MediaGenerationSubmitRequest, MediaGenerationSubmitResult } from "./types.js"

/** A media operation mediated by a mainline model's hosted image tool. Its
 * frozen protocol keeps it distinct from both conversation and Images API. */
export class OpenAIResponsesImageAdapter implements MediaGenerationAdapter {
  readonly protocolId = "openai-responses-image"
  readonly #secrets: SecretResolverPort
  readonly #fetch: ImageAdapterFetch
  readonly #maxBytes: number
  constructor(options: { readonly secretResolver: SecretResolverPort; readonly fetch?: ImageAdapterFetch; readonly maxResponseBytes?: number }) {
    this.#secrets = options.secretResolver
    this.#fetch = options.fetch ?? globalImageFetch
    this.#maxBytes = positiveBound(options.maxResponseBytes ?? 32 * 1024 * 1024, "Responses image maxResponseBytes")
  }
  canExecute(endpoint: ModelEndpoint): boolean {
    return endpoint.protocol.id === this.protocolId && !!endpoint.connection.baseUrl && !!endpoint.connection.secretRef &&
      endpoint.model.operations.includes("image.generate") && endpoint.model.inputModalities.includes("text") && endpoint.model.outputModalities.includes("image")
  }
  async submit(request: MediaGenerationSubmitRequest): Promise<MediaGenerationSubmitResult> {
    let prepared: ReturnType<typeof prepare>
    try { prepared = prepare(request) } catch (error) { return rejected("invalid_request", error) }
    let secret
    try { secret = await this.#secrets.resolve(prepared.secretRef, { modelEndpointId: prepared.endpoint.id, signal: request.signal }) }
    catch (error) { return rejected("credential_unavailable", error) }
    try {
      let key: string
      try { key = secret.reveal() } catch (error) { return rejected("credential_unavailable", error) }
      const response = await this.#fetch(`${prepared.baseUrl}/responses`, {
        method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify(prepared.body), signal: request.signal, redirect: "error"
      })
      // An interrupted/oversized body after POST may have incurred a completed
      // generation. Let the runtime record an unconfirmed submission, never
      // claim rejection or automatically submit the operation again.
      const bytes = await readBoundedResponse(response, this.#maxBytes, request.signal, "Responses image response")
      if (!response.ok) return rejectedHttp(response, bytes, "Responses image")
      return parseOutputs(bytes, prepared.endpoint, response.headers.get("x-request-id"), prepared.outputFormat)
    } finally { secret.dispose() }
  }
  async poll(): Promise<MediaGenerationPollResult> { throw new Error("Responses image generation completes synchronously") }
}

function prepare(request: MediaGenerationSubmitRequest) {
  if (request.signal.aborted) throw new Error("Responses image request is aborted")
  const binding = request.binding
  const endpoint = modelEndpointFromExecutionBinding({ endpointId: binding.endpointId, endpointDigest: binding.endpointDigest, connection: binding.connection, protocol: binding.protocol, model: binding.model })
  if (endpoint.protocol.id !== "openai-responses-image" || !endpoint.model.operations.includes("image.generate") || binding.request.operation !== "image.generate" || binding.request.outputModality !== "image") throw new Error("Responses image supports only image.generate")
  const baseUrl = requiredString(endpoint.connection.baseUrl, "Responses image baseUrl").replace(/\/+$/, "")
  assertSafeBaseUrl(baseUrl, "Responses image")
  const secretRef = requiredString(endpoint.connection.secretRef, "Responses image secretRef")
  const options = validateModelOptionValues(endpoint.model.generationOptions, binding.request.options)
  const tool: Record<string, JsonValue> = { type: "image_generation" }
  for (const [name, value] of Object.entries(options)) {
    if (!["image_model", "size", "quality", "output_format", "output_compression", "background", "action"].includes(name)) throw new Error(`unsupported Responses image option: ${name}`)
    tool[name === "image_model" ? "model" : name] = value
  }
  const content: JsonValue[] = [{ type: "input_text", text: binding.request.prompt }]
  if (request.inputs.length && !endpoint.model.inputModalities.includes("image")) throw new Error("Responses image model does not accept reference images")
  for (const input of request.inputs) {
    if (input.resource.kind !== "image" || !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(input.resource.mediaType ?? "")) throw new Error("unsupported Responses reference image")
    content.push({ type: "input_image", image_url: inputDataUrl(input.bytes, input.resource.mediaType) })
  }
  return { endpoint, baseUrl, secretRef, outputFormat: typeof options.output_format === "string" ? options.output_format : "png", body: { model: endpoint.model.id, store: false, stream: false,
    input: [{ role: "user", content }], tools: [tool], tool_choice: { type: "image_generation" } } }
}

function parseOutputs(bytes: Uint8Array, endpoint: ModelEndpoint, requestId: string | null, outputFormat: string): MediaGenerationSubmitResult {
  const body = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), "Responses image response")
  const responseId = requiredString(body.id, "Responses image response ID")
  if (body.status === "failed" || body.status === "cancelled" || body.status === "incomplete") return rejected("image_generation_incomplete", new Error(`Responses image response ${responseId} is ${body.status}`))
  if (body.status !== "completed" || !Array.isArray(body.output)) throw new Error("Responses image response has no confirmed terminal result")
  const calls = body.output.filter(raw => record(raw, "Responses output").type === "image_generation_call")
  if (!calls.length) return rejected("image_generation_empty", new Error("The model returned no generated image"))
  if (calls.length > MAX_IMAGE_OUTPUT_COUNT) throw new Error("Responses image output count exceeds limit")
  const ids = new Set<string>()
  const outputs: MediaGenerationProviderOutput[] = calls.map((raw, index) => {
    const call = record(raw, "Responses image call")
    const callId = requiredString(call.id, "Responses image call ID")
    if (ids.has(callId) || call.status !== "completed") throw new Error("Responses image call is duplicated or incomplete")
    ids.add(callId)
    const format = optionalString(call.output_format, "Responses image output format") ?? outputFormat
    if (!["png", "jpeg", "webp"].includes(format)) throw new Error("Responses image output format is invalid")
    const revisedPrompt = optionalString(call.revised_prompt, "Responses image revised prompt")
    return { ...parseBase64ImageOutput(call.result, index, "Responses image", `image/${format}`), metadata: {
      providerId: endpoint.connection.providerId, modelId: endpoint.model.id, responseId, callId,
      ...(requestId === null ? {} : { requestId }), ...(revisedPrompt === undefined ? {} : { revisedPrompt }),
      // Physical-call usage has one owner, even when several images are returned.
      ...(index !== 0 || body.usage === undefined ? {} : { usage: body.usage as JsonValue })
    } }
  })
  return { status: "completed", outputs }
}
