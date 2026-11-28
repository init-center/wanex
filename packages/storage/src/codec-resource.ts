import type {
  PrepareImageResourceRequest,
  PreparedImageResource,
  CleanupExpiredResourceTicketsRequest,
  DoctorReport,
  FileRecord,
  IngestResourceRequest,
  JsonValue,
  ListResourcesRequest,
  ResourceContentChunk,
  ResourceInputEvidence,
  ResourceProvenanceCause,
  ResourceProvenanceRecord,
  ResourceRecord,
  ResourceTicket,
  ResourceTicketCleanupReceipt
} from "@wanex/protocol"

import {
  expectResourceKind,
  expectResourceOrigin,
  expectResourceSource,
  expectResourceState,
  rpcRecord,
  toRpcJsonValue,
  withOptionalFields
} from "./codec-helpers.js"
import type {
  PrepareImageResourceWire,
  CleanupExpiredResourceTicketsWire,
  IngestResourceWire,
  ListResourceProvenanceWire,
  ListResourcesWire,
  RecordResourceProvenanceWire,
  ResourceInputEvidenceWire,
  ResourceProvenanceCauseWire
} from "./generated/storage-rpc.js"
import { digestCanonicalJson } from "./codec-canonical.js"

const TICKET_CAPABILITIES = ["read", "write"] as const
const DOCTOR_CHECK_STATES = ["ok", "warn", "error"] as const

export function toRpcPrepareImageResourceRequest(
  request: PrepareImageResourceRequest
): PrepareImageResourceWire {
  if (request.mode !== "normalize" && request.mode !== "preserve") {
    throw new Error("invalid image preparation mode")
  }
  return { resource: toRpcResourceInputEvidence(request.resource), mode: request.mode }
}

export function fromRpcPreparedImageResource(value: JsonValue): PreparedImageResource {
  const r = rpcRecord(value, "prepared image")
  const width = r.num("width")
  const height = r.num("height")
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new Error("prepared image dimensions must be positive integers")
  }
  return {
    resource: fromRpcResourceRecord(r.raw.resource ?? null),
    width,
    height,
    transformed: r.bool("transformed")
  }
}

export function fromRpcFileRecord(value: JsonValue): FileRecord {
  const r = rpcRecord(value, "file", "file record")
  return {
    resourceId: r.str("resource_id"),
    logicalPath: r.str("logical_path"),
    sizeBytes: r.num("size_bytes"),
    sha256: r.str("sha256"),
    updatedAt: r.num("updated_at")
  }
}

export function toRpcIngestResourceRequest(request: IngestResourceRequest): IngestResourceWire {
  return {
    id: request.id ?? null,
    logical_path: request.logicalPath ?? null,
    content_base64: Buffer.from(request.content).toString("base64"),
    media_type: request.mediaType ?? null,
    kind: request.kind ?? null,
    origin: request.origin ?? null,
    label: request.label ?? null,
    source:
      request.source === undefined
        ? null
        : {
            provider: request.source.provider ?? null,
            provider_file_id: request.source.providerFileId ?? null,
            provider_operation_id: request.source.providerOperationId ?? null,
            source_url: request.source.sourceUrl ?? null,
            source_expires_at: request.source.sourceExpiresAt ?? null
          },
    metadata: toRpcJsonValue(request.metadata ?? null),
    width: request.width ?? null,
    height: request.height ?? null,
    duration_ms: request.durationMs ?? null,
    expected_sha256: request.expectedSha256 ?? null
  }
}

export function toRpcListResourcesRequest(request: ListResourcesRequest): ListResourcesWire {
  return {
    kind: request.kind ?? null,
    origin: request.origin ?? null,
    state: request.state ?? null,
    limit: request.limit ?? null
  }
}

