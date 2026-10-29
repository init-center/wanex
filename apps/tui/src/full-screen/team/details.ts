import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice
} from "../../i18n/screen.js"
import type {
  OverlayHandle,
  SelectItem,
  SelectListTheme,
  TUI
} from "@earendil-works/pi-tui"
import type {
  TeamConversationPageReadModel,
  TeamParticipantReadModel
} from "@wanex/assistant"
import type { AssistantProfile } from "@wanex/assistant/assistants"
import type { TuiFullScreenClient } from "../types.js"
import {
  TuiConfirmationOverlay,
  TuiSelectOverlay
} from "../components.js"
import {
  createTeamIdempotencyKey,
  participantCanChangeState,
  participantIsCurrentCoordinator
} from "./model.js"
import { projectTuiTeamParticipant } from "./projection.js"

export interface TuiTeamDetails {
  open(): void
  close(): void
  isOpen(): boolean
  resetSelection(conversationId: string | undefined): void
}

export function createTuiTeamDetails(options: {
  readonly tui: Pick<TUI, "showOverlay">
  readonly theme: SelectListTheme
  readonly client: Pick<
    TuiFullScreenClient,
    | "addTeamParticipant"
    | "listAssistants"
    | "updateTeamParticipant"
    | "setTeamCoordinator"
    | "closeTeamConversation"
  >
  readonly canOpen: () => boolean
  readonly page: () => TeamConversationPageReadModel | undefined
  readonly conversationId: () => string | undefined
  readonly perform: (action: () => Promise<void>) => Promise<void>
  readonly refreshCanonical: () => Promise<void>
  readonly accepted: (message: ScreenNotice) => void
  readonly rejected: (message: ScreenNotice) => void
},
  screen: ScreenLocalization = createScreenLocalization()
): TuiTeamDetails {
  let overlay: OverlayHandle | undefined
  let active = false
  let workflow = 0
  let conversationAtOpen: string | undefined

  return {
    open() {
      if (!options.canOpen() || active) return
      const conversationId = options.conversationId()
      if (conversationId === undefined || options.page() === undefined) {
        options.rejected(screen.message("chooseAnOpenGroupFirst"))
        return
      }
      active = true
      conversationAtOpen = conversationId
      showMenu(++workflow)
    },
    close,
    isOpen: () => active,
    resetSelection(conversationId) {
      if (active && conversationAtOpen !== conversationId) close()
    }
  }

  function showMenu(token: number): void {
    const page = currentPage(token)
    if (page === undefined) return
    const items: SelectItem[] = [
      {
        value: "add-agent",
        get label() {
          return screen.t("addAgent")
        },
        get description() {
          return screen.t("addAnAssistantFromLibrary")
        }
      },
      ...page.participants.map((participant) => ({
        value: `participant:${participant.participantId}`,
        get label() {
          return participant.displayName
        },
        get description() {
          return participantDescription(page, participant)
        }
      })),
      {
        value: "close-group",
        get label() {
          return screen.t("closeGroup")
        },
        get description() {
          return screen.t("stopAcceptingNewRounds")
        }
      }
    ]
    show(
      new TuiSelectOverlay(
        () => screen.t("groupDetails"), items, {
        selectedIndex: 0,
        theme: options.theme,
        onCancel: close,
        onSelect: (item) => {
          if (item.value === "add-agent") {
            void showAddAgent(token)
          } else if (item.value === "close-group") {
            showCloseConfirmation(page, token)
          } else if (item.value.startsWith("participant:")) {
            const participant = page.participants.find(
              (candidate) => candidate.participantId === item.value.slice("participant:".length)
            )
            if (participant !== undefined) showParticipantActions(page, participant, token)
          }
        }
      }, screen),
      token
    )
  }

  async function showAddAgent(token: number): Promise<void> {
    hide()
    await options.perform(async () => {
      const result = await options.client.listAssistants()
      const page = currentPage(token)
      if (page === undefined) return
      if (!result.ok) {
        options.rejected(result.error.message)
        showMenu(token)
        return
      }
      const profiles = result.value.available ? result.value.assistants.filter(profile => !profile.archived && !page.participants.some(member => member.state !== "left" && member.assistant?.id === profile.id)) : []
      if (profiles.length === 0) {
        options.rejected(screen.message("noAssistantsAreAvailable"))
        showMenu(token)
        return
      }
      show(
      new TuiSelectOverlay(
        () => screen.t("addAgent"), profiles.map((profile) => ({
          value: profile.id,
          get label() {
            return profile.name
          },
          get description() {
            return profile.description
          }
        })), {
        selectedIndex: 0,
        theme: options.theme,
        onCancel: () => showMenu(token),
        onSelect: (item) => {
          const profile = profiles.find(candidate => candidate.id === item.value)
          if (profile !== undefined) void addAgent(profile, token)
        }
      }, screen),
      token
      )
    })
  }

  async function addAgent(profile: AssistantProfile, token: number): Promise<void> {
    const conversationId = conversationAtOpen
    if (!isCurrent(token) || conversationId === undefined) return
    hide()
    await options.perform(async () => {
      const result = await options.client.addTeamParticipant({
        conversationId,
        assistantId: profile.id,
        expectedRevision: profile.revision,
        idempotencyKey: createTeamIdempotencyKey("participant")
      })
      if (!isCurrent(token)) return
      if (!result.ok) {
        options.rejected(result.error.message)
        await options.refreshCanonical()
        showMenu(token)
        return
      }
      options.accepted(screen.message("agentAdded"))
      await options.refreshCanonical()
      showMenu(token)
    })
  }

  function showParticipantActions(
    page: TeamConversationPageReadModel,
    participant: TeamParticipantReadModel,
    token: number
  ): void {
    const currentCoordinator = participantIsCurrentCoordinator(page, participant)
    const canChangeState = participantCanChangeState(participant) && !currentCoordinator
    const items: SelectItem[] = []
    if (participant.kind === "agent" && participant.state === "active" && canChangeState) {
      items.push({
        value: "mute",
        get label() {
          return screen.t("muteAgent")
        },
        get description() {
          return screen.t("pauseThisAgentInTheGroup")
        }
      })
    }
    if (participant.kind === "agent" && participant.state === "muted") {
      items.push({
        value: "reactivate",
        get label() {
          return screen.t("reactivateAgent")
        },
        get description() {
          return screen.t("allowThisAgentToRespondAgain")
        }
      })
    }
    if (participant.kind === "agent" && participant.state !== "left") {
      items.push({
        value: currentCoordinator ? "clear-coordinator" : "set-coordinator",
        get label() {
          return currentCoordinator ? screen.t("clearCoordinator")
            : screen.t("setAsCoordinator")
        },
        get description() {
          return currentCoordinator ? screen.t("returnCoordinatorSelectionToNone")
            : screen.t("useThisAgentForCoordinatedRounds")
        }
      })
      if (canChangeState) items.push({
        value: "remove",
        get label() {
          return screen.t("removeAgent")
        },
        get description() {
          return screen.t("leaveThisAgentOutOfFutureRounds")
        }
      })
    }
    if (items.length === 0) {
      options.rejected(
        screen.message("hasNoAvailableGroupActions", {
          p0: participant.displayName
        })
      )
      showMenu(token)
      return
    }
    items.push({
      value: "back",
      get label() {
        return screen.t("back")
      }
    })
    show(
      new TuiSelectOverlay(
        () => participant.displayName, items, {
        selectedIndex: 0,
        theme: options.theme,
        onCancel: () => showMenu(token),
        onSelect: (item) => {
          if (item.value === "back") {
            showMenu(token)
          } else if (item.value === "set-coordinator" || item.value === "clear-coordinator") {
            showCoordinatorConfirmation(page, participant, item.value === "set-coordinator", token)
          } else if (item.value === "remove") {
            showRemoveConfirmation(participant, token)
          } else if (item.value === "mute" || item.value === "reactivate") {
            void updateParticipant(participant, item.value, token)
          }
        }
      }, screen),
      token
    )
  }

  function showCoordinatorConfirmation(
    page: TeamConversationPageReadModel,
    participant: TeamParticipantReadModel,
    assign: boolean,
    token: number
  ): void {
    show(
      new TuiConfirmationOverlay({
        get title() {
          return assign ? screen.t("setCoordinator")
            : screen.t("clearCoordinatorLabel")
        },
        get details() {
          return [
            participant.displayName,
            screen.t(
              "theCurrentGroupAuthorityIsCheckedAgainWhenThisActionIsSubmitted"
            )
          ]
        },
        theme: options.theme,
        get confirmLabel() {
          return assign ? screen.t("setCoordinatorLabel")
            : screen.t("clearCoordinator")
        },
        onCancel: () => showMenu(token),
        onConfirm: () => void setCoordinator(page, participant, assign, token)
      }, screen),
      token
    )
  }

  function showRemoveConfirmation(
    participant: TeamParticipantReadModel,
    token: number
  ): void {
    show(
      new TuiConfirmationOverlay({
        get title() {
          return screen.t("removeAgentLabel")
        },
        get details() {
          return [
            participant.displayName,
            screen.t("thisAgentWillNoLongerParticipateInFutureRounds")
          ]
        },
        theme: options.theme,
        get confirmLabel() {
          return screen.t("removeAgent")
        },
        onCancel: () => showMenu(token),
        onConfirm: () => void updateParticipant(participant, "remove", token)
      }, screen),
      token
    )
  }

  async function setCoordinator(
    page: TeamConversationPageReadModel,
    participant: TeamParticipantReadModel,
    assign: boolean,
    token: number
  ): Promise<void> {
    const conversationId = conversationAtOpen
    if (!isCurrent(token) || conversationId === undefined) return
    hide()
    await options.perform(async () => {
      const result = await options.client.setTeamCoordinator({
        conversationId,
        expectedCoordinatorParticipantId: page.conversation.coordinatorParticipantId ?? null,
        coordinatorParticipantId: assign ? participant.participantId : null
      })
      if (!isCurrent(token)) return
      if (!result.ok) {
        options.rejected(result.error.message)
        await options.refreshCanonical()
        showMenu(token)
        return
      }
      options.accepted(
        screen.defer(() =>
          assign ? screen.t("coordinatorUpdated")
            : screen.t("coordinatorCleared")
        )
      )
      await options.refreshCanonical()
      showMenu(token)
    })
  }

  async function updateParticipant(
    participant: TeamParticipantReadModel,
    action: "mute" | "reactivate" | "remove",
    token: number
  ): Promise<void> {
    const conversationId = conversationAtOpen
    if (!isCurrent(token) || conversationId === undefined) return
    hide()
    await options.perform(async () => {
      const state = action === "mute" ? "muted" : action === "reactivate" ? "active" : "left"
      const result = await options.client.updateTeamParticipant({
        conversationId,
        participantId: participant.participantId,
        state
      })
      if (!isCurrent(token)) return
      if (!result.ok) {
        options.rejected(result.error.message)
        await options.refreshCanonical()
        showMenu(token)
        return
      }
      options.accepted(
        screen.defer(() =>
          action === "remove" ? screen.t("agentRemoved")
            : action === "mute" ? screen.t("agentMuted")
              : screen.t("agentReactivated")
        )
      )
      await options.refreshCanonical()
      showMenu(token)
    })
  }

  function showCloseConfirmation(page: TeamConversationPageReadModel, token: number): void {
    show(
      new TuiConfirmationOverlay({
        get title() {
          return screen.t("closeGroupLabel")
        },
        get details() {
          return [page.conversation.title,
          screen.t("closedGroupsCannotReceiveNewRounds")
          ]
        },
        theme: options.theme,
        get confirmLabel() {
          return screen.t("closeGroup")
        },
        onCancel: () => showMenu(token),
        onConfirm: () => void closeGroup(token)
      }, screen),
      token
    )
  }

  async function closeGroup(token: number): Promise<void> {
    const conversationId = conversationAtOpen
    if (!isCurrent(token) || conversationId === undefined) return
    hide()
    await options.perform(async () => {
      const result = await options.client.closeTeamConversation({ conversationId })
      if (!isCurrent(token)) return
      if (!result.ok) {
        options.rejected(result.error.message)
        await options.refreshCanonical()
        showMenu(token)
        return
      }
      finish(token)
      options.accepted(screen.message("groupClosed"))
      await options.refreshCanonical()
    })
  }

  function participantDescription(
    page: TeamConversationPageReadModel,
    participant: TeamParticipantReadModel
  ): string {
    const coordinator = participantIsCurrentCoordinator(page, participant) ? screen.t("coordinatorSuffix")
      : ""
    return `${projectTuiTeamParticipant(participant, screen)}${coordinator}`
  }

  function currentPage(token: number): TeamConversationPageReadModel | undefined {
    if (!isCurrent(token)) return undefined
    if (options.conversationId() !== conversationAtOpen) {
      close()
      return undefined
    }
    return options.page()
  }

  function show(component: Parameters<TUI["showOverlay"]>[0], token: number): void {
    if (!isCurrent(token)) return
    hide()
    overlay = options.tui.showOverlay(component, {
      width: "80%",
      minWidth: 36,
      maxHeight: "70%",
      margin: 1
    })
  }

  function hide(): void {
    overlay?.hide()
    overlay = undefined
  }

  function finish(token: number): void {
    if (!isCurrent(token)) return
    hide()
    active = false
    workflow += 1
  }

  function close(): void {
    hide()
    active = false
    workflow += 1
  }

  function isCurrent(token: number): boolean {
    return active && workflow === token
  }
}
