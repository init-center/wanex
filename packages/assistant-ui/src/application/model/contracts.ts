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
