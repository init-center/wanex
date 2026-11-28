import { createHash } from "node:crypto"
import type {
  MessagePart,
  ModelEndpoint,
  ModelInputModality,
  ProviderProtocolDescriptor,
  ResourceInputEvidence,
  ResourceMessagePart,
  ResourceRecord,
  SessionTurnExecutionBinding,
  ToolResultContentPart,
  ToolResultMessagePart,
  UserMessageInputPart
} from "@wanex/protocol"
import type { CoreStore } from "@wanex/storage"
import type {
  PreparedProviderResourcePart,
  PreparedProviderReplayMessage,
  PreparedProviderReplayPart,
  PreparedProviderToolResultContentPart,
  PreparedProviderToolResultPart,
  ProviderReplayMessage
} from "../provider/types.js"
import { toolResultResourceDelivery } from "../provider/tool-result-media.js"
import { canonicalJson, toolResultResourceDescriptor } from "../provider/replay.js"
import {
  findModelCapabilityRouteExecutionBinding,
  IMAGE_UNDERSTANDING_REQUIREMENT
} from "../provider/capability-route.js"
import {
  normalizeToolResultContent,
  toolResultContentDigest
} from "../tools/parts.js"
import {
  isExtractableTextMediaType,
  isOfficeDocumentMediaType
} from "./document-extraction.js"

const RESOURCE_CHUNK_BYTES = 256 * 1024
const MAX_RESOURCE_BYTES = 25 * 1024 * 1024
const MAX_PROVIDER_REPLAY_RESOURCE_BYTES = 50 * 1024 * 1024

export interface AdmittedUserMessage {
  readonly content: readonly MessagePart[]
  readonly resources: readonly ResourceInputEvidence[]
}

/**
 * Assigns stable message-part ids before durable Session admission. Provider
 * capability checks remain in admitUserMessage; this function only turns the
 * caller-facing input into the canonical durable representation.
 */
export async function canonicalizeUserMessageInput(
  storage: Pick<CoreStore, "getResource">,
  input: readonly UserMessageInputPart[]
): Promise<AdmittedUserMessage> {
  const { content, resources } = await canonicalizeUserMessageInputWithResources(storage, input)
  return { content, resources }
}

async function canonicalizeUserMessageInputWithResources(
  storage: Pick<CoreStore, "getResource">,
  input: readonly UserMessageInputPart[]
): Promise<AdmittedUserMessage & { readonly recordsById: ReadonlyMap<string, ResourceRecord> }> {
  if (input.length === 0) {
    throw new Error("agent runtime turn content must not be empty")
  }
  const content: MessagePart[] = []
  const resources: ResourceInputEvidence[] = []
  const recordsById = new Map<string, ResourceRecord>()
  for (const [index, part] of input.entries()) {
    if (part.type === "text") {
      if (part.text.length === 0) {
        throw new Error(`agent runtime text part ${index} must not be empty`)
      }
      content.push({ type: "text", id: `user_text_${index}`, text: part.text })
      continue
    }
    if (part.resourceId.length === 0) {
      throw new Error(`agent runtime resource part ${index} must have a resourceId`)
    }
    if (recordsById.has(part.resourceId)) {
      throw new Error(`agent runtime resource is duplicated: ${part.resourceId}`)
    }
    const resource = await storage.getResource({ resourceId: part.resourceId })
    if (resource === null) {
      throw new Error(`agent runtime resource not found: ${part.resourceId}`)
    }
    assertResourceAvailable(resource)
    recordsById.set(part.resourceId, resource)
    const evidence = resourceEvidence(resource)
    resources.push(evidence)
    content.push({ type: "resource", id: `user_resource_${index}`, ...evidence })
  }
  return { content, resources, recordsById }
}

/**
 * `describedImages` admits images for a model without image input; the caller
 * must then prove with assertImagesReachModel that the Turn binding carries an
 * image-understanding route that will describe them.
 * `extractableDocument` admits document resources whose text can be projected
 * locally at provider replay time for models without native document support.
 */
export interface UserMessageAdmissionOptions {
  readonly describedImages?: boolean
  readonly extractableDocument?: (
    resource: Pick<ResourceRecord, "kind" | "mediaType"> | ResourceInputEvidence
  ) => boolean
}

