import { screenStatus } from "../../i18n/screen.js"
import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice,
  ScreenMessageError
} from "../../i18n/screen.js"
import type {
  Component,
  OverlayHandle,
  SelectItem,
  SelectListTheme,
  TUI
} from "@earendil-works/pi-tui"
import { SelectList } from "@earendil-works/pi-tui"
import type { HomeReadModel, TeamConversationSummary } from "@wanex/assistant"
import type { TuiFullScreenClient } from "../types.js"
import {
  TuiSelectOverlay,
  createTerminalSafeSelectList
} from "../components.js"
import { terminalSingleLineText } from "../terminal-text.js"
import {
  selectedSessionId, teamConversationIdFromSelection
} from "../../selection.js"

const NEW_CONVERSATION = "new-conversation"
const NEW_GROUP = "new-group"

export interface TuiNavigation {
  openSessionPicker(): void
  openModelPicker(): Promise<void>
  close(): void
  isOpen(): boolean
}

export function createTuiNavigation(options: {
  readonly tui: Pick<TUI, "showOverlay" | "requestRender">
  readonly theme: SelectListTheme
  readonly client: Pick<
    TuiFullScreenClient,
    | "selectSession"
    | "startNewConversation"
    | "listModelEndpoints"
    | "setActiveModelEndpoint"
    | "setImageUnderstandingEndpoint"
    | "listTeamConversations"
    | "selectTeamConversation"
  >
  readonly canOpen: () => boolean
  readonly home: () => HomeReadModel | undefined
  readonly perform: (action: () => Promise<void>) => Promise<void>
  readonly refreshCanonical: () => Promise<void>
  readonly openNewGroup: () => void
  readonly accepted: (message: ScreenNotice, clearTransient: boolean) => void
  readonly rejected: (message: ScreenNotice) => void
},
  screen: ScreenLocalization = createScreenLocalization()
): TuiNavigation {
  let overlay: OverlayHandle | undefined
  let conversationPicker: TuiConversationPicker | undefined

  return {
    openSessionPicker() {
      if (!options.canOpen() || overlay !== undefined) return
      const picker = showConversationPicker()
      void options.client.listTeamConversations({ state: "open", limit: 100 })
        .then((teamResult) => {
          if (!isPickerOpen(picker)) return
          if (!teamResult.ok) {
            options.rejected(teamResult.error.message)
            return
          }
          picker.setTeams(teamResult.value.conversations)
          options.tui.requestRender()
        })
        .catch((error) => {
          if (isPickerOpen(picker)) options.rejected(errorMessage(error))
        })
    },
    async openModelPicker() {
      if (!options.canOpen() || overlay !== undefined) return
      await options.perform(async () => {
        const endpoints = expectSurfaceValue(
          await options.client.listModelEndpoints(),
          "listModelEndpoints",
          screen
        )
        if (endpoints.endpoints.length === 0) {
          options.rejected(screen.message("noModelEndpointsConfigured"))
          return
        }
        const items: SelectItem[] = endpoints.endpoints.map((endpoint) => ({
          value: `conversation:${endpoint.id}`,
          get label() {
            return `${endpoint.id === endpoints.activeEndpointId ? "* " : ""}${endpoint.model.id}`
          },
          get description() {
            return `${endpoint.connection.providerId} · ${endpoint.credentialConfigured ? screen.t("configured") : screen.t("credentialRequired")}`
          }
        }))
        const imageEndpoints = endpoints.endpoints.filter((endpoint) =>
          endpoint.model.operations.includes("conversation") &&
          endpoint.model.inputModalities.includes("image") &&
          endpoint.model.outputModalities.includes("text")
        )
        items.push({
          value: "image-understanding:none",
          get label() {
            return endpoints.imageUnderstandingEndpointId === undefined
              ? screen.t("imageUnderstandingOff")
              : screen.t("disableImageUnderstanding")
          },
          get description() {
            return screen.t("doNotDescribeImagesForTextOnlyModels")
          }
        })
        items.push(...imageEndpoints.map((endpoint) => ({
          value: `image-understanding:${endpoint.id}`,
          get label() {
            return `${endpoint.id === endpoints.imageUnderstandingEndpointId ? "* " : "  "}${endpoint.model.id}`
          },
          get description() {
            return screen.t("imageUnderstanding", {
              p0: endpoint.connection.providerId,
              p1: endpoint.credentialConfigured ? screen.t("configured")
                : screen.t("credentialRequired")
            })
          }
        }))
        )
        const selectedIndex = Math.max(
          0,
          endpoints.endpoints.findIndex(
            (endpoint) => endpoint.id === endpoints.activeEndpointId
          )
        )
        showPicker(
          () => screen.t("modelsImageUnderstanding"), items, selectedIndex, (item) => {
            close()
            void options.perform(async () => {
              if (item.value.startsWith("conversation:")) {
                expectSurfaceValue(
                  await options.client.setActiveModelEndpoint({ endpointId: item.value.slice("conversation:".length) }),
                  "setActiveModelEndpoint",
                  screen
                )
                options.accepted(screen.message("modelSelected"), false)
              } else {
                const endpointId = item.value === "image-understanding:none"
                  ? null
                  : item.value.slice("image-understanding:".length)
                expectSurfaceValue(
                  await options.client.setImageUnderstandingEndpoint({ endpointId }),
                  "setImageUnderstandingEndpoint",
                  screen
                )
                options.accepted(
                  screen.defer(() =>
                    endpointId === null
                      ? screen.t("imageUnderstandingDisabled")
                      : screen.t("imageUnderstandingModelSelected")
                  ),
                  false
                )
              }
              await options.refreshCanonical()
            })
          })
      })
    },
    close,
    isOpen: () => overlay !== undefined
  }

  function showConversationPicker(): TuiConversationPicker {
    const home = options.home()
    const selection = home?.state.selection
    const selectedSession = selectedSessionId(home?.state)
    const selectedTeam = teamConversationIdFromSelection(selection)
    const sessions = home?.assistant.sessions.recent ?? []
    const items: SelectItem[] = [
      {
        value: NEW_CONVERSATION,
        get label() {
          return screen.t("newConversation")
        },
        get description() {
          return screen.t("startWithAnEmptyComposer")
        }
      },
      ...sessions.map((session) => ({
        value: `session:${session.sessionId}`,
        get label() {
          return `${session.sessionId === selectedSession ? "* " : ""}${session.title ?? screen.t("untitledConversation")}`
        },
        get description() {
          return `${screenStatus(session.status, screen)} · ${screenStatus(session.kind, screen)}`
        }
      })),
      {
        value: NEW_GROUP,
        get label() {
          return screen.t("newGroup")
        },
        get description() {
          return screen.t("coordinateOrDiscussWithAgents")
        }
      }
    ]
    const sessionOffset = 1
    const currentIndex = selectedSession === undefined
      ? selectedTeam === undefined
        ? 0
        : sessionOffset + sessions.length
      : Math.max(0, sessionOffset + sessions.findIndex((session) => session.sessionId === selectedSession))
    const selectedValue = selectedSession === undefined
      ? selectedTeam === undefined ? NEW_CONVERSATION : `team:${selectedTeam}`
      : `session:${selectedSession}`
    const picker = new TuiConversationPicker(
      items,
      currentIndex,
      selectedValue,
      options.theme,
      (item) => {
        close()
        if (item.value === NEW_GROUP) {
          options.openNewGroup()
          return
        }
        void options.perform(async () => {
          if (item.value === NEW_CONVERSATION) {
            expectSurfaceValue(await options.client.startNewConversation(), "startNewConversation",
              screen
            )
            options.accepted(screen.message("newConversationReady"), true)
          } else if (item.value.startsWith("team:")) {
            expectSurfaceValue(
              await options.client.selectTeamConversation({ conversationId: item.value.slice("team:".length) }),
              "selectTeamConversation",
              screen
            )
            options.accepted(screen.message("groupSelected"), true)
          } else {
            expectSurfaceValue(
              await options.client.selectSession({ sessionId: item.value.slice("session:".length) }),
              "selectSession",
              screen
            )
            options.accepted(screen.message("conversationSelected"), true)
          }
          await options.refreshCanonical()
        })
      },
      close,
      screen
    )
    conversationPicker = picker
    overlay = options.tui.showOverlay(picker, {
      width: "80%",
      minWidth: 36,
      maxHeight: "70%",
      margin: 1
    })
    return picker
  }

  function isPickerOpen(picker: TuiConversationPicker): boolean {
    return overlay !== undefined && conversationPicker === picker
  }

  function showPicker(
    title: string | (() => string),
    items: readonly SelectItem[],
    selectedIndex: number,
    onSelect: (item: SelectItem) => void
  ): void {
    overlay = options.tui.showOverlay(
      new TuiSelectOverlay(title, items, {
        selectedIndex,
        theme: options.theme,
        onSelect,
        onCancel: close
      }, screen),
      { width: "80%", minWidth: 36, maxHeight: "70%", margin: 1 }
    )
  }

  function close(): void {
    overlay?.hide()
    overlay = undefined
    conversationPicker = undefined
  }
}

