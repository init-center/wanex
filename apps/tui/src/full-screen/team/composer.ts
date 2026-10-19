import {
  createScreenLocalization,
  type ScreenLocalization
} from "../../i18n/screen.js"
import type {
  TeamConversationPageReadModel,
  TeamRoundReceipt
} from "@wanex/assistant"
import type { TuiFullScreenClient } from "../types.js"
import { createTeamIdempotencyKey } from "./model.js"

export interface TuiTeamComposerAvailability {
  readonly canDraft: boolean
  readonly canSubmit: boolean
  readonly message: string
}

export function teamComposerAvailability(options: {
  readonly page: TeamConversationPageReadModel | undefined
  readonly providerCanRun: boolean
},
  screen: ScreenLocalization = createScreenLocalization()
): TuiTeamComposerAvailability {
  const page = options.page
  if (page === undefined) {
    return {
      canDraft: false, canSubmit: false, message: screen.t("groupConversationUnavailable")
    }
  }
  if (page.conversation.state !== "open") {
    return {
      canDraft: false, canSubmit: false, message: screen.t("thisGroupIsClosed")
    }
  }
  if (page.conversation.activeAgentCount === 0) {
    return {
      canDraft: true, canSubmit: false, message: screen.t("addAnAgentBeforeSending")
    }
  }
  if (
    page.conversation.mode === "coordinated" &&
    page.conversation.coordinatorParticipantId === undefined
  ) {
    return {
      canDraft: true, canSubmit: false, message: screen.t("chooseACoordinatorBeforeSending")
    }
  }
  if (page.conversation.activeRound) {
    return {
      canDraft: true, canSubmit: false, message: screen.t("waitingForTheCurrentRoundToFinish")
    }
  }
  if (!options.providerCanRun) {
    return {
      canDraft: true, canSubmit: false, message: screen.t("connectAModelInSettingsToSend")
    }
  }
  return {
    canDraft: true,
    canSubmit: true,
    message: page.conversation.mode === "coordinated"
      ? screen.t("oneCoordinatedResponse")
      : screen.t("activeAgentsMayRespond")
  }
}

export async function submitTuiTeamText(options: {
  readonly client: Pick<TuiFullScreenClient, "submitTeamRound">
  readonly page: TeamConversationPageReadModel
  readonly text: string
},
  screen: ScreenLocalization = createScreenLocalization()
): Promise<
  | {
    readonly accepted: true
    readonly receipt: TeamRoundReceipt
  }
  | {
    readonly accepted: false
    readonly message: string
  }
> {
  const text = options.text.trim()
  if (text.length === 0) return { accepted: false, message: screen.t("messageIsEmpty") }
  const envelope = await options.client.submitTeamRound({
    conversationId: options.page.conversation.conversationId,
    text,
    idempotencyKey: createTeamIdempotencyKey("round")
  })
  return envelope.ok
    ? { accepted: true, receipt: envelope.value }
    : { accepted: false, message: envelope.error.message }
}
