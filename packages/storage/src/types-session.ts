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
  ListSessionInputsRequest,
  ListSessionMessagesRequest,
  ListSessionTurnControlsRequest,
  ListSessionTurnsRequest,
  ListSessionsRequest,
  ListProviderInvocationsRequest,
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

export interface SessionStore {
  readSessionAccounting(request: import("@wanex/protocol").ReadSessionAccountingRequest): Promise<import("@wanex/protocol").SessionAccountingSnapshot>
  checkpointSessionAccounting(request: import("@wanex/protocol").CheckpointSessionAccountingRequest): Promise<boolean>
  readSessionHistory(sessionId: string): Promise<import("@wanex/protocol").SessionHistorySnapshot>
  readSessionTurnQueue(request: import("@wanex/protocol").ReadSessionTurnQueueRequest): Promise<import("@wanex/protocol").SessionTurnQueueSnapshot>
  mutateSessionTurnQueue(request: import("@wanex/protocol").MutateSessionTurnQueueRequest): Promise<import("@wanex/protocol").MutateSessionTurnQueueReceipt>
  checkpointProviderInvocation(request: CheckpointProviderInvocationRequest): Promise<ProviderInvocationRecord | null>
  claimSessionTitle(request: import("@wanex/protocol").ClaimSessionTitleRequest): Promise<boolean>
  finishSessionTitle(request: import("@wanex/protocol").FinishSessionTitleRequest): Promise<SessionRecord | null>
  createSession(request: CreateSessionRequest): Promise<SessionRecord>
  getSession(id: string): Promise<SessionRecord | null>
  listSessions(request: ListSessionsRequest): Promise<SessionRecord[]>
  searchSessions(request: SearchSessionsRequest): Promise<SessionSearchHit[]>
  readUsageSummary(request?: ReadUsageSummaryRequest): Promise<UsageSummaryReadModel>
  renameSession(request: RenameSessionRequest): Promise<SessionRecord>
  archiveSession(request: ArchiveSessionRequest): Promise<SessionRecord>
  deleteArchivedSession(request: DeleteArchivedSessionRequest): Promise<void>
  restoreSession(request: RestoreSessionRequest): Promise<SessionRecord>
  forkSession(request: ForkSessionRequest): Promise<ForkSessionReceipt>
  admitSessionInput(request: AdmitSessionInputRequest): Promise<AdmissionReceipt>
  submitSessionTurn(
    request: SubmitSessionTurnRequest
  ): Promise<SubmitSessionTurnReceipt>
  startSessionTurnAttempt(
    request: StartSessionTurnAttemptRequest
  ): Promise<StartSessionTurnAttemptReceipt>
  settleSessionTurn(
    request: SettleSessionTurnRequest
  ): Promise<SettleSessionTurnReceipt>
  requestSessionTurnCancel(
    request: RequestSessionTurnCancelRequest
  ): Promise<RequestSessionTurnCancelReceipt>
  interruptSessionTurn(
    request: InterruptSessionTurnRequest
  ): Promise<InterruptSessionTurnReceipt>
  steerSessionTurn(
    request: SteerSessionTurnRequest
  ): Promise<SteerSessionTurnReceipt>
  listSessionTurnControls(
    request: ListSessionTurnControlsRequest
  ): Promise<SessionTurnControlRecord[]>
  applySessionTurnControl(
    request: ApplySessionTurnControlRequest
  ): Promise<ApplySessionTurnControlReceipt | null>
  listSessionInputs(
    request: ListSessionInputsRequest
  ): Promise<SessionInputRecord[]>
  listSessionMessages(
    request: ListSessionMessagesRequest
  ): Promise<SessionMessageRecord[]>
  listSessionTurns(
    request: ListSessionTurnsRequest
  ): Promise<SessionTurnRecord[]>
  getSessionTurn(turnId: string): Promise<SessionTurnRecord | null>
  listSessionAttempts(
    request: ListSessionAttemptsRequest
  ): Promise<SessionAttemptRecord[]>
  appendSessionMessage(
    request: AppendSessionMessageRequest
  ): Promise<SessionMessageRecord | null>
  beginProviderInvocation(
    request: BeginProviderInvocationRequest
  ): Promise<ProviderInvocationRecord>
  markProviderInvocationOutput(
    request: MarkProviderInvocationOutputRequest
  ): Promise<ProviderInvocationRecord | null>
  finishProviderInvocation(
    request: FinishProviderInvocationRequest
  ): Promise<FinishProviderInvocationReceipt | null>
  listProviderInvocations(
    request: ListProviderInvocationsRequest
  ): Promise<ProviderInvocationRecord[]>
}
