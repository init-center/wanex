import { validateModelOptionValues } from "@wanex/protocol"
import type {
  AcceptMediaGenerationOperationRequest,
  BeginMediaGenerationOperationRequest,
  CompleteMediaGenerationOperationRequest,
  GetMediaGenerationOperationRequest,
  JsonValue,
  ListMediaGenerationOperationsRequest,
  MediaGenerationOperation,
  MediaGenerationBeginReceipt,
  MediaGenerationOperationBinding,
  MediaGenerationOperationRecord,
  MediaGenerationOperationSubmission,
  MediaGenerationSuspendReceipt,
  MediaGenerationOperationState,
  MediaGenerationOutputReferenceRecord,
  MediaGenerationOutputModality,
  ModelInputModality,
  RecordMediaGenerationOutputsRequest,
  RequestMediaGenerationCancelRequest,
  SettleMediaGenerationOperationRequest,
  SuspendMediaGenerationOperationRequest,
  SubmitMediaGenerationOperationRequest
} from "@wanex/protocol"
import type {
  MediaGenerationAcceptWire,
  MediaGenerationCompleteWire,
  MediaGenerationLeaseWire,
  MediaGenerationListWire,
  MediaGenerationOutputsWire,
  MediaGenerationSettleWire,
  MediaGenerationSubmitWire,
  MediaGenerationSuspendWire
} from "./generated/storage-rpc.js"
import { expectRecord, rpcRecord, toRpcJsonValue, withOptionalFields } from "./codec-helpers.js"
import { fromRpcSchedulerJobRecord } from "./codec-scheduler.js"
import {
  assertModelSupportsRequirement,
  digestJson,
  expectSha256,
  readModelEndpointExecutionBinding,
  readResourceInputEvidenceList,
  requireExactKeys
} from "./codec-model-evidence.js"

const MEDIA_SUSPEND_ACTIONS = ["suspended", "cancel"] as const
const MEDIA_STATES = [
  "queued",
  "submitting",
  "polling",
  "materializing",
  "cancel_requested",
  "succeeded",
  "failed",
  "cancelled",
  "recovery_required"
] as const satisfies readonly MediaGenerationOperationState[]
const MEDIA_OPERATIONS = [
  "image.generate",
  "video.generate",
  "audio.synthesize"
] as const satisfies readonly MediaGenerationOperation[]
const MEDIA_OUTPUT_MODALITIES = [
  "image",
  "audio",
  "video"
] as const satisfies readonly MediaGenerationOutputModality[]

export function toRpcSubmitMediaGenerationOperationRequest(
  request: SubmitMediaGenerationOperationRequest
): MediaGenerationSubmitWire {
  return {
    id: request.id ?? null,
    job_id: request.jobId ?? null,
    principal_id: request.principalId,
    idempotency_key: request.idempotencyKey,
    binding: toRpcJsonValue(request.binding as unknown as JsonValue),
    priority: request.priority ?? null
  }
}

export function toRpcBeginMediaGenerationOperationRequest(
  request: BeginMediaGenerationOperationRequest
): MediaGenerationLeaseWire {
  return {
    operation_id: request.operationId,
    worker_id: request.workerId,
    lease_token: request.leaseToken
  }
}

export function toRpcAcceptMediaGenerationOperationRequest(
  request: AcceptMediaGenerationOperationRequest
): MediaGenerationAcceptWire {
  return {
    operation_id: request.operationId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    external_operation_id: request.externalOperationId,
    provider_checkpoint: toRpcJsonValue(request.providerCheckpoint ?? null)
  }
}

export function toRpcSuspendMediaGenerationOperationRequest(
  request: SuspendMediaGenerationOperationRequest
): MediaGenerationSuspendWire {
  return {
    operation_id: request.operationId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    delay_ms: request.delayMs,
    outcome: request.outcome,
    provider_checkpoint: toRpcJsonValue(request.providerCheckpoint ?? null),
    progress: toRpcJsonValue(request.progress ?? null),
    error: toRpcJsonValue(request.error ?? null)
  }
}

export function toRpcRecordMediaGenerationOutputsRequest(
  request: RecordMediaGenerationOutputsRequest
): MediaGenerationOutputsWire {
  return {
    operation_id: request.operationId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    poll_outcome: request.pollOutcome,
    output_references: request.outputReferences.map((value) =>
      toRpcJsonValue(value as unknown as JsonValue)
    ),
    progress: toRpcJsonValue(request.progress ?? null)
  }
}

