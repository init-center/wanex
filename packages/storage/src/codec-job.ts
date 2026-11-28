import type {
  CancelJobRequest,
  ClaimJobRequest,
  CompleteJobRequest,
  EnqueueJobRequest,
  FailJobRequest,
  GetJobRequest,
  HeartbeatJobRequest,
  JsonValue,
  ListJobsRequest,
  SchedulerJobRecord
} from "@wanex/protocol"

import {
  expectRetryPolicy,
  expectSchedulerJobKind,
  expectSchedulerJobState,
  rpcRecord,
  toRpcJsonValue,
  withOptionalFields
} from "./codec-helpers.js"
import type {
  CancelJobWire,
  ClaimJobWire,
  CompleteJobWire,
  EnqueueJobWire,
  FailJobWire,
  GetJobWire,
  HeartbeatJobWire,
  ListJobsWire
} from "./generated/storage-rpc.js"

export function toRpcEnqueueJobRequest(request: EnqueueJobRequest): EnqueueJobWire {
  return {
    id: request.id ?? null,
    kind: request.kind,
    queue: request.queue ?? null,
    principal_id: request.principalId,
    payload: toRpcJsonValue(request.payload),
    scheduled_at: request.scheduledAt ?? null,
    not_before: request.notBefore ?? null,
    priority: request.priority ?? null,
    concurrency_key: request.concurrencyKey ?? null,
    max_attempts: request.maxAttempts ?? null,
    retry_policy:
      request.retryPolicy === undefined
        ? null
        : {
            strategy: request.retryPolicy.strategy,
            initial_delay_ms: request.retryPolicy.initialDelayMs ?? null,
            max_delay_ms: request.retryPolicy.maxDelayMs ?? null
          },
    idempotency_key: request.idempotencyKey ?? null,
    budget_grant_id: request.budgetGrantId ?? null
  }
}

export function toRpcClaimJobRequest(request: ClaimJobRequest): ClaimJobWire {
  return {
    worker_id: request.workerId,
    lease_ms: request.leaseMs,
    kinds: request.kinds === undefined ? null : [...request.kinds],
    queues: request.queues === undefined ? null : [...request.queues]
  }
}

export function toRpcHeartbeatJobRequest(request: HeartbeatJobRequest): HeartbeatJobWire {
  return {
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    lease_ms: request.leaseMs
  }
}

export function toRpcCompleteJobRequest(request: CompleteJobRequest): CompleteJobWire {
  return {
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    result: toRpcJsonValue(request.result ?? null)
  }
}

export function toRpcFailJobRequest(request: FailJobRequest): FailJobWire {
  return {
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    error: toRpcJsonValue(request.error)
  }
}

export function toRpcCancelJobRequest(request: CancelJobRequest): CancelJobWire {
  return { job_id: request.jobId, reason: request.reason }
}

export function toRpcGetJobRequest(request: GetJobRequest): GetJobWire {
  return { job_id: request.jobId }
}

export function toRpcListJobsRequest(request: ListJobsRequest): ListJobsWire {
  return {
    state: request.state ?? null,
    kind: request.kind ?? null,
    limit: request.limit ?? null
  }
}

export function fromRpcSchedulerJobRecord(value: JsonValue): SchedulerJobRecord {
  const r = rpcRecord(value, "job", "scheduler job")
  return withOptionalFields(
    {
      id: r.str("id"),
      kind: expectSchedulerJobKind(r.raw.kind),
      queue: r.str("queue"),
      state: expectSchedulerJobState(r.raw.state),
      principalId: r.str("principal_id"),
      payload: r.raw.payload ?? null,
      scheduledAt: r.num("scheduled_at"),
      priority: r.num("priority"),
      attempt: r.num("attempt"),
      maxAttempts: r.num("max_attempts"),
      retryPolicy: expectRetryPolicy(r.raw.retry_policy, "job.retry_policy"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      notBefore: r.optNum("not_before"),
      concurrencyKey: r.optStr("concurrency_key"),
      idempotencyKey: r.optStr("idempotency_key"),
      budgetGrantId: r.optStr("budget_grant_id"),
      leaseOwner: r.optStr("lease_owner"),
      leaseToken: r.optStr("lease_token"),
      leaseExpiresAt: r.optNum("lease_expires_at"),
      result: r.optJson("result"),
      lastError: r.optJson("last_error"),
      finishedAt: r.optNum("finished_at")
    }
  )
}