class TuiConversationPicker implements Component {
  private list: SelectList
  private readonly baseItems: readonly SelectItem[]
  private userMoved = false

  constructor(
    items: readonly SelectItem[],
    selectedIndex: number,
    private readonly selectedValue: string,
    private readonly theme: SelectListTheme,
    private readonly onSelect: (item: SelectItem) => void,
    private readonly onCancel: () => void,
    private readonly screen: ScreenLocalization = createScreenLocalization()
  ) {
    this.baseItems = items
    this.list = this.createList(items, selectedIndex)
  }

  setTeams(
    teams: readonly TeamConversationSummary[]): void {
    const owner = this
    const existing = this.list.getSelectedItem()?.value
    const items = [
      ...this.baseItems,
      ...teams.map((team) => ({
        value: `team:${team.conversationId}`,
        get label() {
          return `${owner.selectedValue === `team:${team.conversationId}` ? "* " : ""}${team.title}`
        },
        get description() {
          return owner.screen.t("groupLabel", {
            p0: screenStatus(team.mode, owner.screen),
            p1: team.activeRound ? owner.screen.t("roundInProgress") : ""
          })
        }
      }))
    ]
    const targetValue = this.userMoved ? existing : this.selectedValue
    const selectedIndex = Math.max(0, items.findIndex((item) => item.value === targetValue))
    this.list = this.createList(items, selectedIndex)
  }

