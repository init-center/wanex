import { describe, expect, it } from "vite-plus/test"
import type { MediaGenerationModelEndpoint } from "@wanex/protocol"
import { validateModelOptionValues } from "@wanex/protocol"
import { imageGenerationOptionCatalog, imageGenerationOptionModelIds, prepareMediaGenerationOperationBinding } from "../src/media-generation/index.js"
import { modelEndpointDigest, modelEndpointToJson, modelEndpointFromJson, modelEndpointExecutionBinding, modelEndpointFromExecutionBinding } from "../src/provider/index.js"

describe("image generation option catalog", () => {
  it.each([
    ["openai-images", ["dall-e-2", "dall-e-3", "gpt-image-1", "gpt-image-1-mini", "gpt-image-1.5", "gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"]],
    ["gemini-image", ["gemini-2.5-flash-image", "gemini-3-pro-image", "gemini-3.1-flash-image", "gemini-nano-banana-2.1"]],
    ["volcengine-seedream", ["doubao-seedream-4-0-250828", "doubao-seedream-4-5-251128"]],
    ["openrouter-images", []],
    ["openai-compatible", []],
    ["unknown", []]
  ] as const)("lists only exact declared option models for %s", (protocolId, expected) => {
    const ids = imageGenerationOptionModelIds(protocolId)
    expect(ids).toEqual(expected)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) {
      expect(imageGenerationOptionCatalog(protocolId, id).length).toBeGreaterThan(0)
      expect(imageGenerationOptionCatalog(protocolId, `${id}-future`)).toEqual([])
      expect(imageGenerationOptionCatalog("unknown", id)).toEqual([])
    }
    // Returned candidates must not expose mutable owner data.
    ;(ids as string[]).push("injected")
    expect(imageGenerationOptionModelIds(protocolId)).toEqual(expected)
  })

  it("is model-specific and conservative for unknown or endpoint-routed models", () => {
    const gpt = imageGenerationOptionCatalog("openai-images", "gpt-image-1")
    expect(validateModelOptionValues(gpt, { quality: "high", n: 10 })).toMatchObject({ n: 10 })
    expect(() => validateModelOptionValues(imageGenerationOptionCatalog("openai-images", "dall-e-3"), { n: 2 })).toThrow("invalid")
    expect(() => validateModelOptionValues(imageGenerationOptionCatalog("openai-images", "dall-e-3"), { quality: "high" })).toThrow("invalid")
    expect(imageGenerationOptionCatalog("openai-images", "gpt-image-future")).toEqual([])
    expect(imageGenerationOptionCatalog("gemini-image", "gemini-2.5-flash-image").map((entry) => entry.name)).toEqual(["aspect_ratio"])
    expect(imageGenerationOptionCatalog("gemini-image", "gemini-nano-banana-2.1").map((entry) => entry.name)).toEqual(["aspect_ratio", "image_size", "output_mime_type"])
    expect(() => validateModelOptionValues(imageGenerationOptionCatalog("volcengine-seedream", "doubao-seedream-4-5-251128"), { size: "1K" })).toThrow("invalid")
    expect(imageGenerationOptionCatalog("openrouter-images", "google/gemini-3.1-flash-image")).toEqual([])
  })

  it("includes normalized metadata in persistence and immutable endpoint evidence", () => {
    const endpoint = imageEndpoint()
    expect(modelEndpointFromJson(modelEndpointToJson(endpoint))).toEqual(endpoint)
    const binding = modelEndpointExecutionBinding(endpoint)
    const reordered = { ...endpoint, model: { ...endpoint.model, generationOptions: [...endpoint.model.generationOptions!].reverse() } }
    expect(modelEndpointDigest(reordered)).toBe(binding.endpointDigest)
    const changed = { ...endpoint, model: { ...endpoint.model, generationOptions: [] } }
    expect(modelEndpointDigest(changed)).not.toBe(binding.endpointDigest)
    expect(() => modelEndpointFromExecutionBinding({ ...binding, model: changed.model })).toThrow("digest")
    expect(() => prepareMediaGenerationOperationBinding({
      operation: "image.generate", modelEndpoint: modelEndpointExecutionBinding(changed), prompt: "draw", outputModality: "image", options: { quality: "high" }
    })).toThrow("unsupported")
    expect(() => modelEndpointToJson({ ...endpoint, model: { ...endpoint.model, operations: ["conversation"] } })).toThrow("image.generate")
  })
})

function imageEndpoint(): MediaGenerationModelEndpoint {
  return {
    id: "image-catalog", connection: { id: "catalog", providerId: "openai" }, protocol: { id: "openai-images" },
    model: { id: "gpt-image-1", operations: ["image.generate"], inputModalities: ["text"], outputModalities: ["image"], features: [],
      generationOptions: imageGenerationOptionCatalog("openai-images", "gpt-image-1"), catalog: { source: "builtin", catalogId: "test.options", revision: "1" } }
  }
}