export async function admitUserMessage(
  storage: Pick<CoreStore, "getResource">,
  endpoint: ModelEndpoint,
  input: readonly UserMessageInputPart[],
  options: UserMessageAdmissionOptions = {}
): Promise<AdmittedUserMessage> {
  const { content, resources, recordsById } = await canonicalizeUserMessageInputWithResources(
    storage,
    input
  )
  let totalResourceBytes = 0
  for (const evidence of resources) {
    const resource = recordsById.get(evidence.resourceId)
    if (resource === undefined) {
      throw new Error(`agent runtime resource not found: ${evidence.resourceId}`)
    }
    totalResourceBytes = validateResourceForEndpoint(
      endpoint,
      resource,
      evidence,
      totalResourceBytes,
      options.describedImages === true,
      options.extractableDocument
    )
  }
  assertResourceCount(endpoint, resources.length)
  return { content, resources }
}

export async function validateCanonicalUserMessage(
  storage: Pick<CoreStore, "getResource">,
  endpoint: ModelEndpoint,
  content: readonly MessagePart[],
  options: UserMessageAdmissionOptions = {}
): Promise<readonly ResourceInputEvidence[]> {
  if (content.length === 0) {
    throw new Error("canonical user message content must not be empty")
  }
  const resources: ResourceInputEvidence[] = []
  const resourceIds = new Set<string>()
  let totalResourceBytes = 0
  for (const [index, part] of content.entries()) {
    if (part.visibility === "internal" || part.visibility === "provider_replay_only") {
      throw new Error(`canonical user message part ${index} must be public`)
    }
    if (part.type === "text") {
      if (part.text.length === 0) {
        throw new Error(`canonical user message text part ${index} must not be empty`)
      }
      continue
    }
    if (part.type !== "resource") {
      throw new Error("canonical user message supports only text and resource parts")
    }
    const evidence = resourcePartEvidence(part)
    if (resourceIds.has(evidence.resourceId)) {
      throw new Error(`canonical user message resource is duplicated: ${evidence.resourceId}`)
    }
    resourceIds.add(evidence.resourceId)
    const resource = await storage.getResource({ resourceId: evidence.resourceId })
    if (resource === null) {
      throw new Error(`canonical user message resource not found: ${evidence.resourceId}`)
    }
    totalResourceBytes = validateResourceForEndpoint(
      endpoint,
      resource,
      evidence,
      totalResourceBytes,
      options.describedImages === true,
      options.extractableDocument
    )
    resources.push(evidence)
  }
  assertResourceCount(endpoint, resources.length)
  return resources
}

/**
 * A model without image input may only receive image resources when its Turn
 * binding carries the image-understanding route that describes them.
 */
export function assertImagesReachModel(binding: SessionTurnExecutionBinding): void {
  const model = binding.modelEndpoint.model
  if (model.inputModalities.includes("image")) return
  const image = binding.resources.find((resource) => resourceInputModality(resource) === "image")
  if (image === undefined) return
  if (findModelCapabilityRouteExecutionBinding(
    binding.capabilityRoutes,
    IMAGE_UNDERSTANDING_REQUIREMENT
  ) === undefined) {
    throw new Error(
      `model endpoint ${binding.modelEndpoint.endpointId} does not support image input for resource ${image.resourceId}`
    )
  }
}

export function assertTurnResourcesMatchBinding(
  content: readonly MessagePart[],
  resources: readonly ResourceInputEvidence[]
): void {
  const messageResources = content
    .filter((part): part is ResourceMessagePart => part.type === "resource")
    .map(resourcePartEvidence)
  if (
    messageResources.length !== resources.length ||
    messageResources.some((resource, index) =>
      !sameResourceEvidence(resource, resources[index]!)
    )
  ) {
    throw new Error("turn resource content does not match its execution binding")
  }
}

function sameResourceEvidence(
  left: ResourceInputEvidence,
  right: ResourceInputEvidence
): boolean {
  return left.resourceId === right.resourceId &&
    left.sha256 === right.sha256 &&
    left.sizeBytes === right.sizeBytes &&
    left.kind === right.kind &&
    left.mediaType === right.mediaType
}

