import type {
  ActivateContextEpochRequest,
  BeginContextEpochRequest,
  ContextEpochPruneReceipt,
  ContextEpochRecord,
  ContextSummaryGenerationState,
  ContextSummaryUsage,
  FinishContextEpochGenerationRequest,
  GetActiveContextEpochRequest,
  JsonValue,
  ListContextEpochsRequest,
  MarkContextEpochDispatchedRequest,
  MarkContextEpochOutputObservedRequest,
  PruneContextEpochsRequest
} from "@wanex/protocol"
import {
  expectNumber,
  isRecord,
  rpcRecord,
  toRpcJsonValue,
  toRpcJsonValueFromUnknown,
  withOptionalFields
} from "./codec-helpers.js"
import { expectContextEpochState } from "./codec-context-enums.js"
import { readModelEndpointExecutionBinding } from "./codec-model-evidence.js"
import type {
  ActivateContextEpochWire,
  BeginContextEpochWire,
  ContextEpochMutationIdentityWire,
  FinishContextEpochGenerationWire,
  GetActiveContextEpochWire,
  ListContextEpochsWire,
  MarkContextEpochOutputObservedWire,
  PruneContextEpochsWire
} from "./generated/storage-rpc.js"

const GENERATION_STATES = [
  "prepared",
  "dispatched",
  "output_observed",
  "succeeded",
  "failed_before_output",
  "rejected",
  "cancelled",
  "ambiguous"
] as const satisfies readonly ContextSummaryGenerationState[]

export function toRpcBeginContextEpochRequest(
  request: BeginContextEpochRequest
): BeginContextEpochWire {
  return {
    id: request.id,
    session_id: request.sessionId,
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    max_provider_attempts: request.maxProviderAttempts,
    previous_epoch_id: request.previousEpochId ?? null,
    previous_summary_digest: request.previousSummaryDigest ?? null,
    source_head_sequence: request.sourceHeadSequence,
    source_head_message_id: request.sourceHeadMessageId,
    cut_sequence: request.cutSequence,
    cut_message_id: request.cutMessageId,
    retained_from_sequence: request.retainedFromSequence,
    retained_from_message_id: request.retainedFromMessageId,
    source_digest: request.sourceDigest,
    policy: toRpcJsonValue(request.policy),
    policy_digest: request.policyDigest,
    model_endpoint: toRpcJsonValueFromUnknown(request.modelEndpoint),
    request_digest: request.requestDigest,
    token_estimate_before: request.tokenEstimateBefore
  }
}

export function toRpcMarkContextEpochDispatchedRequest(
  request: MarkContextEpochDispatchedRequest
): ContextEpochMutationIdentityWire {
  return mutationIdentity(request)
}

export function toRpcMarkContextEpochOutputObservedRequest(
  request: MarkContextEpochOutputObservedRequest
): MarkContextEpochOutputObservedWire {
  return { ...mutationIdentity(request), generation_attempt: request.generationAttempt }
}

export function toRpcFinishContextEpochGenerationRequest(
  request: FinishContextEpochGenerationRequest
): FinishContextEpochGenerationWire {
  return {
    ...mutationIdentity(request),
    generation_attempt: request.generationAttempt,
    outcome: request.outcome,
    retryable:
      request.outcome === "failed_before_output" || request.outcome === "rejected"
        ? request.retryable
        : null,
    summary: request.summary ?? null,
    summary_digest: request.summaryDigest ?? null,
    usage: toRpcJsonValueFromUnknown(request.usage ?? null),
    error: toRpcJsonValue(request.error ?? null),
    token_estimate_after: request.tokenEstimateAfter ?? null,
    token_savings: request.tokenSavings ?? null
  }
}

export function toRpcActivateContextEpochRequest(
  request: ActivateContextEpochRequest
): ActivateContextEpochWire {
  return {
    ...mutationIdentity(request),
    expected_previous_epoch_id: request.expectedPreviousEpochId ?? null
  }
}

