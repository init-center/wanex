import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice,
  ScreenMessageError
} from "../../i18n/screen.js"
import type {
  OverlayHandle,
  SelectListTheme,
  TUI
} from "@earendil-works/pi-tui"
import type { TuiFullScreenClient } from "../types.js"
import type { AssistantProfile } from "@wanex/assistant/assistants"
import { TuiInputOverlay, TuiSelectOverlay } from "../components.js"
import {
  createTeamIdempotencyKey,
  type TuiTeamDraft
} from "./model.js"

export interface TuiTeamCreation {
  open(): void
  close(): void
  isOpen(): boolean
}

export function createTuiTeamCreation(options: {
  readonly tui: Pick<TUI, "showOverlay">
  readonly selectTheme: SelectListTheme
  readonly client: Pick<TuiFullScreenClient, "createTeamConversation" | "listAssistants">
  readonly canOpen: () => boolean
  readonly perform: (action: () => Promise<void>) => Promise<void>
  readonly refreshCanonical: () => Promise<void>
  readonly accepted: (message: ScreenNotice) => void
  readonly rejected: (message: ScreenNotice) => void
},
  screen: ScreenLocalization = createScreenLocalization()
): TuiTeamCreation {
  let overlay: OverlayHandle | undefined
  let active = false
  let workflow = 0
  let title = ""
  let profiles: readonly AssistantProfile[] = []
  let selected: AssistantProfile[] = []

  return {
    open() {
      if (!options.canOpen() || active) return
      active = true
      selected = []
      const token = ++workflow
      showTitle(token)
    },
    close,
    isOpen: () => active
  }

  function showTitle(token: number): void {
    showOverlay(
      new TuiInputOverlay({
        get title() {
          return screen.t("newGroup")
        },
        get description() {
          return screen.t("giveThisGroupAShortTitle")
        },
        onCancel: close,
        onSubmit(value) {
          const normalized = value.trim()
          if (normalized.length === 0) return screen.message("titleIsRequired")
          if (normalized.length > 200) return screen.message("titleMustBe200CharactersOrFewer")
          title = normalized
          showMode(token)
          return undefined
        }
      }, screen),
      token
    )
  }

  function showMode(token: number): void {
    showOverlay(
      new TuiSelectOverlay(
        () => screen.t("groupMode"), [
        {
          value: "coordinated",
          get label() {
            return screen.t("coordinated")
          },
          get description() {
            return screen.t("oneCoordinatorReturnsThePublicResponse")
          }
        },
        {
          value: "discussion",
          get label() {
            return screen.t("discussion")
          },
          get description() {
            return screen.t("activeAgentsMayRespondToTheGroup")
          }
        }
      ], {
        selectedIndex: 0,
        theme: options.selectTheme,
        onCancel: () => showTitle(token),
        onSelect: (item) => {
          void loadMembers({
            title,
            mode: item.value as TuiTeamDraft["mode"]
          }, token)
        }
      }, screen),
      token
    )
  }

  async function loadMembers(draft: TuiTeamDraft, token: number): Promise<void> {
    hideOverlay()
    await options.perform(async () => {
      try {
        const result = await options.client.listAssistants()
        if (!isCurrent(token)) return
        if (!result.ok) {
          options.rejected(result.error.message)
          showMode(token)
          return
        }
        profiles = result.value.available ? result.value.assistants.filter(profile => !profile.archived) : []
        selected = []
        if (profiles.length < 2) {
          options.rejected(screen.message("atLeastTwoAssistantsRequired"))
          showMode(token)
          return
        }
        showMembers(draft, token)
      } catch (error) {
        if (!isCurrent(token)) return
        options.rejected(errorMessage(error))
        showMode(token)
      }
    })
  }

  function showMembers(draft: TuiTeamDraft, token: number, selectedIndex = 0): void {
    showOverlay(new TuiSelectOverlay(() => screen.t("chooseGroupMembers"), [
      ...profiles.map((profile, index) => ({
        value: `assistant:${index}`,
        label: `${selected.includes(profile) ? "[x]" : "[ ]"} ${profile.name}`,
        description: profile.description
      })),
      { value: "create-group", get label() { return screen.t("createGroup") } }
    ], {
      selectedIndex,
      theme: options.selectTheme,
      onCancel: () => showMode(token),
      onSelect(item) {
        const profile = profiles.find((_, index) => item.value === `assistant:${index}`)
        if (profile !== undefined) {
          if (selected.includes(profile)) selected = selected.filter(candidate => candidate !== profile)
          else if (selected.length < 8) selected = [...selected, profile]
          else options.rejected(screen.message("selectTwoToEightAssistants"))
          showMembers(draft, token, profiles.indexOf(profile))
        } else if (selected.length < 2) {
          options.rejected(screen.message("selectTwoToEightAssistants"))
          showMembers(draft, token, profiles.length)
        } else void create(draft, token)
      }
    }, screen), token)
  }

  async function create(draft: TuiTeamDraft, token: number): Promise<void> {
    hideOverlay()
    await options.perform(async () => {
      try {
        const result = await options.client.createTeamConversation({
          get title() {
            return draft.title
          },
          mode: draft.mode,
          members: selected.map(profile => ({ assistantId: profile.id, expectedRevision: profile.revision })),
          idempotencyKey: createTeamIdempotencyKey("conversation")
        })
        if (!isCurrent(token)) return
        if (!result.ok) {
          options.rejected(result.error.message)
          showMode(token)
          return
        }
        finish(token)
        options.accepted(screen.message("groupCreated"))
        await options.refreshCanonical()
      } catch (error) {
        if (!isCurrent(token)) return
        options.rejected(errorMessage(error))
        showMode(token)
      }
    })
  }

  function showOverlay(component: Parameters<TUI["showOverlay"]>[0], token: number): void {
    if (!isCurrent(token)) return
    hideOverlay()
    overlay = options.tui.showOverlay(component, {
      width: "80%",
      minWidth: 36,
      maxHeight: "70%",
      margin: 1
    })
  }

  function hideOverlay(): void {
    overlay?.hide()
    overlay = undefined
  }

  function finish(token: number): void {
    if (!isCurrent(token)) return
    hideOverlay()
    active = false
    workflow += 1
  }

  function close(): void {
    hideOverlay()
    active = false
    workflow += 1
  }

  function isCurrent(token: number): boolean {
    return active && workflow === token
  }
}

function errorMessage(error: unknown): ScreenNotice {
  return error instanceof ScreenMessageError
    ? error.notice
    : error instanceof Error ? error.message : String(error)
}
