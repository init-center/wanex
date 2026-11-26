import type {
  HomeOptions,
  SurfaceClient
} from "@wanex/assistant/surface"
import type { Action } from "./actions.js"
import type { ReconcileEventsOptions } from "./transport.js"
import type { ActionResult, Snapshot } from "./view.js"

export interface ConversationReadRequest {
  readonly sessionId: string
}

export interface ConversationReadResult extends ConversationReadRequest {
  readonly kind: "web.conversation-read"
  readonly conversation: import("./view.js").ConversationViewModel
}

export interface ConversationSearchRequest {
  readonly query: string
  readonly includeArchived?: boolean
  readonly limit?: number
}

export type ConversationSearchHit = import("@wanex/assistant").SessionSearchHit

export interface ConversationSearchResult {
  readonly kind: "web.conversation-search"
  readonly hits: readonly ConversationSearchHit[]
}

export type UsageSummaryRequest = import("@wanex/assistant").ReadUsageSummaryRequest
export type UsageSummary = import("@wanex/assistant").UsageSummaryReadModel

export interface UsageSummaryResult {
  readonly kind: "web.usage-summary"
  readonly summary: UsageSummary
}

export type WorkspaceFileSearchRequest = import("@wanex/assistant").SearchWorkspaceFilesRequest
export type WorkspaceFileSearchHit = import("@wanex/assistant").WorkspaceFileMentionHit

export interface WorkspaceFileSearchResult {
  readonly kind: "web.workspace-file-search"
  readonly query: string
  readonly hits: readonly WorkspaceFileSearchHit[]
  readonly truncated: boolean
}

export interface CreateSurfaceOptions {
  readonly client: SurfaceClient
  readonly attachmentUploadAvailable?: boolean
  readonly homeOptions?: HomeOptions
  readonly eventLimit?: number
  readonly now?: () => number
}

export type CreateControllerOptions = CreateSurfaceOptions

export interface Surface {
  readConversation(request: ConversationReadRequest): Promise<ConversationReadResult>
  searchConversations?(request: ConversationSearchRequest): Promise<ConversationSearchResult>
  readUsageSummary?(request?: UsageSummaryRequest): Promise<UsageSummaryResult>
  searchWorkspaceFiles?(request: WorkspaceFileSearchRequest): Promise<WorkspaceFileSearchResult>
  snapshot(): Snapshot
  refresh(options?: HomeOptions): Promise<Snapshot>
  reconcileEvents(
    options?: ReconcileEventsOptions
  ): Promise<Snapshot>
  dispatchAction(
    action: Action,
    options?: ActionDispatchOptions
  ): Promise<ActionResult>
}

export interface Controller {
  readConversation?(request: ConversationReadRequest): Promise<ConversationReadResult>
  searchConversations?(request: ConversationSearchRequest): Promise<ConversationSearchResult>
  readUsageSummary?(request?: UsageSummaryRequest): Promise<UsageSummaryResult>
  searchWorkspaceFiles?(request: WorkspaceFileSearchRequest): Promise<WorkspaceFileSearchResult>
  readonly composerPredictions?: import("@wanex/assistant/surface").ComposerPredictionClient
  snapshot(): Snapshot
  refresh(options?: HomeOptions): Promise<Snapshot>
  reconcileEvents(
    options?: ReconcileEventsOptions
  ): Promise<Snapshot>
  dispatchAction(
    action: Action,
    options?: ActionDispatchOptions
  ): Promise<ActionResult>
}

export interface ActionDispatchOptions {
  readonly requestId?: string
}