export function toRpcPruneContextEpochsRequest(
  request: PruneContextEpochsRequest
): PruneContextEpochsWire {
  return {
    session_id: request.sessionId,
    keep_last_superseded: request.keepLastSuperseded ?? null,
    older_than_updated_at: request.olderThanUpdatedAt ?? null,
    dry_run: request.dryRun ?? null
  }
}

export function toRpcListContextEpochsRequest(
  request: ListContextEpochsRequest
): ListContextEpochsWire {
  return { session_id: request.sessionId, state: request.state ?? null }
}

export function toRpcGetActiveContextEpochRequest(
  request: GetActiveContextEpochRequest
): GetActiveContextEpochWire {
  return { session_id: request.sessionId }
}

export function fromRpcContextEpochRecord(value: JsonValue): ContextEpochRecord {
  const r = rpcRecord(value, "context_epoch", "context epoch")
  return withOptionalFields(
    {
      id: r.str("id"),
      sessionId: r.str("session_id"),
      jobId: r.str("job_id"),
      state: expectContextEpochState(r.raw.state),
      generationState: r.oneOf(
        "generation_state",
        "context summary generation state",
        GENERATION_STATES
      ),
      generationAttempt: r.num("generation_attempt"),
      maxProviderAttempts: r.num("max_provider_attempts"),
      sourceHeadSequence: r.num("source_head_sequence"),
      sourceHeadMessageId: r.str("source_head_message_id"),
      cutSequence: r.num("cut_sequence"),
      cutMessageId: r.str("cut_message_id"),
      retainedFromSequence: r.num("retained_from_sequence"),
      retainedFromMessageId: r.str("retained_from_message_id"),
      sourceDigest: r.str("source_digest"),
      policy: r.raw.policy ?? null,
      policyDigest: r.str("policy_digest"),
      modelEndpoint: readModelEndpointExecutionBinding(
        r.raw.model_endpoint,
        "context_epoch.model_endpoint"
      ),
      requestDigest: r.str("request_digest"),
      tokenEstimateBefore: r.num("token_estimate_before"),
      tokenEstimateAfter: r.num("token_estimate_after"),
      tokenSavings: r.num("token_savings"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      previousEpochId: r.optStr("previous_epoch_id"),
      previousSummaryDigest: r.optStr("previous_summary_digest"),
      summary: r.optStr("summary"),
      summaryDigest: r.optStr("summary_digest"),
      usage: contextSummaryUsage(r.raw.usage),
      error: r.optJson("error"),
      activatedAt: r.optNum("activated_at"),
      finishedAt: r.optNum("finished_at")
    }
  )
}

export function fromRpcContextEpochPruneReceipt(value: JsonValue): ContextEpochPruneReceipt {
  const r = rpcRecord(value, "context_epoch_prune", "context epoch prune receipt")
  return {
    sessionId: r.str("session_id"),
    scannedCount: r.num("scanned_count"),
    deletedEpochIds: r.strs("deleted_epoch_ids"),
    dryRun: r.bool("dry_run")
  }
}

function mutationIdentity(request: {
  readonly epochId: string
  readonly jobId: string
  readonly workerId: string
  readonly leaseToken: string
}): ContextEpochMutationIdentityWire {
  return {
    epoch_id: request.epochId,
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken
  }
}

function contextSummaryUsage(value: JsonValue | undefined): ContextSummaryUsage | undefined {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value)) throw new Error("context_epoch.usage must be an object")
  const usage: Record<string, unknown> = {}
  for (const key of [
    "inputTokens",
    "outputTokens",
    "reasoningTokens",
    "cacheReadTokens",
    "cacheWriteTokens"
  ] as const) {
    if (value[key] === undefined) continue
    const parsed = expectNumber(value[key], `context_epoch.usage.${key}`)
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new Error(`context_epoch.usage.${key} must be a non-negative integer`)
    }
    usage[key] = parsed
  }
  if (value.metadata !== undefined) {
    if (!isRecord(value.metadata)) throw new Error("context_epoch.usage.metadata must be an object")
    usage.metadata = value.metadata
  }
  return usage as ContextSummaryUsage
}
