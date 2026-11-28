import type {
  ModelInputModality,
  ResourceInputEvidence,
  ResourceRecord
} from "@wanex/protocol"
import {
  isExtractableTextMediaType,
  isOfficeDocumentMediaType
} from "./document-extraction.js"

export function resourceInputModality(
  resource: Pick<ResourceRecord, "kind" | "mediaType"> | ResourceInputEvidence
): ModelInputModality {
  if (resource.kind === "image") return "image"
  if (resource.kind === "audio") return "audio"
  if (resource.kind === "video") return "video"
  if (resource.kind === "document") return "document"
  const mediaType = resource.mediaType
  if (mediaType?.startsWith("image/")) return "image"
  if (mediaType?.startsWith("audio/")) return "audio"
  if (mediaType?.startsWith("video/")) return "video"
  if (
    mediaType === "application/pdf" ||
    isExtractableTextMediaType(mediaType) ||
    isOfficeDocumentMediaType(mediaType)
  ) {
    return "document"
  }
  throw new Error(
    `resource kind ${resource.kind} with media type ${mediaType ?? "unknown"} is not a provider input modality`
  )
}