  invalidate(): void {
    this.list.invalidate()
  }

  render(width: number): string[] {
    const safeWidth = Math.max(24, width)
    return [
      terminalSingleLineText(this.screen.t("conversations"), {
        maxWidth: safeWidth,
        fallback: ""
      }),
      "",
      ...this.list.render(safeWidth),
      "",
      terminalSingleLineText(
        this.screen.t("upDownChooseEnterConfirmEscCancel"),
        { maxWidth: safeWidth, fallback: "" }
      )
    ]
  }

  handleInput(data: string): void {
    this.list.handleInput(data)
  }

  private createList(items: readonly SelectItem[], selectedIndex: number): SelectList {
    const list = createTerminalSafeSelectList(
      items, 8, this.theme,
      this.onSelect,
      this.screen
    )
    list.setSelectedIndex(selectedIndex)
    list.onSelect = this.onSelect
    list.onCancel = this.onCancel
    list.onSelectionChange = () => {
      this.userMoved = true
    }
    return list
  }

}

function expectSurfaceValue<T>(
  result:
    | {
      readonly ok: true
      readonly value: T
    } | {
      readonly ok: false
      readonly error: { readonly message: string }
    },
  command: string,
  screen: ScreenLocalization = createScreenLocalization()
): T {
  if (!result.ok) throw new ScreenMessageError(
    screen.message("failed", { p0: command, p1: result.error.message }),
    screen
  )
  return result.value
}

function errorMessage(error: unknown): ScreenNotice {
  return error instanceof ScreenMessageError
    ? error.notice
    : error instanceof Error ? error.message : String(error)
}