export async function prepareProviderReplayResources(
  storage: Pick<CoreStore, "getResource" | "readResourceContent" | "prepareImageResource">,
  provider: {
    readonly protocol: ProviderProtocolDescriptor
    readonly inputModalities: readonly ModelInputModality[]
    readonly providerId?: string
    readonly modelId?: string
  },
  messages: readonly ProviderReplayMessage[],
  options: {
    readonly describedImages?: boolean
    readonly extractableDocument?: (
      resource: Pick<ResourceRecord, "kind" | "mediaType"> | ResourceInputEvidence
    ) => boolean
  } = {}
): Promise<PreparedProviderReplayMessage[]> {
  let totalResourceBytes = 0
  const preparedMessages: PreparedProviderReplayMessage[] = []
  const preparedCache = new Map<
    string,
    Promise<ResourceInputEvidence & { readonly bytes: Uint8Array; readonly originalResource?: ResourceInputEvidence }> | Promise<{ readonly bytes: Uint8Array }>
  >()
  const verifiedEvidence = new Map<string, Promise<void>>()
  const evidenceKey = (evidence: ResourceInputEvidence): string =>
    `${evidence.resourceId}:${evidence.sha256}:${evidence.sizeBytes}:${evidence.kind}:${evidence.mediaType ?? ""}`
  const verifyEvidenceOnce = (evidence: ResourceInputEvidence): Promise<void> => {
    const key = evidenceKey(evidence)
    let pending = verifiedEvidence.get(key)
    if (pending === undefined) {
      pending = assertExactResourceEvidence(storage, evidence)
      verifiedEvidence.set(key, pending)
    }
    return pending
  }
  const loadResource = (
    evidence: ResourceInputEvidence,
    mode: "normalize" | "preserve" | "raw"
  ) => {
    const eKey = evidenceKey(evidence)
    const key = `${eKey}:${mode}`
    const cached = preparedCache.get(key)
    if (cached !== undefined) return cached
    const pending = mode === "raw"
      ? readExactResourceBytes(storage, evidence).then((bytes) => {
          verifiedEvidence.set(eKey, Promise.resolve())
          return { bytes }
        })
      : prepareProviderImage(storage, evidence, mode).then((result) => {
          verifiedEvidence.set(eKey, Promise.resolve())
          return result
        })
    preparedCache.set(key, pending)
    return pending
  }
  for (const message of messages) {
    const content: PreparedProviderReplayPart[] = []
    for (const part of message.content) {
      if (part.type === "resource") {
        if (message.role === "assistant") {
          await verifyEvidenceOnce(part)
          const matchingState = message.providerState?.some((state) =>
            state.providerId === provider.providerId && state.modelId === provider.modelId &&
            typeof state.payload === "object" && state.payload !== null && !Array.isArray(state.payload) &&
            "protocol" in state.payload && "partId" in state.payload &&
            state.payload.protocol === provider.protocol.id && state.payload.partId === part.id)
          if (provider.protocol.id !== "gemini-generate-content" || !provider.inputModalities.includes("image") || !matchingState) {
            content.push({ type: "text", id: part.id, text: `[Assistant output ${canonicalJson(toolResultResourceDescriptor(part))}]` })
            continue
          }
          totalResourceBytes = addReplayResourceBytes(totalResourceBytes, part)
          content.push({ ...part, ...await loadResource(part, "preserve") })
          continue
        }
        if (message.role !== "user") {
          throw new Error("provider resource input is only valid in user messages")
        }
        // An image this model cannot see is kept (with verified bytes) for the
        // image describer, and an extractable document is kept for the document
        // projector, which replaces it before the provider sees it.
        const modality = resourceInputModality(part)
        const allowFallback =
          (options.describedImages === true && modality === "image") ||
          (modality === "document" && options.extractableDocument?.(part) === true)
        if (!allowFallback) {
          assertProviderSupportsResource(provider.inputModalities, part)
        }
        totalResourceBytes = addReplayResourceBytes(totalResourceBytes, part)
        const prepared = resourceInputModality(part) === "image"
          ? await loadResource(part, "normalize")
          : await loadResource(part, "raw")
        totalResourceBytes = addReplayResourceBytes(totalResourceBytes - part.sizeBytes, { ...part, ...prepared })
        content.push({ ...part, ...prepared } satisfies PreparedProviderResourcePart)
        continue
      }
      if (part.type === "tool_result") {
        if (message.role !== "tool") {
          throw new Error("provider tool result is only valid in tool messages")
        }
        const prepared = await prepareToolResult(
          provider,
          part,
          totalResourceBytes,
          loadResource,
          verifyEvidenceOnce
        )
        totalResourceBytes = prepared.totalResourceBytes
        content.push(prepared.part)
        continue
      }
      content.push(part)
    }
    preparedMessages.push({ role: message.role, content, providerState: message.providerState })
  }
  return preparedMessages
}

