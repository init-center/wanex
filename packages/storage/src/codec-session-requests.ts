import type {
  ApplySessionTurnControlRequest,
  ArchiveSessionRequest,
  ForkSessionRequest,
  InterruptSessionTurnRequest,
  ListSessionTurnControlsRequest,
  ListSessionsRequest,
  ReadUsageSummaryRequest,
  RequestSessionTurnCancelRequest,
  RenameSessionRequest,
  RestoreSessionRequest,
  SearchSessionsRequest,
  SettleSessionTurnRequest,
  StartSessionTurnAttemptRequest,
  SteerSessionTurnRequest,
  SubmitSessionTurnRequest
} from "@wanex/protocol"

import { toRpcJsonValue, toRpcJsonValueFromUnknown } from "./codec-common.js"
import { messagePartsToJson } from "./codec-helpers.js"
import {
  metadataToJson,
  sessionInputOriginToJson
} from "./codec-session-values.js"
import type {
  ApplySessionTurnControlWire,
  ForkSessionWire,
  InterruptSessionTurnWire,
  ListSessionTurnControlsWire,
  ListSessionsWire,
  ReadUsageSummaryWire,
  RenameSessionWire,
  RequestSessionTurnCancelWire,
  SearchSessionsWire,
  SettleSessionTurnWire,
  SessionStateTransitionWire,
  StartSessionTurnAttemptWire,
  SteerSessionTurnWire,
  SubmitSessionTurnWire
} from "./generated/storage-rpc.js"

export function toRpcListSessionsRequest(
  request: ListSessionsRequest
): ListSessionsWire {
  return {
    unscoped_only: request.unscopedOnly ?? false,
    kind: request.kind ?? null,
    status: request.status ?? null,
    updated_before: request.updatedBefore ?? null,
    updated_after: request.updatedAfter ?? null,
    scope: request.scope === undefined
      ? null
      : { kind: request.scope.kind, id: request.scope.id },
    before: request.before === undefined
      ? null
      : {
          updated_at: request.before.updatedAt,
          session_id: request.before.sessionId
        },
    limit: request.limit ?? null
  }
}

export function toRpcSearchSessionsRequest(
  request: SearchSessionsRequest
): SearchSessionsWire {
  return {
    query: request.query,
    include_archived: request.includeArchived ?? false,
    limit: request.limit ?? null,
    ...(request.archivedOnly === undefined ? {} : { archived_only: request.archivedOnly }),
    ...(request.role === undefined ? {} : { role: request.role }),
    ...(request.sinceMs === undefined ? {} : { since_ms: request.sinceMs }),
    ...(request.untilMs === undefined ? {} : { until_ms: request.untilMs }),
    ...(request.assistantId === undefined ? {} : { assistant_id: request.assistantId }),
    ...(request.sourceKind === undefined ? {} : { source_kind: request.sourceKind }),
    ...(request.channelId === undefined ? {} : { channel_id: request.channelId })
  }
}

export function toRpcReadUsageSummaryRequest(
  request: ReadUsageSummaryRequest = {}
): ReadUsageSummaryWire {
  return {
    since_ms: request.sinceMs ?? null,
    until_ms: request.untilMs ?? null
  }
}

export function toRpcRenameSessionRequest(
  request: RenameSessionRequest
): RenameSessionWire {
  return {
    session_id: request.sessionId,
    title: request.title,
    expected_revision: request.expectedRevision
  }
}

export function toRpcArchiveSessionRequest(
  request: ArchiveSessionRequest
): SessionStateTransitionWire {
  return toRpcSessionStateTransitionRequest(request)
}

export function toRpcRestoreSessionRequest(
  request: RestoreSessionRequest
): SessionStateTransitionWire {
  return toRpcSessionStateTransitionRequest(request)
}

export function toRpcForkSessionRequest(
  request: ForkSessionRequest
): ForkSessionWire {
  return {
    source_session_id: request.sourceSessionId,
    through_message_id: request.throughMessageId ?? null,
    idempotency_key: request.idempotencyKey,
    title: request.title ?? null
  }
}

export function toRpcSessionStateTransitionRequest(request: {
  readonly sessionId: string
  readonly expectedRevision: number
}): SessionStateTransitionWire {
  return {
    session_id: request.sessionId,
    expected_revision: request.expectedRevision
  }
}

