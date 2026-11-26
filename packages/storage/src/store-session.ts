import type {
  AdmissionReceipt,
  AdmitSessionInputRequest,
  ArchiveSessionRequest,
  DeleteArchivedSessionRequest,
  AppendSessionMessageRequest,
  ApplySessionTurnControlReceipt,
  ApplySessionTurnControlRequest,
  BeginProviderInvocationRequest,
  CheckpointProviderInvocationRequest,
  CreateSessionRequest,
  InterruptSessionTurnReceipt,
  InterruptSessionTurnRequest,
  FinishProviderInvocationReceipt,
  FinishProviderInvocationRequest,
  ForkSessionReceipt,
  ForkSessionRequest,
  ListSessionAttemptsRequest,
  ListProviderInvocationsRequest,
  ListSessionInputsRequest,
  ListSessionMessagesRequest,
  ListSessionTurnControlsRequest,
  ListSessionTurnsRequest,
  ListSessionsRequest,
  MarkProviderInvocationOutputRequest,
  ProviderInvocationRecord,
  ReadUsageSummaryRequest,
  RequestSessionTurnCancelReceipt,
  RequestSessionTurnCancelRequest,
  RenameSessionRequest,
  RestoreSessionRequest,
  SearchSessionsRequest,
  SessionAttemptRecord,
  SessionInputRecord,
  SessionMessageRecord,
  SessionRecord,
  SessionSearchHit,
  SessionTurnControlRecord,
  SessionTurnRecord,
  SettleSessionTurnReceipt,
  SettleSessionTurnRequest,
  StartSessionTurnAttemptReceipt,
  StartSessionTurnAttemptRequest,
  SteerSessionTurnReceipt,
  SteerSessionTurnRequest,
  SubmitSessionTurnReceipt,
  SubmitSessionTurnRequest,
  UsageSummaryReadModel
} from "@wanex/protocol"

import {
  assertArray,
  fromRpcAdmissionReceipt,
  fromRpcApplySessionTurnControlReceipt,
  fromRpcFinishProviderInvocationReceipt,
  fromRpcForkSessionReceipt,
  fromRpcInterruptSessionTurnReceipt,
  fromRpcProviderInvocationRecord,
  fromRpcRequestSessionTurnCancelReceipt,
  fromRpcSessionAttemptRecord,
  fromRpcSessionInputRecord,
  fromRpcSessionMessageRecord,
  fromRpcSessionRecord,
  fromRpcSessionSearchHit,
  fromRpcUsageSummary,
  fromRpcSessionTurnControlRecord,
  fromRpcSessionTurnRecord,
  fromRpcSettleSessionTurnReceipt,
  fromRpcStartSessionTurnAttemptReceipt,
  fromRpcSteerSessionTurnReceipt,
  fromRpcSubmitSessionTurnReceipt,
  messagePartsToJson,
  sessionInputOriginToJson,
  toRpcApplySessionTurnControlRequest,
  toRpcArchiveSessionRequest,
  toRpcBeginProviderInvocationRequest,
  toRpcCheckpointProviderInvocationRequest,
  toRpcFinishProviderInvocationRequest,
  toRpcForkSessionRequest,
  toRpcInterruptSessionTurnRequest,
  toRpcListProviderInvocationsRequest,
  toRpcListSessionsRequest,
  toRpcSearchSessionsRequest,
  toRpcReadUsageSummaryRequest,
  toRpcListSessionTurnControlsRequest,
  toRpcRequestSessionTurnCancelRequest,
  toRpcRenameSessionRequest,
  toRpcRestoreSessionRequest,
  toRpcSessionStateTransitionRequest,
  toRpcMarkProviderInvocationOutputRequest,
  toRpcSettleSessionTurnRequest,
  toRpcStartSessionTurnAttemptRequest,
  toRpcSteerSessionTurnRequest,
  toRpcSubmitSessionTurnRequest
} from "./codec.js"
import { toRpcJsonValueFromUnknown } from "./codec-common.js"
import { fromRpcSessionHistory } from "./codec-session-history.js"
import { RpcStoreFacetBase } from "./rpc-store-base.js"
import type { SessionsStorageRpcCommand } from "./generated/storage-rpc.js"
import { fromRpcSessionTurnQueueSnapshot, fromRpcMutateSessionTurnQueueReceipt } from "./codec-turn-queue.js"
import { fromRpcSessionAccounting } from "./codec-session-accounting.js"