async function prepareToolResult(
  provider: {
    readonly protocol: ProviderProtocolDescriptor
    readonly inputModalities: readonly ModelInputModality[]
  },
  part: ToolResultMessagePart,
  initialResourceBytes: number,
  loadResource: (
    evidence: ResourceInputEvidence,
    mode: "normalize" | "preserve" | "raw"
  ) => Promise<
    | (ResourceInputEvidence & { readonly bytes: Uint8Array; readonly originalResource?: ResourceInputEvidence })
    | { readonly bytes: Uint8Array }
  >,
  verifyEvidenceOnce: (evidence: ResourceInputEvidence) => Promise<void>
): Promise<{
  readonly part: PreparedProviderToolResultPart
  readonly totalResourceBytes: number
}> {
  const normalized = normalizeToolResultContent(part.content)
  if (toolResultContentDigest(normalized) !== part.contentDigest) {
    throw new Error(`tool result content digest mismatch: ${part.toolCallId}`)
  }
  let totalResourceBytes = initialResourceBytes
  const content: PreparedProviderToolResultContentPart[] = []
  for (const item of normalized) {
    if (item.type !== "resource") {
      content.push(item)
      continue
    }
    totalResourceBytes = addReplayResourceBytes(totalResourceBytes, item)
    if (toolResultResourceDelivery(provider, item) === "descriptor") {
      await verifyEvidenceOnce(item)
      content.push(item)
      continue
    }
    const prepared = resourceInputModality(item) === "image"
      ? await loadResource(item, "normalize")
      : await loadResource(item, "raw")
    totalResourceBytes = addReplayResourceBytes(totalResourceBytes - item.sizeBytes, { ...item, ...prepared })
    content.push({ ...item, ...prepared })
  }
  return {
    part: { ...part, content },
    totalResourceBytes
  }
}

function assertProviderSupportsResource(
  inputModalities: readonly ModelInputModality[],
  resource: ResourceInputEvidence
): void {
  const modality = resourceInputModality(resource)
  if (!inputModalities.includes(modality)) {
    throw new Error(
      `provider does not support ${modality} input for resource ${resource.resourceId}`
    )
  }
}

function addReplayResourceBytes(
  total: number,
  resource: ResourceInputEvidence
): number {
  if (!Number.isSafeInteger(resource.sizeBytes) || resource.sizeBytes <= 0) {
    throw new Error(`resource has invalid size: ${resource.resourceId}`)
  }
  if (resource.sizeBytes > MAX_RESOURCE_BYTES) {
    throw new Error(
      `resource ${resource.resourceId} exceeds the ${MAX_RESOURCE_BYTES} byte input limit`
    )
  }
  const next = total + resource.sizeBytes
  if (next > MAX_PROVIDER_REPLAY_RESOURCE_BYTES) {
    throw new Error(
      `provider replay resources exceed the ${MAX_PROVIDER_REPLAY_RESOURCE_BYTES} byte input limit`
    )
  }
  return next
}

async function assertExactResourceEvidence(
  storage: Pick<CoreStore, "getResource">,
  evidence: ResourceInputEvidence
): Promise<void> {
  const resource = await storage.getResource({ resourceId: evidence.resourceId })
  if (resource === null) {
    throw new Error(`resource not found while preparing provider input: ${evidence.resourceId}`)
  }
  assertResourceMatchesEvidence(resource, evidence)
}

export async function readExactResourceBytes(
  storage: Pick<CoreStore, "getResource" | "readResourceContent">,
  evidence: ResourceInputEvidence
): Promise<Uint8Array> {
  const resource = await storage.getResource({ resourceId: evidence.resourceId })
  if (resource === null) {
    throw new Error(`resource not found while preparing provider input: ${evidence.resourceId}`)
  }
  assertResourceMatchesEvidence(resource, evidence)
  const content = new Uint8Array(evidence.sizeBytes)
  let offset = 0
  while (offset < evidence.sizeBytes) {
    const chunk = await storage.readResourceContent({
      resourceId: evidence.resourceId,
      expectedSha256: evidence.sha256,
      offset,
      limit: Math.min(RESOURCE_CHUNK_BYTES, evidence.sizeBytes - offset)
    })
    if (chunk === null) {
      throw new Error(`resource disappeared while reading: ${evidence.resourceId}`)
    }
    if (
      chunk.resourceId !== evidence.resourceId ||
      chunk.sha256 !== evidence.sha256 ||
      chunk.totalSizeBytes !== evidence.sizeBytes ||
      chunk.offset !== offset ||
      chunk.content.byteLength === 0
    ) {
      throw new Error(`resource chunk evidence mismatch: ${evidence.resourceId}`)
    }
    content.set(chunk.content, offset)
    offset += chunk.content.byteLength
    if (chunk.eof !== (offset === evidence.sizeBytes)) {
      throw new Error(`resource chunk eof mismatch: ${evidence.resourceId}`)
    }
  }
  const actualSha256 = createHash("sha256").update(content).digest("hex")
  if (actualSha256 !== evidence.sha256) {
    throw new Error(
      `resource bytes changed: ${evidence.resourceId} expected ${evidence.sha256}, got ${actualSha256}`
    )
  }
  return content
}