export function toRpcSubmitSessionTurnRequest(
  request: SubmitSessionTurnRequest
): SubmitSessionTurnWire {
  return {
    id: request.id ?? null,
    turn_id: request.turnId ?? null,
    session_id: request.sessionId,
    principal_id: request.principalId,
    queue: request.queue ?? null,
    idempotency_key: request.idempotencyKey,
    input_type: request.inputType ?? null,
    content: messagePartsToJson(request.content),
    origin: sessionInputOriginToJson(request.origin),
    intent: request.intent ?? null,
    run_control_policy: request.runControlPolicy ?? null,
    expected_turn_id: request.expectedTurnId ?? null,
    job_id: request.jobId ?? null,
    job_idempotency_key: request.jobIdempotencyKey ?? null,
    execution_binding: toRpcJsonValueFromUnknown(request.executionBinding),
    max_steps: request.maxSteps ?? null,
    regenerates_turn_id: request.regeneratesTurnId ?? null,
    history_revision: request.historyRevision === undefined ? null : {
      source_message_id: request.historyRevision.sourceMessageId,
      expected_latest_turn_id: request.historyRevision.expectedLatestTurnId
    },
    scheduled_at: request.scheduledAt ?? null,
    not_before: request.notBefore ?? null,
    priority: request.priority ?? null,
    budget_grant_id: request.budgetGrantId ?? null
  }
}

export function toRpcStartSessionTurnAttemptRequest(
  request: StartSessionTurnAttemptRequest
): StartSessionTurnAttemptWire {
  return {
    session_id: request.sessionId,
    turn_id: request.turnId,
    input_id: request.inputId,
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken
  }
}

export function toRpcSettleSessionTurnRequest(
  request: SettleSessionTurnRequest
): SettleSessionTurnWire {
  return {
    session_id: request.sessionId,
    turn_id: request.turnId,
    attempt_id: request.attemptId,
    input_id: request.inputId,
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    outcome: request.outcome,
    provider_invocation_id: request.providerInvocationId ?? null,
    assistant_message:
      request.assistantMessage === undefined
        ? null
        : messagePartsToJson(request.assistantMessage),
    provider_state:
      request.providerState === undefined
        ? null
        : toRpcJsonValueFromUnknown([...request.providerState]),
    result: request.result === undefined ? null : toRpcJsonValue(request.result),
    error: request.error === undefined ? null : toRpcJsonValue(request.error),
    reason: request.reason ?? null
  }
}

export function toRpcRequestSessionTurnCancelRequest(
  request: RequestSessionTurnCancelRequest
): RequestSessionTurnCancelWire {
  return {
    session_id: request.sessionId,
    turn_id: request.turnId,
    input_id: request.inputId,
    job_id: request.jobId,
    reason: request.reason
  }
}

export function toRpcInterruptSessionTurnRequest(
  request: InterruptSessionTurnRequest
): InterruptSessionTurnWire {
  return {
    session_id: request.sessionId,
    turn_id: request.turnId,
    attempt_id: request.attemptId,
    reason: request.reason,
    principal_id: request.principalId ?? null,
    idempotency_key: request.idempotencyKey ?? null,
    origin: sessionInputOriginToJson(request.origin),
    metadata: metadataToJson(request.metadata)
  }
}

export function toRpcSteerSessionTurnRequest(
  request: SteerSessionTurnRequest
): SteerSessionTurnWire {
  return {
    session_id: request.sessionId,
    principal_id: request.principalId,
    expected_turn_id: request.expectedTurnId,
    expected_attempt_id: request.expectedAttemptId,
    idempotency_key: request.idempotencyKey,
    content: messagePartsToJson(request.content),
    origin: sessionInputOriginToJson(request.origin),
    metadata: metadataToJson(request.metadata)
  }
}

export function toRpcListSessionTurnControlsRequest(
  request: ListSessionTurnControlsRequest
): ListSessionTurnControlsWire {
  return {
    session_id: request.sessionId,
    turn_id: request.turnId ?? null,
    attempt_id: request.attemptId ?? null,
    kind: request.kind ?? null,
    status: request.status ?? null,
    limit: request.limit ?? null
  }
}

export function toRpcApplySessionTurnControlRequest(
  request: ApplySessionTurnControlRequest
): ApplySessionTurnControlWire {
  return {
    session_id: request.sessionId,
    turn_id: request.turnId,
    attempt_id: request.attemptId,
    control_id: request.controlId,
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken
  }
}
