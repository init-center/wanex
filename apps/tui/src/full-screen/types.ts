import type {
  ConversationSelection,
  ConversationAttachmentsReadModel,
  ConversationHistoryReadModel,
  ConversationOperationReadModel,
  TeamConversationPageReadModel
} from "@wanex/assistant"
import type { LanguagePreference } from "@wanex/assistant"
import type {
  SurfaceClient
} from "@wanex/assistant/surface"
import type { Terminal } from "@earendil-works/pi-tui"
import type { TuiComposerMode } from "../application/conversation-actions.js"
import type { TuiAttachmentHost } from "../model.js"

export interface TuiFullScreenOptions {
  readonly client: TuiFullScreenClient
  readonly terminal?: Terminal
  readonly attachmentHost?: TuiAttachmentHost
  /** Device-side candidates, supplied by the terminal entry point, never Host locale. */
  readonly clientLanguages?: readonly string[]
  /** Invocation override until a successful F9/setLanguage choice; then canonical preferences win. */
  readonly language?: LanguagePreference
}

export type TuiFullScreenClient = Pick<
  SurfaceClient,
  | "readHome"
  | "readSessionTranscript"
  | "readTeamConversation"
  | "listTeamConversations"
  | "readTrackedConversationOperation"
  | "selectSession"
  | "startNewConversation"
  | "listModelEndpoints"
  | "setActiveModelEndpoint"
  | "setImageUnderstandingEndpoint"
  | "readAssistantCommands"
  | "previewAssistantCommandInvocation"
  | "executeAssistantCommand"
  | "readConversationAttachments"
  | "removeConversationAttachment"
  | "submitConversationOperation"
  | "queueGuidedFollowUp"
  | "steerTrackedConversationOperation"
  | "cancelTrackedConversationOperation"
  | "regenerateTrackedConversationOperation"
  | "resolveTrackedConversationRecovery"
  | "resolveTrackedConversationApproval"
  | "startSideQuery"
  | "readSideQuery"
  | "cancelSideQuery"
  | "dismissSideQuery"
  | "startPlanGeneration"
  | "readPlanGeneration"
  | "cancelPlanGeneration"
  | "dismissPlanGeneration"
  | "readPlanProposal"
  | "revisePlanProposal"
  | "decidePlanProposal"
  | "executePlanProposal"
  | "readGoal"
  | "startGoal"
  | "pauseGoal"
  | "resumeGoal"
  | "cancelGoal"
  | "selectTeamConversation"
  | "createTeamConversation"
  | "listAssistants"
  | "closeTeamConversation"
  | "addTeamParticipant"
  | "updateTeamParticipant"
  | "setTeamCoordinator"
  | "submitTeamRound"
  | "subscribeSurfaceEvents"
> & Partial<Pick<SurfaceClient, "updatePreferences">>

export type TuiPlanClient = Pick<
  SurfaceClient,
  | "startPlanGeneration"
  | "readPlanGeneration"
  | "cancelPlanGeneration"
  | "dismissPlanGeneration"
  | "readPlanProposal"
  | "revisePlanProposal"
  | "decidePlanProposal"
  | "executePlanProposal"
>

export type TuiGoalClient = Pick<
  SurfaceClient,
  | "readGoal"
  | "startGoal"
  | "pauseGoal"
  | "resumeGoal"
  | "cancelGoal"
>

export type TuiSideQueryClient = Pick<
  SurfaceClient,
  | "startSideQuery"
  | "readSideQuery"
  | "cancelSideQuery"
  | "dismissSideQuery"
>

export type TuiConversationControlClient = Pick<
  SurfaceClient,
  | "regenerateTrackedConversationOperation"
  | "resolveTrackedConversationRecovery"
  | "resolveTrackedConversationApproval"
>

export interface TuiFullScreenState {
  readonly started: boolean
  readonly stopped: boolean
  readonly busy: boolean
  readonly selection?: ConversationSelection
  readonly mode: TuiComposerMode
  readonly draft: string
  readonly attachments?: ConversationAttachmentsReadModel
  readonly transcript?: ConversationHistoryReadModel
  readonly operation?: ConversationOperationReadModel
  readonly team?: TeamConversationPageReadModel
  readonly transientAssistantText?: string
  readonly statusMessage?: string
  readonly errorMessage?: string
  readonly lastEventSequence?: number
}

export interface TuiFullScreenHandle {
  readonly terminal: Terminal
  state(): TuiFullScreenState
  start(): Promise<void>
  stop(reason?: TuiFullScreenExitReason): Promise<void>
  waitUntilStopped(): Promise<TuiFullScreenExitReason>
  refresh(): Promise<void>
  /** Persist and repaint only; does not refresh canonical work or subscriptions. */
  setLanguage(language: LanguagePreference): Promise<void>
}

export type TuiFullScreenExitReason =
  | "quit"
  | "provider-management"
