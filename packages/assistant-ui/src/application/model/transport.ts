import type { ComposerPredictionRequest, ComposerPredictionResult } from "@wanex/assistant/surface"
import type {
  HomeOptions
} from "@wanex/assistant/surface"
import type { Action } from "./actions.js"
import type { ActionResult, Snapshot } from "./view.js"

export type RequestOperation =
  | "snapshot"
  | "refresh"
  | "reconcileEvents"
  | "dispatchAction"
  | "requestComposerPrediction"
  | "cancelComposerPrediction"
  | "readConversation"
  | "searchConversations"
  | "readUsageSummary"
  | "searchWorkspaceFiles"

export type Request =
  | SnapshotRequest
  | RefreshRequest
  | ReconcileEventsRequest
  | DispatchActionRequest
  | ComposerPredictionWebRequest
  | (RequestBase & { readonly operation: "readConversation"; readonly input: import("./contracts.js").ConversationReadRequest })
  | (RequestBase & { readonly operation: "searchConversations"; readonly input: import("./contracts.js").ConversationSearchRequest })
  | (RequestBase & { readonly operation: "readUsageSummary"; readonly input?: import("./contracts.js").UsageSummaryRequest })
  | (RequestBase & { readonly operation: "searchWorkspaceFiles"; readonly input: import("./contracts.js").WorkspaceFileSearchRequest })

export type ComposerPredictionWebRequest = RequestBase & (
  | { readonly operation: "requestComposerPrediction"; readonly input: ComposerPredictionRequest }
  | { readonly operation: "cancelComposerPrediction"; readonly input: { readonly requestId: string } }
)

export interface RequestBase {
  readonly kind: "web.request"
  readonly operation: RequestOperation
  readonly requestId?: string
}

export interface SnapshotRequest extends RequestBase {
  readonly operation: "snapshot"
}

export interface RefreshRequest extends RequestBase {
  readonly operation: "refresh"
  readonly homeOptions?: HomeOptions
}

export interface ReconcileEventsRequest extends RequestBase {
  readonly operation: "reconcileEvents"
  readonly options?: ReconcileEventsOptions
}

export interface DispatchActionRequest extends RequestBase {
  readonly operation: "dispatchAction"
  readonly action: Action
}

export type ApplicationResponse =
  | { readonly kind: "web.response"; readonly ok: true; readonly operation: "readConversation"; readonly requestId?: string; readonly result: import("./contracts.js").ConversationReadResult }
  | { readonly kind: "web.response"; readonly ok: true; readonly operation: "searchConversations"; readonly requestId?: string; readonly result: import("./contracts.js").ConversationSearchResult }
  | { readonly kind: "web.response"; readonly ok: true; readonly operation: "readUsageSummary"; readonly requestId?: string; readonly result: import("./contracts.js").UsageSummaryResult }
  | { readonly kind: "web.response"; readonly ok: true; readonly operation: "searchWorkspaceFiles"; readonly requestId?: string; readonly result: import("./contracts.js").WorkspaceFileSearchResult }
  | ComposerPredictionWebResponse
  | SnapshotResponse
  | DispatchActionResponse
  | RequestErrorResponse

export interface SnapshotResponse {
  readonly kind: "web.response"
  readonly ok: true
  readonly operation: Exclude<
    RequestOperation,
    "dispatchAction" | "requestComposerPrediction" | "cancelComposerPrediction" | "readConversation" | "searchConversations" | "readUsageSummary" | "searchWorkspaceFiles"
  >
  readonly requestId?: string
  readonly snapshot: Snapshot
}

export interface DispatchActionResponse {
  readonly kind: "web.response"
  readonly ok: true
  readonly operation: "dispatchAction"
  readonly requestId?: string
  readonly actionResult: ActionResult
}

export interface RequestErrorResponse {
  readonly kind: "web.response"
  readonly ok: false
  readonly operation?: string
  readonly requestId?: string
  readonly error: RequestError
  readonly snapshot: Snapshot
}

export interface RequestError {
  readonly code: RequestErrorCode
  readonly message: string
  readonly field?: string
}

export type RequestErrorCode =
  | "invalid_request"
  | "unknown_operation"

export interface ReconcileEventsOptions {
  readonly limit?: number
}

export type ComposerPredictionWebResponse = {
  readonly kind: "web.response";
  readonly ok: true;
  readonly requestId?: string;
} & (
  | { readonly operation: "requestComposerPrediction"; readonly prediction: ComposerPredictionResult }
  | { readonly operation: "cancelComposerPrediction" }
)