export function toRpcCompleteMediaGenerationOperationRequest(
  request: CompleteMediaGenerationOperationRequest
): MediaGenerationCompleteWire {
  return {
    operation_id: request.operationId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    poll_outcome: request.pollOutcome,
    output_resource_ids: [...request.outputResourceIds],
    result: toRpcJsonValue(request.result ?? null)
  }
}

export function toRpcSettleMediaGenerationOperationRequest(
  request: SettleMediaGenerationOperationRequest
): MediaGenerationSettleWire {
  return {
    operation_id: request.operationId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    poll_outcome: request.pollOutcome,
    outcome: request.outcome,
    error: toRpcJsonValue(request.error ?? null),
    reason: request.reason ?? null
  }
}

export function toRpcRequestMediaGenerationCancelRequest(
  request: RequestMediaGenerationCancelRequest
): { operation_id: string; reason: string } {
  return { operation_id: request.operationId, reason: request.reason }
}

export function toRpcGetMediaGenerationOperationRequest(
  request: GetMediaGenerationOperationRequest
): { operation_id: string } {
  return { operation_id: request.operationId }
}

export function toRpcListMediaGenerationOperationsRequest(
  request: ListMediaGenerationOperationsRequest
): MediaGenerationListWire {
  return {
    principal_id: request.principalId ?? null,
    state: request.state ?? null,
    limit: request.limit ?? null
  }
}

export function fromRpcMediaGenerationOperationSubmission(
  value: JsonValue
): MediaGenerationOperationSubmission {
  const r = rpcRecord(value, "media generation submission")
  return {
    operation: fromRpcMediaGenerationOperation(r.raw.operation ?? null),
    job: fromRpcSchedulerJobRecord(r.raw.job ?? null)
  }
}

export function fromRpcMediaGenerationBeginReceipt(value: JsonValue): MediaGenerationBeginReceipt {
  const r = rpcRecord(value, "media generation begin receipt")
  return {
    operation: fromRpcMediaGenerationOperation(r.raw.operation ?? null),
    job: fromRpcSchedulerJobRecord(r.raw.job ?? null),
    action: r.str("action") as MediaGenerationBeginReceipt["action"]
  }
}

export function fromRpcMediaGenerationSuspendReceipt(
  value: JsonValue
): MediaGenerationSuspendReceipt {
  const r = rpcRecord(value, "media generation suspend receipt")
  return {
    operation: fromRpcMediaGenerationOperation(r.raw.operation ?? null),
    job: fromRpcSchedulerJobRecord(r.raw.job ?? null),
    action: r.oneOf("action", "media generation suspend action", MEDIA_SUSPEND_ACTIONS)
  }
}