export function fromRpcResourceRecord(value: JsonValue): ResourceRecord {
  const r = rpcRecord(value, "resource", "resource record")
  return withOptionalFields(
    {
      id: r.str("id"),
      logicalPath: r.str("logical_path"),
      kind: expectResourceKind(r.raw.kind, "resource.kind"),
      origin: expectResourceOrigin(r.raw.origin, "resource.origin"),
      state: expectResourceState(r.raw.state, "resource.state"),
      sizeBytes: r.num("size_bytes"),
      sha256: r.str("sha256"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      mediaType: r.optStr("media_type"),
      label: r.optStr("label"),
      source: r.optField("source", expectResourceSource),
      metadata: r.optJson("metadata"),
      width: r.optNum("width"),
      height: r.optNum("height"),
      durationMs: r.optNum("duration_ms")
    }
  )
}

export function toRpcResourceInputEvidence(
  evidence: ResourceInputEvidence
): ResourceInputEvidenceWire {
  validateResourceInputEvidence(evidence)
  return {
    resource_id: evidence.resourceId,
    sha256: evidence.sha256,
    size_bytes: evidence.sizeBytes,
    kind: evidence.kind,
    media_type: evidence.mediaType ?? null
  }
}

export function fromRpcResourceInputEvidence(
  value: JsonValue,
  name = "resource evidence"
): ResourceInputEvidence {
  const r = rpcRecord(value, name)
  const evidence = withOptionalFields(
    {
      resourceId: r.str("resource_id"),
      sha256: r.str("sha256"),
      sizeBytes: r.num("size_bytes"),
      kind: expectResourceKind(r.raw.kind, `${name}.kind`)
    },
    { mediaType: r.optStr("media_type") }
  )
  validateResourceInputEvidence(evidence)
  return evidence
}

export function toRpcRecordResourceProvenanceRequest(
  request: import("@wanex/protocol").RecordResourceProvenanceRequest
): RecordResourceProvenanceWire {
  if (request.inputResources.length > 64) {
    throw new Error("resource provenance accepts at most 64 inputs")
  }
  assertUniqueResourceEvidence(request.inputResources, "resource provenance inputs")
  return {
    resource: toRpcResourceInputEvidence(request.resource),
    cause: toRpcResourceProvenanceCause(request.cause),
    input_resources: request.inputResources.map(toRpcResourceInputEvidence)
  }
}

export function toRpcListResourceProvenanceRequest(
  request: import("@wanex/protocol").ListResourceProvenanceRequest
): ListResourceProvenanceWire {
  if (request.causeId !== undefined && request.causeKind === undefined) {
    throw new Error("resource provenance causeId requires causeKind")
  }
  return {
    resource_id: request.resourceId ?? null,
    cause_kind: request.causeKind ?? null,
    cause_id: request.causeId ?? null,
    limit: request.limit ?? null
  }
}

export function fromRpcResourceProvenanceRecord(value: JsonValue): ResourceProvenanceRecord {
  const r = rpcRecord(value, "resource provenance")
  const resource = fromRpcResourceInputEvidence(
    r.raw.resource ?? null,
    "resource provenance.resource"
  )
  const cause = fromRpcResourceProvenanceCause(r.raw.cause ?? null)
  const inputResources = r.arr("input_resources", (input, index) =>
    fromRpcResourceInputEvidence(input, `resource provenance.input_resources.${index}`)
  )
  assertUniqueResourceEvidence(inputResources, "resource provenance inputs")
  const digest = r.str("digest")
  if (digest !== resourceProvenanceDigest({ resource, cause, inputResources })) {
    throw new Error("resource provenance digest is invalid")
  }
  const id = r.str("id")
  if (id !== `rprov_${digest}`) throw new Error("resource provenance id is invalid")
  return { id, resource, cause, inputResources, digest, createdAt: r.num("created_at") }
}

function toRpcResourceProvenanceCause(cause: ResourceProvenanceCause): ResourceProvenanceCauseWire {
  if (cause.kind === "image_normalization") {
    return {
      kind: cause.kind,
      normalization_key: requireNonEmpty(cause.normalizationKey, "normalizationKey"),
      policy: requireNonEmpty(cause.policy, "policy")
    }
  }
  if (cause.kind === "provider_output") {
    return {
      kind: cause.kind,
      invocation_id: requireNonEmpty(cause.invocationId, "invocationId"),
      part_id: requireNonEmpty(cause.partId, "partId")
    }
  }
  if (cause.kind === "media_generation") {
    return { kind: cause.kind, operation_id: requireNonEmpty(cause.operationId, "operationId") }
  }
  if (cause.kind === "image_description" || cause.kind === "image_question") {
    const fields = {
      description_key: requireNonEmpty(cause.descriptionKey, "descriptionKey"),
      endpoint_digest: requireNonEmpty(cause.endpointDigest, "endpointDigest"),
      prompt_version: requireNonEmpty(cause.promptVersion, "promptVersion")
    }
    return cause.kind === "image_question"
      ? { ...fields, kind: cause.kind, question_digest: cause.questionDigest, scope_key: cause.scopeKey }
      : { ...fields, kind: cause.kind }
  }
  return {
    kind: cause.kind,
    execution_id: requireNonEmpty(cause.executionId, "executionId"),
    session_id: requireNonEmpty(cause.sessionId, "sessionId"),
    turn_id: requireNonEmpty(cause.turnId, "turnId"),
    source_message_id: requireNonEmpty(cause.sourceMessageId, "sourceMessageId"),
    tool_call_id: requireNonEmpty(cause.toolCallId, "toolCallId")
  }
}

function fromRpcResourceProvenanceCause(value: JsonValue): ResourceProvenanceCause {
  const r = rpcRecord(value, "cause", "resource provenance cause")
  if (r.raw.kind === "image_normalization") {
    return {
      kind: r.raw.kind,
      normalizationKey: requireNonEmpty(r.str("normalization_key"), "normalization_key"),
      policy: requireNonEmpty(r.str("policy"), "policy")
    }
  }
  if (r.raw.kind === "provider_output") {
    return {
      kind: r.raw.kind,
      invocationId: requireNonEmpty(r.str("invocation_id"), "invocation_id"),
      partId: requireNonEmpty(r.str("part_id"), "part_id")
    }
  }
  if (r.raw.kind === "media_generation") {
    return {
      kind: r.raw.kind,
      operationId: requireNonEmpty(r.str("operation_id"), "operation_id")
    }
  }
  if (r.raw.kind === "image_description" || r.raw.kind === "image_question") {
    const fields = {
      descriptionKey: requireNonEmpty(r.str("description_key"), "description_key"),
      endpointDigest: requireNonEmpty(r.str("endpoint_digest"), "endpoint_digest"),
      promptVersion: requireNonEmpty(r.str("prompt_version"), "prompt_version")
    }
    return r.raw.kind === "image_question"
      ? {
          ...fields,
          kind: r.raw.kind,
          questionDigest: r.str("question_digest"),
          scopeKey: r.str("scope_key")
        }
      : { ...fields, kind: r.raw.kind }
  }
  if (r.raw.kind !== "tool_execution") {
    throw new Error("resource provenance cause kind is invalid")
  }
  return {
    kind: r.raw.kind,
    executionId: requireNonEmpty(r.str("execution_id"), "execution_id"),
    sessionId: requireNonEmpty(r.str("session_id"), "session_id"),
    turnId: requireNonEmpty(r.str("turn_id"), "turn_id"),
    sourceMessageId: requireNonEmpty(r.str("source_message_id"), "source_message_id"),
    toolCallId: requireNonEmpty(r.str("tool_call_id"), "tool_call_id")
  }
}

function resourceProvenanceDigest(request: {
  readonly resource: ResourceInputEvidence
  readonly cause: ResourceProvenanceCause
  readonly inputResources: readonly ResourceInputEvidence[]
}): string {
  return digestCanonicalJson({
    resource: resourceInputEvidenceJson(request.resource),
    cause: resourceProvenanceCauseJson(request.cause),
    inputResources: request.inputResources.map(resourceInputEvidenceJson)
  })
}

export function resourceInputEvidenceJson(
  evidence: ResourceInputEvidence
): Readonly<Record<string, JsonValue>> {
  return {
    resourceId: evidence.resourceId,
    sha256: evidence.sha256,
    sizeBytes: evidence.sizeBytes,
    kind: evidence.kind,
    ...(evidence.mediaType === undefined ? {} : { mediaType: evidence.mediaType })
  }
}

function resourceProvenanceCauseJson(
  cause: ResourceProvenanceCause
): Readonly<Record<string, JsonValue>> {
  if (cause.kind === "image_normalization") {
    return { kind: cause.kind, normalizationKey: cause.normalizationKey, policy: cause.policy }
  }
  if (cause.kind === "provider_output") {
    return { kind: cause.kind, invocationId: cause.invocationId, partId: cause.partId }
  }
  if (cause.kind === "image_description" || cause.kind === "image_question") {
    return {
      kind: cause.kind,
      descriptionKey: cause.descriptionKey,
      endpointDigest: cause.endpointDigest,
      promptVersion: cause.promptVersion,
      ...(cause.kind === "image_question"
        ? { questionDigest: cause.questionDigest, scopeKey: cause.scopeKey }
        : {})
    }
  }
  return cause.kind === "media_generation"
    ? { kind: cause.kind, operationId: cause.operationId }
    : {
        kind: cause.kind,
        executionId: cause.executionId,
        sessionId: cause.sessionId,
        turnId: cause.turnId,
        sourceMessageId: cause.sourceMessageId,
        toolCallId: cause.toolCallId
      }
}

function validateResourceInputEvidence(evidence: ResourceInputEvidence): void {
  requireNonEmpty(evidence.resourceId, "resourceId")
  if (!/^[0-9a-f]{64}$/.test(evidence.sha256)) {
    throw new Error("resource evidence sha256 must be lowercase SHA-256")
  }
  if (!Number.isSafeInteger(evidence.sizeBytes) || evidence.sizeBytes <= 0) {
    throw new Error("resource evidence sizeBytes must be a positive safe integer")
  }
  if (evidence.mediaType !== undefined) requireNonEmpty(evidence.mediaType, "mediaType")
}

function assertUniqueResourceEvidence(
  resources: readonly ResourceInputEvidence[],
  name: string
): void {
  const seen = new Set<string>()
  for (const resource of resources) {
    validateResourceInputEvidence(resource)
    if (seen.has(resource.resourceId)) throw new Error(`${name} contains a duplicate resource`)
    seen.add(resource.resourceId)
  }
}

function requireNonEmpty(value: string, name: string): string {
  if (value.length === 0) throw new Error(`${name} must not be empty`)
  return value
}

export function fromRpcResourceContentChunk(value: JsonValue): ResourceContentChunk {
  const r = rpcRecord(value, "resource content chunk")
  return {
    resourceId: r.str("resource_id"),
    sha256: r.str("sha256"),
    totalSizeBytes: r.num("total_size_bytes"),
    offset: r.num("offset"),
    content: Uint8Array.from(Buffer.from(r.str("content_base64"), "base64")),
    eof: r.bool("eof")
  }
}

export function fromRpcResourceTicket(value: JsonValue): ResourceTicket {
  const r = rpcRecord(value, "ticket", "resource ticket")
  return withOptionalFields(
    {
      id: r.str("id"),
      principalId: r.str("principal_id"),
      resourceId: r.str("resource_id"),
      capability: r.oneOf("capability", "ticket capability", TICKET_CAPABILITIES),
      expiresAt: r.num("expires_at")
    },
    { revokedAt: r.optNum("revoked_at") }
  )
}

export function toRpcCleanupExpiredResourceTicketsRequest(
  request: CleanupExpiredResourceTicketsRequest
): CleanupExpiredResourceTicketsWire {
  return { now_ms: request.nowMs ?? null, limit: request.limit ?? null }
}

export function fromRpcResourceTicketCleanupReceipt(
  value: JsonValue
): ResourceTicketCleanupReceipt {
  const r = rpcRecord(value, "resource cleanup", "resource ticket cleanup receipt")
  return {
    revokedCount: r.num("revoked_count"),
    revokedTicketIds: r.strs("revoked_ticket_ids"),
    nowMs: r.num("now_ms")
  }
}

export function fromRpcDoctorReport(value: JsonValue): DoctorReport {
  const r = rpcRecord(value, "doctor", "doctor report")
  return {
    storePath: r.str("store_path"),
    schemaVersion: r.num("schema_version"),
    checks: r.arr("checks", (check) => {
      const c = rpcRecord(check, "doctor.check", "doctor check")
      return {
        name: c.str("name"),
        state: c.oneOf("state", "doctor check state", DOCTOR_CHECK_STATES),
        message: c.str("message")
      }
    })
  }
}
