import type {
  ArchiveSessionRequest,
  DeleteArchivedSessionRequest,
  ForkSessionRequest,
  ReadUsageSummaryRequest,
  RenameSessionRequest,
  RestoreSessionRequest,
  SearchSessionsRequest,
  SessionForkProvenance,
  SessionId,
  SessionSearchHit,
  UsageSummaryReadModel
} from "@wanex/protocol"
import type { WanexAppRecentSessionRow } from "./types-read-model.js"

export interface WanexAppForkSessionResult {
  readonly kind: "wanex-app.session.forked"
  readonly session: WanexAppRecentSessionRow
  readonly fork: SessionForkProvenance
  readonly copiedMessageCount: number
  readonly repeated: boolean
}

export interface WanexAppSessionLifecycleCommands {
  readSession(
    request: WanexAppReadSessionRequest
  ): Promise<WanexAppReadSessionResult>
  searchSessions(
    request: SearchSessionsRequest
  ): Promise<readonly SessionSearchHit[]>
  readUsageSummary(
    request?: ReadUsageSummaryRequest
  ): Promise<UsageSummaryReadModel>
  renameSession(request: RenameSessionRequest): Promise<WanexAppRecentSessionRow>
  archiveSession(request: ArchiveSessionRequest): Promise<WanexAppRecentSessionRow>
  deleteArchivedSession(request: DeleteArchivedSessionRequest): Promise<DeletedArchivedSession>
  restoreSession(request: RestoreSessionRequest): Promise<WanexAppRecentSessionRow>
  forkSession(request: ForkSessionRequest): Promise<WanexAppForkSessionResult>
}

export interface WanexAppReadSessionRequest {
  readonly sessionId: SessionId
}

export type WanexAppReadSessionResult =
  | {
      readonly kind: "wanex-app.session.found"
      readonly session: WanexAppRecentSessionRow
    }
  | {
      readonly kind: "wanex-app.session.missing"
      readonly sessionId: SessionId
    }

export interface DeletedArchivedSession {
  readonly kind: "wanex-app.session.deleted"
  readonly sessionId: string
}