/** The canonical resource stays unchanged; evidence here identifies the actual wire bytes. */
export async function prepareProviderImage(
  storage: Pick<CoreStore, "getResource" | "readResourceContent" | "prepareImageResource">,
  source: ResourceInputEvidence,
  mode: "normalize" | "preserve"
): Promise<ResourceInputEvidence & { readonly bytes: Uint8Array; readonly originalResource?: ResourceInputEvidence }> {
  const prepared = await storage.prepareImageResource({ resource: resourcePartEvidence(source), mode })
  const evidence = resourceEvidence(prepared.resource)
  if (mode === "preserve" && (!sameResourceEvidence(source, evidence) || prepared.transformed)) {
    throw new Error("signed image preparation must preserve its exact evidence")
  }
  return { ...evidence, bytes: await readExactResourceBytes(storage, evidence),
    ...(sameResourceEvidence(source, evidence) ? {} : { originalResource: resourcePartEvidence(source) }) }
}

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

function assertResourceAvailable(resource: ResourceRecord): void {
  if (resource.state !== "available") {
    throw new Error(`resource is not available: ${resource.id} (${resource.state})`)
  }
  if (!Number.isSafeInteger(resource.sizeBytes) || resource.sizeBytes <= 0) {
    throw new Error(`resource has invalid size: ${resource.id}`)
  }
  if (!/^[a-f0-9]{64}$/.test(resource.sha256)) {
    throw new Error(`resource has invalid sha256: ${resource.id}`)
  }
}

function assertResourceMatchesEvidence(
  resource: ResourceRecord,
  evidence: ResourceInputEvidence
): void {
  assertResourceAvailable(resource)
  if (
    resource.sha256 !== evidence.sha256 ||
    resource.sizeBytes !== evidence.sizeBytes ||
    resource.kind !== evidence.kind ||
    resource.mediaType !== evidence.mediaType
  ) {
    throw new Error(`resource metadata changed: ${evidence.resourceId}`)
  }
}

function validateResourceForEndpoint(
  endpoint: ModelEndpoint,
  resource: ResourceRecord,
  evidence: ResourceInputEvidence,
  totalResourceBytes: number,
  describedImages: boolean,
  extractableDocument?: (
    resource: Pick<ResourceRecord, "kind" | "mediaType"> | ResourceInputEvidence
  ) => boolean
): number {
  assertResourceMatchesEvidence(resource, evidence)
  const modality = resourceInputModality(resource)
  if (
    !endpoint.model.inputModalities.includes(modality) &&
    !(describedImages && modality === "image") &&
    !(modality === "document" && extractableDocument?.(resource) === true)
  ) {
    throw new Error(
      `model endpoint ${endpoint.id} does not support ${modality} input for resource ${resource.id}`
    )
  }
  if (resource.sizeBytes > MAX_RESOURCE_BYTES) {
    throw new Error(
      `resource ${resource.id} exceeds the ${MAX_RESOURCE_BYTES} byte input limit`
    )
  }
  const nextTotal = totalResourceBytes + resource.sizeBytes
  if (nextTotal > MAX_PROVIDER_REPLAY_RESOURCE_BYTES) {
    throw new Error(
      `turn resources exceed the ${MAX_PROVIDER_REPLAY_RESOURCE_BYTES} byte input limit`
    )
  }
  return nextTotal
}

function assertResourceCount(endpoint: ModelEndpoint, count: number): void {
  const maxInputResources = endpoint.model.limits?.maxInputResources
  if (maxInputResources !== undefined && count > maxInputResources) {
    throw new Error(
      `model endpoint ${endpoint.id} accepts at most ${maxInputResources} input resources`
    )
  }
}

function resourceEvidence(resource: ResourceRecord): ResourceInputEvidence {
  return {
    resourceId: resource.id,
    sha256: resource.sha256,
    sizeBytes: resource.sizeBytes,
    kind: resource.kind,
    ...(resource.mediaType === undefined ? {} : { mediaType: resource.mediaType })
  }
}

function resourcePartEvidence(part: ResourceInputEvidence): ResourceInputEvidence {
  return {
    resourceId: part.resourceId,
    sha256: part.sha256,
    sizeBytes: part.sizeBytes,
    kind: part.kind,
    ...(part.mediaType === undefined ? {} : { mediaType: part.mediaType })
  }
}