export class SessionStoreMethods extends RpcStoreFacetBase {
  async readSessionAccounting(request: import("@wanex/protocol").ReadSessionAccountingRequest): Promise<import("@wanex/protocol").SessionAccountingSnapshot> {
    return fromRpcSessionAccounting(await this.callSession({ command: "read-session-accounting", request: {
      session_id: request.sessionId, version: request.version, changes: request.changes ?? false,
      after_revision: request.afterRevision ?? null, expected_revision: request.expectedRevision ?? null,
    } }), request.sessionId)
  }
  async checkpointSessionAccounting(request: import("@wanex/protocol").CheckpointSessionAccountingRequest): Promise<boolean> {
    const value = await this.callSession({ command: "checkpoint-session-accounting", request: {
      session_id: request.sessionId, version: request.version, expected_revision: request.expectedRevision,
      context_revision: request.contextRevision, summary: toRpcJsonValueFromUnknown(request.summary), state: toRpcJsonValueFromUnknown(request.state),
    } })
    if (typeof value !== "boolean") throw new Error("invalid accounting checkpoint receipt")
    return value
  }
  async readSessionHistory(sessionId: string): Promise<import("@wanex/protocol").SessionHistorySnapshot> {
    const value = await this.callSession({ command: "read-session-history", session_id: sessionId })
    return fromRpcSessionHistory(value, sessionId)
  }
  async readSessionTurnQueue(request: import("@wanex/protocol").ReadSessionTurnQueueRequest): Promise<import("@wanex/protocol").SessionTurnQueueSnapshot> {
    const value = await this.callSession({ command: "read-session-turn-queue", request: { session_id: request.sessionId,lookup_turn_id:request.lookupTurnId ?? null,request_id:request.requestId ?? null } })
    return fromRpcSessionTurnQueueSnapshot(value)
  }
  async mutateSessionTurnQueue(request: import("@wanex/protocol").MutateSessionTurnQueueRequest): Promise<import("@wanex/protocol").MutateSessionTurnQueueReceipt> {
    return fromRpcMutateSessionTurnQueueReceipt(await this.callSession({ command: "mutate-session-turn-queue", request: {
      session_id: request.sessionId, turn_id: request.turnId, input_id: request.inputId, job_id: request.jobId,
      expected_revision: request.expectedRevision, request_id: request.requestId, action: request.action,
      request_fingerprint: request.requestFingerprint,
      text: request.text ?? null, expected_turn_id: request.expectedTurnId ?? null, expected_attempt_id: request.expectedAttemptId ?? null,
    } }))
  }
  async checkpointProviderInvocation(request: CheckpointProviderInvocationRequest): Promise<ProviderInvocationRecord | null> {
    const value = await this.callSession({ command: "checkpoint-provider-invocation", request: toRpcCheckpointProviderInvocationRequest(request) })
    return value === null ? null : fromRpcProviderInvocationRecord(value)
  }
  async claimSessionTitle(request: import("@wanex/protocol").ClaimSessionTitleRequest): Promise<boolean> {
    const value = await this.callSession({ command: "claim-session-title", request: {
      session_id: request.sessionId, input_id: request.inputId, turn_id: request.turnId,
      operation_id: request.operationId, fallback_title: request.fallbackTitle,
    } })
    if (typeof value !== "boolean") throw new Error("invalid session title claim receipt")
    return value
  }

  async finishSessionTitle(request: import("@wanex/protocol").FinishSessionTitleRequest): Promise<SessionRecord | null> {
    const value = await this.callSession({ command: "finish-session-title", request: {
      session_id: request.sessionId, operation_id: request.operationId, title: request.title ?? null,
    } })
    return value === null ? null : fromRpcSessionRecord(value)
  }

  async createSession(request: CreateSessionRequest): Promise<SessionRecord> {
    const value = await this.callSession({
      command: "create-session",
      id: request.id ?? null,
      title: request.title ?? null,
      title_source: request.titleSource ?? null,
      kind: request.kind ?? null,
      scope: request.scope === undefined
        ? null
        : { kind: request.scope.kind, id: request.scope.id }
    })
    return fromRpcSessionRecord(value)
  }

  async getSession(id: string): Promise<SessionRecord | null> {
    const value = await this.callSession({ command: "get-session", id })
    return value === null ? null : fromRpcSessionRecord(value)
  }

  async listSessions(request: ListSessionsRequest): Promise<SessionRecord[]> {
    const value = await this.callSession({
      command: "list-sessions",
      request: toRpcListSessionsRequest(request)
    })
    assertArray(value, "sessions")
    return value.map(fromRpcSessionRecord)
  }

  async searchSessions(request: SearchSessionsRequest): Promise<SessionSearchHit[]> {
    const value = await this.callSession({
      command: "search-sessions",
      request: toRpcSearchSessionsRequest(request)
    })
    assertArray(value, "session search hits")
    return value.map(fromRpcSessionSearchHit)
  }