export function fromRpcMediaGenerationOperation(value: JsonValue): MediaGenerationOperationRecord {
  const r = rpcRecord(value, "media generation", "media generation operation")
  return withOptionalFields(
    {
      id: r.str("id"),
      jobId: r.str("job_id"),
      principalId: r.str("principal_id"),
      idempotencyKey: r.str("idempotency_key"),
      state: r.oneOf("state", "media generation state", MEDIA_STATES),
      binding: expectBinding(r.raw.binding ?? null),
      dispatchAttempt: r.num("dispatch_attempt"),
      pollCount: r.num("poll_count"),
      consecutivePollFailures: r.num("consecutive_poll_failures"),
      outputReferences: r.arr("output_references", expectOutputReference),
      outputResourceIds: r.strs("output_resource_ids"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      conversation: r.optField("conversation", expectConversationRelation),
      externalOperationId: r.optStr("external_operation_id"),
      providerCheckpoint: r.optJson("provider_checkpoint"),
      nextPollAt: r.optNum("next_poll_at"),
      lastPollError: r.optJson("last_poll_error"),
      progress: r.optJson("progress"),
      error: r.optJson("error"),
      cancelRequestedAt: r.optNum("cancel_requested_at"),
      cancelReason: r.optStr("cancel_reason"),
      finishedAt: r.optNum("finished_at")
    }
  )
}

function expectConversationRelation(value: JsonValue) {
  const r = rpcRecord(value, "media generation.conversation")
  requireExactKeys(
    r.raw,
    ["session_id", "turn_id", "source_message_id", "tool_execution_id", "tool_call_id"],
    "media generation.conversation"
  )
  return {
    sessionId: r.str("session_id"),
    turnId: r.str("turn_id"),
    sourceMessageId: r.str("source_message_id"),
    toolExecutionId: r.str("tool_execution_id"),
    toolCallId: r.str("tool_call_id")
  }
}

function expectBinding(value: JsonValue): MediaGenerationOperationBinding {
  const r = rpcRecord(value, "media generation.binding")
  requireExactKeys(
    r.raw,
    ["endpointId", "endpointDigest", "connection", "protocol", "model", "request", "requestDigest"],
    "media generation.binding"
  )
  const modelEndpoint = readModelEndpointExecutionBinding(
    {
      endpointId: r.raw.endpointId!,
      endpointDigest: r.raw.endpointDigest!,
      connection: r.raw.connection!,
      protocol: r.raw.protocol!,
      model: r.raw.model!
    },
    "media generation.binding.modelEndpoint"
  )
  const req = rpcRecord(r.raw.request ?? null, "media generation.binding.request")
  requireExactKeys(
    req.raw,
    ["operation", "prompt", "outputModality", "inputResources", "options"],
    "media generation.binding.request"
  )
  const operation = req.oneOf("operation", "media generation operation", MEDIA_OPERATIONS)
  if (operation === "image.generate") {
    validateModelOptionValues(modelEndpoint.model.generationOptions, req.raw.options!)
  }
  const outputModality = req.oneOf(
    "outputModality",
    "media generation output modality",
    MEDIA_OUTPUT_MODALITIES
  )
  const prompt = req.str("prompt")
  if (prompt.trim().length === 0) {
    throw new Error("media generation.binding.request.prompt must not be empty")
  }
  assertOperationOutput(operation, outputModality)
  const inputResources = readResourceInputEvidenceList(
    req.raw.inputResources,
    "media generation.binding.request.inputResources"
  )
  const inputModalities = ["text" as const, ...new Set(inputResources.map(resourceInputModality))]
  assertModelSupportsRequirement(
    modelEndpoint.model,
    { operation, inputModalities, outputModalities: [outputModality], features: [] },
    "media generation.binding.modelEndpoint"
  )
  const maxInputResources = modelEndpoint.model.limits?.maxInputResources
  if (maxInputResources !== undefined && inputResources.length > maxInputResources) {
    throw new Error("media generation input resources exceed model limit")
  }
  const request = {
    operation,
    prompt,
    outputModality,
    inputResources,
    options: req.raw.options!
  }
  const requestDigest = expectSha256(r.raw.requestDigest, "media generation.binding.requestDigest")
  if (digestJson(request) !== requestDigest) {
    throw new Error("media generation.binding.requestDigest does not match its content")
  }
  return { ...modelEndpoint, request, requestDigest }
}

function expectOutputReference(value: JsonValue): MediaGenerationOutputReferenceRecord {
  return expectRecord(
    value,
    "media generation.output_reference"
  ) as unknown as MediaGenerationOutputReferenceRecord
}

function assertOperationOutput(
  operation: MediaGenerationOperation,
  outputModality: MediaGenerationOutputModality
): void {
  const expected =
    operation === "video.generate"
      ? "video"
      : operation === "audio.synthesize"
        ? "audio"
        : "image"
  if (outputModality !== expected) {
    throw new Error(`${operation} requires ${expected} output`)
  }
}

function resourceInputModality(resource: {
  readonly kind: string
  readonly mediaType?: string
}): ModelInputModality {
  if (resource.kind === "image") return "image"
  if (resource.kind === "audio") return "audio"
  if (resource.kind === "video") return "video"
  if (resource.kind === "document") return "document"
  if (resource.mediaType?.startsWith("image/")) return "image"
  if (resource.mediaType?.startsWith("audio/")) return "audio"
  if (resource.mediaType?.startsWith("video/")) return "video"
  if (resource.mediaType === "application/pdf" || resource.mediaType?.startsWith("text/")) {
    return "document"
  }
  throw new Error("media generation input resource has no supported modality")
}
