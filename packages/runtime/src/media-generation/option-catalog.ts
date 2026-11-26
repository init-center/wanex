import { normalizeModelOptions, type ModelOptionDescriptor } from "@wanex/protocol"

const aspectRatios = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"]

function choice(name: string, description: string, values: readonly string[]): ModelOptionDescriptor {
  return { name, description, type: "string", enum: values }
}

function count(maximum: number): ModelOptionDescriptor {
  return { name: "n", description: "Number of images to generate.", type: "integer", minimum: 1, maximum }
}

const catalog: readonly {
  readonly protocolId: string
  readonly modelIds: readonly string[]
  readonly options: readonly ModelOptionDescriptor[]
}[] = [
  {
    protocolId: "openai-images",
    modelIds: ["gpt-image-1", "gpt-image-1-mini", "gpt-image-1.5", "gpt-image-2", "gpt-image-2.5-sunburst", "gpt-image-2.5-flare"],
    options: [
      count(10),
      choice("quality", "Image rendering quality.", ["auto", "low", "medium", "high"]),
      choice("size", "Output image dimensions.", ["auto", "1024x1024", "1024x1536", "1536x1024"]),
      choice("output_format", "Output image format.", ["png", "jpeg", "webp"])
    ]
  },
  {
    protocolId: "openai-images",
    modelIds: ["dall-e-3"],
    options: [count(1), choice("quality", "Image rendering quality.", ["standard", "hd"]),
      choice("size", "Output image dimensions.", ["1024x1024", "1024x1792", "1792x1024"]),
      choice("style", "Image rendering style.", ["vivid", "natural"])]
  },
  {
    protocolId: "openai-images",
    modelIds: ["dall-e-2"],
    options: [count(10), choice("size", "Output image dimensions.", ["256x256", "512x512", "1024x1024"])]
  },
  {
    protocolId: "gemini-image",
    modelIds: ["gemini-2.5-flash-image"],
    options: [choice("aspect_ratio", "Output image aspect ratio.", aspectRatios)]
  },
  {
    protocolId: "gemini-image",
    modelIds: ["gemini-nano-banana-2.1", "gemini-3.1-flash-image", "gemini-3-pro-image"],
    options: [choice("aspect_ratio", "Output image aspect ratio.", aspectRatios),
      choice("image_size", "Output image resolution tier.", ["1K", "2K", "4K"]),
      choice("output_mime_type", "Output image media type.", ["image/png", "image/jpeg"])]
  },
  {
    protocolId: "volcengine-seedream",
    modelIds: ["doubao-seedream-4-0-250828"],
    options: [choice("size", "Output image resolution tier.", ["1K", "2K", "4K"]),
      { name: "watermark", description: "Include the provider watermark.", type: "boolean" }]
  },
  {
    protocolId: "volcengine-seedream",
    modelIds: ["doubao-seedream-4-5-251128"],
    options: [choice("size", "Output image resolution tier.", ["2K", "4K"]),
      { name: "watermark", description: "Include the provider watermark.", type: "boolean" }]
  }
]

/** Exact IDs with bundled option declarations, not account availability. */
export function imageGenerationOptionModelIds(protocolId: string): readonly string[] {
  return catalog.filter((entry) => entry.protocolId === protocolId)
    .flatMap((entry) => entry.modelIds).sort()
}

/** Conservative, exact-ID catalog. Unknown IDs never inherit family-wide options. */
export function imageGenerationOptionCatalog(protocolId: string, modelId: string): readonly ModelOptionDescriptor[] {
  // Hosted tool parameters belong to the explicitly selected protocol, not
  // to an inferred capability of every mainline language model.
  if (protocolId === "openai-responses-image") return normalizeModelOptions([
    choice("image_model", "Image model used by the hosted tool.", ["gpt-image-1-mini", "gpt-image-1.5", "gpt-image-2", "gpt-image-2.5-sunburst", "gpt-image-2.5-flare"]),
    choice("quality", "Image rendering quality.", ["auto", "low", "medium", "high"]),
    choice("size", "Output image dimensions.", ["auto", "1024x1024", "1024x1536", "1536x1024"]),
    choice("output_format", "Output image format.", ["png", "jpeg", "webp"]),
    { name: "output_compression", description: "JPEG or WebP compression percentage.", type: "integer", minimum: 0, maximum: 100 },
    choice("background", "Output image background.", ["auto", "opaque", "transparent"]),
    choice("action", "Generate a new image or edit the supplied images.", ["auto", "generate", "edit"])
  ])
  // OpenRouter support is endpoint-specific, not implied by a model slug.
  const entry = catalog.find((entry) => entry.protocolId === protocolId && entry.modelIds.includes(modelId))
  return normalizeModelOptions(entry?.options ?? [])
}