  async readUsageSummary(request?: ReadUsageSummaryRequest): Promise<UsageSummaryReadModel> {
    const value = await this.callSession({
      command: "read-usage-summary",
      request: toRpcReadUsageSummaryRequest(request)
    })
    return fromRpcUsageSummary(value)
  }

  async renameSession(request: RenameSessionRequest): Promise<SessionRecord> {
    const value = await this.callSession({
      command: "rename-session",
      request: toRpcRenameSessionRequest(request)
    })
    return fromRpcSessionRecord(value)
  }

  async archiveSession(request: ArchiveSessionRequest): Promise<SessionRecord> {
    const value = await this.callSession({
      command: "archive-session",
      request: toRpcArchiveSessionRequest(request)
    })
    return fromRpcSessionRecord(value)
  }

  async deleteArchivedSession(request: DeleteArchivedSessionRequest): Promise<void> {
    await this.callSession({
      command: "delete-archived-session",
      request: toRpcSessionStateTransitionRequest(request)
    })
  }

  async restoreSession(request: RestoreSessionRequest): Promise<SessionRecord> {
    const value = await this.callSession({
      command: "restore-session",
      request: toRpcRestoreSessionRequest(request)
    })
    return fromRpcSessionRecord(value)
  }

  async forkSession(request: ForkSessionRequest): Promise<ForkSessionReceipt> {
    const value = await this.callSession({
      command: "fork-session",
      request: toRpcForkSessionRequest(request)
    })
    return fromRpcForkSessionReceipt(value)
  }

  async admitSessionInput(
    request: AdmitSessionInputRequest
  ): Promise<AdmissionReceipt> {
    const value = await this.callSession({
      command: "admit-session-input",
      id: request.id ?? null,
      session_id: request.sessionId,
      principal_id: request.principalId,
      idempotency_key: request.idempotencyKey,
      input_type: request.inputType ?? "user",
      content: messagePartsToJson(request.content),
      origin: sessionInputOriginToJson(request.origin),
      intent: request.intent ?? null
    })
    return fromRpcAdmissionReceipt(value)
  }

  async submitSessionTurn(
    request: SubmitSessionTurnRequest
  ): Promise<SubmitSessionTurnReceipt> {
    const value = await this.callSession({
      command: "submit-session-turn",
      request: toRpcSubmitSessionTurnRequest(request)
    })
    return fromRpcSubmitSessionTurnReceipt(value)
  }

  async startSessionTurnAttempt(
    request: StartSessionTurnAttemptRequest
  ): Promise<StartSessionTurnAttemptReceipt> {
    const value = await this.callSession({
      command: "start-session-turn-attempt",
      request: toRpcStartSessionTurnAttemptRequest(request)
    })
    return fromRpcStartSessionTurnAttemptReceipt(value)
  }

  async settleSessionTurn(
    request: SettleSessionTurnRequest
  ): Promise<SettleSessionTurnReceipt> {
    const value = await this.callSession({
      command: "settle-session-turn",
      request: toRpcSettleSessionTurnRequest(request)
    })
    return fromRpcSettleSessionTurnReceipt(value)
  }

  async beginProviderInvocation(
    request: BeginProviderInvocationRequest
  ): Promise<ProviderInvocationRecord> {
    const value = await this.callSession({
      command: "begin-provider-invocation",
      request: toRpcBeginProviderInvocationRequest(request)
    })
    return fromRpcProviderInvocationRecord(value)
  }

  async markProviderInvocationOutput(
    request: MarkProviderInvocationOutputRequest
  ): Promise<ProviderInvocationRecord | null> {
    const value = await this.callSession({
      command: "mark-provider-invocation-output",
      request: toRpcMarkProviderInvocationOutputRequest(request)
    })
    return value === null ? null : fromRpcProviderInvocationRecord(value)
  }

  async finishProviderInvocation(
    request: FinishProviderInvocationRequest
  ): Promise<FinishProviderInvocationReceipt | null> {
    const value = await this.callSession({
      command: "finish-provider-invocation",
      request: toRpcFinishProviderInvocationRequest(request)
    })
    return value === null ? null : fromRpcFinishProviderInvocationReceipt(value)
  }

  async listProviderInvocations(
    request: ListProviderInvocationsRequest
  ): Promise<ProviderInvocationRecord[]> {
    const value = await this.callSession({
      command: "list-provider-invocations",
      request: toRpcListProviderInvocationsRequest(request)
    })
    assertArray(value, "provider invocations")
    return value.map(fromRpcProviderInvocationRecord)
  }

