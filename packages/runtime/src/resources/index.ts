import type {
  IngestResourceRequest,
  ResourceRecord
} from "@wanex/protocol"
import type { RuntimeStore } from "@wanex/storage"
import { exportEnvironmentFile } from "./environment-export.js"
import { providerOutputToIngestRequest } from "./provider-output.js"
import type {
  ProviderArtifactOutput,
  EnvironmentArtifactScope,
  EnvironmentFileExportRequest,
  WanexResourceRuntimeOptions
} from "./types.js"

export const WANEX_RUNTIME_RESOURCES = "wanex-runtime-resources" as const

export type {
  ArtifactBundle,
  ContextResourceSummary,
  ProviderArtifactBase,
  ProviderArtifactOutput,
  ProviderAsyncOperationArtifactOutput,
  ProviderBase64ArtifactOutput,
  ProviderFileArtifactOutput,
  ProviderInlineBytesArtifactOutput,
  ProviderRemoteUrlArtifactOutput,
  ProviderResourceInputAsyncOperationSource,
  ProviderResourceInputBase,
  ProviderResourceInputLocalResourceSource,
  ProviderResourceInputProviderFileSource,
  ProviderResourceInputRemoteUrlSource,
  ProviderResourceInputSource,
  ResourcePreviewKind,
  ResourceUiDescriptor,
  WanexResourceRuntimeOptions
} from "./types.js"
export { sha256Bytes, stableResourceLogicalPath } from "./path.js"
export { providerOutputToIngestRequest } from "./provider-output.js"
export {
  DEFAULT_DOCUMENT_MAX_CHARS,
  DEFAULT_TURN_EXTRACTED_DOCUMENT_MAX_CHARS,
  DEFAULT_UTF8_DOCUMENT_MAX_BYTES,
  createDocumentProjector,
  createUtf8DocumentExtractor,
  isExtractableTextMediaType,
  isOfficeDocumentMediaType,
  normalizeMediaType,
  supportsNativeProviderDocument,
  type DocumentExtractionRequest,
  type DocumentExtractor,
  type DocumentProjector,
  type ExtractedDocumentText
} from "./document-extraction.js"
export {
  admitUserMessage,
  canonicalizeUserMessageInput,
  assertTurnResourcesMatchBinding,
  validateCanonicalUserMessage,
  prepareProviderReplayResources,
  readExactResourceBytes,
  prepareProviderImage,
  resourceInputModality
} from "./input.js"
export {
  resourceToContextSummary,
  resourceToMessagePart,
  resourceToProviderInput,
  resourceToUiDescriptor,
  resourcesToArtifactBundle
} from "./projections.js"

export class WanexResourceRuntime {
  private readonly storage: Pick<RuntimeStore, "ingestResource">

  constructor(options: WanexResourceRuntimeOptions) {
    this.storage = options.storage
  }

  async ingestProviderOutput(
    output: ProviderArtifactOutput
  ): Promise<ResourceRecord> {
    return await this.storage.ingestResource(
      providerOutputToIngestRequest(output)
    )
  }

  async ingestBytes(request: IngestResourceRequest): Promise<ResourceRecord> {
    return await this.storage.ingestResource(request)
  }

  async exportEnvironmentFile(
    scope: EnvironmentArtifactScope,
    request: EnvironmentFileExportRequest
  ): Promise<ResourceRecord> {
    return await exportEnvironmentFile(this.storage, scope, request)
  }
}