  async requestSessionTurnCancel(
    request: RequestSessionTurnCancelRequest
  ): Promise<RequestSessionTurnCancelReceipt> {
    const value = await this.callSession({
      command: "request-session-turn-cancel",
      request: toRpcRequestSessionTurnCancelRequest(request)
    })
    return fromRpcRequestSessionTurnCancelReceipt(value)
  }

  async interruptSessionTurn(
    request: InterruptSessionTurnRequest
  ): Promise<InterruptSessionTurnReceipt> {
    const value = await this.callSession({
      command: "interrupt-session-turn",
      request: toRpcInterruptSessionTurnRequest(request)
    })
    return fromRpcInterruptSessionTurnReceipt(value)
  }

  async steerSessionTurn(
    request: SteerSessionTurnRequest
  ): Promise<SteerSessionTurnReceipt> {
    const value = await this.callSession({
      command: "steer-session-turn",
      request: toRpcSteerSessionTurnRequest(request)
    })
    return fromRpcSteerSessionTurnReceipt(value)
  }

  async listSessionTurnControls(
    request: ListSessionTurnControlsRequest
  ): Promise<SessionTurnControlRecord[]> {
    const value = await this.callSession({
      command: "list-session-turn-controls",
      request: toRpcListSessionTurnControlsRequest(request)
    })
    assertArray(value, "session turn controls")
    return value.map(fromRpcSessionTurnControlRecord)
  }

  async applySessionTurnControl(
    request: ApplySessionTurnControlRequest
  ): Promise<ApplySessionTurnControlReceipt | null> {
    const value = await this.callSession({
      command: "apply-session-turn-control",
      request: toRpcApplySessionTurnControlRequest(request)
    })
    return value === null ? null : fromRpcApplySessionTurnControlReceipt(value)
  }

  async listSessionInputs(
    request: ListSessionInputsRequest
  ): Promise<SessionInputRecord[]> {
    const value = await this.callSession({
      command: "list-session-inputs",
      session_id: request.sessionId,
      status: request.status ?? null,
      limit: request.limit ?? null,
      transcript_inputs_only: request.transcriptInputsOnly ?? false
    })
    assertArray(value, "session inputs")
    return value.map(fromRpcSessionInputRecord)
  }

  async listSessionMessages(
    request: ListSessionMessagesRequest
  ): Promise<SessionMessageRecord[]> {
    const value = await this.callSession({
      command: "list-session-messages",
      session_id: request.sessionId,
      include_superseded: request.includeSuperseded ?? false,
      before_sequence: request.beforeSequence ?? null,
      limit: request.limit ?? null,
      turn_ids: request.turnIds === undefined ? null : [...request.turnIds]
    })
    assertArray(value, "session messages")
    return value.map(fromRpcSessionMessageRecord)
  }

  async listSessionTurns(
    request: ListSessionTurnsRequest
  ): Promise<SessionTurnRecord[]> {
    const value = await this.callSession({
      command: "list-session-turns",
      session_id: request.sessionId,
      state: request.state ?? null,
      turn_ids: request.turnIds === undefined ? null : [...request.turnIds],
      before: request.before === undefined
        ? null
        : {
            created_at: request.before.createdAt,
            turn_id: request.before.turnId
          },
      limit: request.limit ?? null
    })
    assertArray(value, "session turns")
    return value.map(fromRpcSessionTurnRecord)
  }

  async getSessionTurn(turnId: string): Promise<SessionTurnRecord | null> {
    const value = await this.callSession({
      command: "get-session-turn",
      turn_id: turnId
    })
    return value === null ? null : fromRpcSessionTurnRecord(value)
  }

  async listSessionAttempts(
    request: ListSessionAttemptsRequest
  ): Promise<SessionAttemptRecord[]> {
    const value = await this.callSession({
      command: "list-session-attempts",
      turn_id: request.turnId
    })
    assertArray(value, "session attempts")
    return value.map(fromRpcSessionAttemptRecord)
  }

  async appendSessionMessage(
    request: AppendSessionMessageRequest
  ): Promise<SessionMessageRecord | null> {
    const value = await this.callSession({
      command: "append-session-message",
      session_id: request.sessionId,
      turn_id: request.turnId,
      attempt_id: request.attemptId,
      input_id: request.inputId,
      job_id: request.jobId,
      worker_id: request.workerId,
      lease_token: request.leaseToken,
      idempotency_key: request.idempotencyKey,
      role: request.role,
      content: messagePartsToJson(request.content),
      provider_state:
        request.providerState === undefined
          ? null
          : toRpcJsonValueFromUnknown([...request.providerState])
    })
    return value === null ? null : fromRpcSessionMessageRecord(value)
  }

  private callSession(request: SessionsStorageRpcCommand) {
    return this.call(request)
  }
}
