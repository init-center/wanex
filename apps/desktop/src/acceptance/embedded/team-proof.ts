import {
  WANEX_DESKTOP_PROOF_RELAUNCH_HEADING,
  WANEX_DESKTOP_PROOF_RELAUNCH_RESPONSE,
  WANEX_DESKTOP_PROOF_TEAM_MESSAGE,
  WANEX_DESKTOP_PROOF_TEAM_TITLE,
  type WanexDesktopTeamProofResult,
} from "./proof-contract.js"

interface WanexDesktopTeamProofExpected {
  readonly groupTitle: string
  readonly message: string
  readonly agentSessionTitle: string
  readonly response: string
}

export function wanexDesktopTeamProofScript(): string {
  return `(${runWanexDesktopTeamProof.toString()})(${JSON.stringify({
    groupTitle: WANEX_DESKTOP_PROOF_TEAM_TITLE,
    message: WANEX_DESKTOP_PROOF_TEAM_MESSAGE,
    agentSessionTitle: WANEX_DESKTOP_PROOF_RELAUNCH_HEADING,
    response: WANEX_DESKTOP_PROOF_RELAUNCH_RESPONSE,
  })})`
}

export async function runWanexDesktopTeamProof(
  expected: WanexDesktopTeamProofExpected,
): Promise<WanexDesktopTeamProofResult> {
  const startedAt = performance.now()
  const ready = await waitForDom(() => {
    const surface = document.querySelector("[data-ui-assistant-shell]")
    const newGroup = surface?.querySelector('button[aria-label="New group"]')
    const agentSession = [...(surface?.querySelectorAll(
      "[data-ui-session-select]",
    ) ?? [])].find((candidate) =>
      candidate.textContent?.includes(expected.agentSessionTitle) === true
    )
    if (
      !(surface instanceof HTMLElement) ||
      !(newGroup instanceof HTMLButtonElement) ||
      !(agentSession instanceof HTMLButtonElement) ||
      surface.querySelector('[data-ui-provider-state="ready"]') === null
    ) return undefined
    return { surface, newGroup }
  }, 10_000, "assistant_ready")
  const journeyPreparation = performance.now() - startedAt

  const settings = ready.surface.querySelector<HTMLButtonElement>('button[aria-label="Open settings"]')
  if (!settings) throw new Error("Desktop Team proof Settings is unavailable")
  settings.click()
  const assistantsNav = await waitForDom(() => document.querySelector<HTMLButtonElement>('[data-ui-settings-nav="assistants"]') ?? undefined, 5_000, "assistant_settings")
  assistantsNav.click()
  for (const name of [expected.agentSessionTitle, "Independent reviewer"]) {
    const create = await waitForDom(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-ui-action="new-assistant"]')
      return button && !button.disabled ? button : undefined
    }, 5_000, "new_assistant")
    create.click()
    const editor = await waitForDom(() => {
      const input = document.querySelector<HTMLInputElement>('input[name="assistantName"]')
      const save = document.querySelector<HTMLButtonElement>('[data-ui-action="save-assistant"]')
      return input && save ? {input, save} : undefined
    }, 5_000, "assistant_editor")
    setControlValue(editor.input, name)
    await waitForDom(() => !editor.save.disabled ? true : undefined, 5_000, "assistant_save_ready")
    editor.save.click()
    await waitForDom(() =>
      document.querySelector('input[name="assistantName"]') === null &&
      document.querySelector('[data-ui-assistant-settings]')?.getAttribute("aria-busy") !== "true" &&
      document.querySelector('[data-ui-assistant-list]')?.textContent?.includes(name) === true
        ? true
        : undefined
    , 5_000, "assistant_saved")
  }
  document.querySelector<HTMLButtonElement>('[data-ui-action="close-settings"]')?.click()
  const newGroup = await waitForDom(() => ready.surface.querySelector<HTMLButtonElement>('button[aria-label="New group"]') ?? undefined, 5_000, "group_action")
  newGroup.click()
  const groupForm = await waitForDom(() => {
    const dialog = document.querySelector('[data-ui-team-create-dialog]')
    const input = dialog?.querySelector('form label input[data-ui-field]')
    const form = input?.closest("form")
    const create = form?.querySelector('button[type="submit"]')
    const members = [...(dialog?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])]
    return input instanceof HTMLInputElement && form instanceof HTMLFormElement && create instanceof HTMLButtonElement && members.length >= 2
      ? {dialog: dialog!, create, form, input, members} : undefined
  }, 5_000, "group_form")
  const coordinated = [...groupForm.dialog.querySelectorAll<HTMLButtonElement>('[data-ui-team-mode] button[aria-pressed]')].find(button => button.textContent === "Coordinated")
  const discussion = [...groupForm.dialog.querySelectorAll<HTMLButtonElement>('[data-ui-team-mode] button[aria-pressed]')].find(button => button.textContent === "Discussion")
  const coordinatedModeDefault =
    coordinated?.getAttribute("aria-pressed") === "true" &&
    discussion?.getAttribute("aria-pressed") === "false"
  setControlValue(groupForm.input, expected.groupTitle)
  const expectedLead = groupForm.members.find(member => member.closest("label")?.textContent?.includes(expected.agentSessionTitle))
  const reviewer = groupForm.members.find(member => member.closest("label")?.textContent?.includes("Independent reviewer"))
  if (!expectedLead || !reviewer) throw new Error("Expected team member choices missing")
  for (const member of [expectedLead, reviewer]) member.click()
  if (!coordinated) throw new Error("Coordinated mode missing")
  if (coordinated.getAttribute("aria-pressed") !== "true") coordinated.click()
  await waitForDom(() => !groupForm.create.disabled ? true : undefined, 5_000, "group_create_ready")
  groupForm.create.click()

  const groupRow = await waitForDom(() => {
    const row = [...ready.surface.querySelectorAll("[data-ui-team-row]")]
      .find((candidate) => candidate.textContent?.includes(expected.groupTitle))
    return row instanceof HTMLButtonElement && row.getAttribute("aria-current") === "page"
      ? row
      : undefined
  }, 10_000, "group_created")

  const team = await waitForDom(() => {
    const selectedGroup = [...ready.surface.querySelectorAll(
      '[data-ui-team-row][aria-current="page"]',
    )].find((candidate) => candidate.textContent?.includes(expected.groupTitle))
    const main = ready.surface.querySelector("[data-ui-team-main]")
    const timeline = main?.querySelector("[data-ui-team-timeline]")
    const composer = main?.querySelector("[data-ui-team-composer]")
    const textarea = composer?.querySelector('textarea[aria-label="Message the group"]')
    const send = composer?.querySelector('button[aria-label="Send to group"]')
    if (
      !(selectedGroup instanceof HTMLButtonElement) ||
      !(main instanceof HTMLElement) ||
      !(timeline instanceof HTMLElement) ||
      !(composer instanceof HTMLFormElement) ||
      !(textarea instanceof HTMLTextAreaElement) ||
      !(send instanceof HTMLButtonElement)
    ) return undefined
    return { main, timeline, composer, textarea, send }
  }, 10_000, "group_selected")

  const groupTitleVisible = ready.surface.textContent?.includes(expected.groupTitle) === true
  const initialMembersReady = team.textarea.disabled === false &&
    !team.main.textContent?.includes("Add an agent before sending")
  const sessionOnlyComposerAbsent =
    team.main.querySelector("[data-ui-composer]") === null
  const sessionOnlyControlsAbsent = [
    "[data-ui-attachment-input]",
    '[data-ui-action="open-add-menu"]',
    '[data-ui-action="regenerate-conversation"]',
  ].every((selector) => team.main.querySelector(selector) === null)

  const context = await waitForDom(() => {
    const panel = ready.surface.querySelector("[data-ui-team-context]")
    return panel instanceof HTMLElement ? {panel} : undefined
  }, 10_000, "team_context")
  const contextAutoOpened = context.panel.isConnected
  const participant = await waitForDom(() => {
    const matching = [...context.panel.querySelectorAll('[data-ui-team-participant-state="active"]')].filter(row => row.textContent?.includes(expected.agentSessionTitle))
    return matching.length === 1 ? {row: matching[0]!, count: matching.length} : undefined
  }, 10_000, "initial_members")
  const initialCoordinatorAssigned = context.panel.querySelector('[data-ui-team-coordinator="true"]')?.textContent?.includes(expected.agentSessionTitle) === true
  const coordinatorState = await waitForDom(() => {
    const status = context.panel.querySelector("[data-ui-team-coordinator]")
    const row = context.panel.querySelector(
      '[data-ui-team-participant-state="active"][data-ui-team-coordinator="true"]',
    )
    if (
      !(status instanceof HTMLElement) ||
      !(row instanceof HTMLElement) ||
      !status.textContent?.includes(expected.agentSessionTitle) ||
      !row.textContent?.includes(expected.agentSessionTitle)
    ) return undefined
    const trigger = row.querySelector('[data-ui-participant-menu-trigger]')
    return trigger instanceof HTMLButtonElement && !trigger.disabled
      ? { row, trigger }
      : undefined
  }, 10_000, "coordinator_assigned")
  const coordinatorAssigned =
    coordinatorState.row.getAttribute("data-ui-team-coordinator") === "true"
  coordinatorState.trigger.dispatchEvent(new KeyboardEvent("keydown", {
    key: "ArrowDown", bubbles: true, cancelable: true,
  }))
  const coordinatorMenu = await waitForDom(() => {
    const menu = [...document.querySelectorAll('[data-ui-participant-menu][data-open]')]
      .find(candidate => candidate.getAttribute('data-ui-participant-menu') === coordinatorState.trigger.getAttribute('data-ui-participant-menu-trigger'))
    if (!(menu instanceof HTMLElement)) return undefined
    const mute = [...menu.querySelectorAll('[role="menuitem"]')].find(item => item.textContent?.startsWith("Mute member"))
    const remove = [...menu.querySelectorAll('[role="menuitem"]')].find(item => item.textContent?.startsWith("Remove member"))
    return mute instanceof HTMLElement && remove instanceof HTMLElement &&
      [mute, remove].every(item => item.getAttribute("aria-disabled") === "true" && item.textContent?.includes("Assign another coordinator first."))
      ? { menu, mute, remove } : undefined
  }, 10_000, "coordinator_member_guards")
  const coordinatorMemberGuards =
    coordinatorMenu.mute.getAttribute("aria-disabled") === "true" &&
    coordinatorMenu.remove.getAttribute("aria-disabled") === "true"
  coordinatorMenu.menu.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Escape", bubbles: true, cancelable: true,
  }))
  await waitForDom(() => document.querySelector('[data-ui-participant-menu][data-open]') === null ? true : undefined, 5_000, "coordinator_menu_closed")

  const readyComposer = await waitForDom(
    () => {
      const main = ready.surface.querySelector("[data-ui-team-main]")
      const composer = main?.querySelector("[data-ui-team-composer]")
      const textarea = composer?.querySelector(
        'textarea[aria-label="Message the group"]',
      )
      const send = composer?.querySelector(
        'button[aria-label="Send to group"]',
      )
      return main instanceof HTMLElement &&
          composer instanceof HTMLFormElement &&
          textarea instanceof HTMLTextAreaElement &&
          send instanceof HTMLButtonElement &&
          !textarea.disabled &&
          teamComposerDiagnostic() === "draft_required"
        ? { main, composer, textarea, send }
        : undefined
    },
    10_000,
    "team_composer_ready",
    teamComposerDiagnostic,
  )
  let activeRoundObserved = hasActiveRound(readyComposer.main)
  const activeObserver = new MutationObserver(() => {
    if (hasActiveRound(readyComposer.main)) activeRoundObserved = true
  })
  activeObserver.observe(readyComposer.main, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "data-ui-team-round-status",
      "data-ui-team-delivery-status",
    ],
  })

  setControlValue(readyComposer.textarea, expected.message)
  await waitForDom(
    () => !readyComposer.send.disabled ? true : undefined,
    5_000,
    "team_draft",
  )
  const submittedAt = performance.now()
  readyComposer.send.click()
  let terminal
  try {
    terminal = await waitForDom(() => terminalTeamEvidence(
      readyComposer.main,
      expected.message,
      expected.agentSessionTitle,
      expected.response,
    ), 20_000, "team_terminal")
  } finally {
    activeObserver.disconnect()
  }
  const settledAt = performance.now()
  const teamTimelineVisible =
    readyComposer.main.querySelector("[data-ui-team-timeline]") !== null
  const teamComposerVisible = readyComposer.composer.isConnected

  const teamText = `${readyComposer.main.textContent ?? ""}\n${context.panel.textContent ?? ""}`
  const teamMarkup = `${readyComposer.main.outerHTML}\n${context.panel.outerHTML}`
  const internalIdentityEvidenceHidden =
    !/(agentSessionId|sessionId|operationId|participantId|roundId|deliveryId|leaseId|bindingId|secretRef)/i
      .test(teamText) &&
    !/(data-ui-(?:agent-session|operation|participant|round|delivery|lease|binding)-id)/i
      .test(teamMarkup)
  const hostPathEvidenceHidden =
    !/(system-service|(?:^|\s)\/var\/|[A-Za-z]:\\|\.sqlite\b|Bearer\s+)/i
      .test(teamText)
  const providerEvidenceRedacted =
    !document.documentElement.innerHTML.includes("secretRef") &&
    [...document.querySelectorAll('input[type="password"]')].every((input) =>
      !(input instanceof HTMLInputElement) || input.value.length === 0
    )

  const originalSession = [...ready.surface.querySelectorAll(
    "[data-ui-session-select]",
  )].find((candidate) =>
    candidate.textContent?.includes(expected.agentSessionTitle) === true
  )
  if (!(originalSession instanceof HTMLButtonElement)) {
    throw new Error("Desktop Team proof original session is unavailable")
  }
  originalSession.click()
  const originalSessionRestored = await waitForDom(() => {
    const selected = [...ready.surface.querySelectorAll(
      '[data-ui-session-select][aria-current="true"]',
    )].find((candidate) =>
      candidate.textContent?.includes(expected.agentSessionTitle) === true
    )
    return selected !== undefined &&
        ready.surface.querySelector("[data-ui-composer]") !== null
      ? true
      : undefined
  }, 10_000, "session_restore")

  const result = {
    ok: false,
    step: "relaunch-team" as const,
    providerReady: true,
    providerEvidenceRedacted,
    existingAgentSessionAvailable: true,
    groupCreated: true,
    groupSelected: true,
    groupTitleVisible,
    coordinatedModeDefault,
    initialMembersReady,
    initialCoordinatorAssigned,
    coordinatorAssigned,
    coordinatorMemberGuards,
    contextAutoOpened,
    teamTimelineVisible,
    teamComposerVisible,
    contextVisible: true,
    participantAdded: true,
    participantCount: participant.count,
    participantNameVisible:
      participant.row.textContent?.includes(expected.agentSessionTitle) === true,
    roundSubmitted: terminal.userMessageVisible,
    activeRoundObserved,
    automaticTerminalRefresh: terminal.roundCompleted && terminal.deliveryReplied,
    roundCompleted: terminal.roundCompleted,
    deliveryReplied: terminal.deliveryReplied,
    singleCoordinatorDelivery: terminal.singleCoordinatorDelivery,
    publicAgentReplyVisible: terminal.publicAgentReplyVisible,
    singlePublicCoordinatorReply: terminal.singlePublicCoordinatorReply,
    sessionOnlyComposerAbsent,
    sessionOnlyControlsAbsent,
    internalIdentityEvidenceHidden,
    hostPathEvidenceHidden,
    originalSessionRestored,
    timingsMs: {
      journeyPreparation,
      conversationSettlement: settledAt - submittedAt,
      rendererPostSettlement: performance.now() - settledAt,
    },
  }
  return {
    ...result,
    ok: Object.entries(result).every(([key, value]) =>
      key === "ok" ||
      key === "step" ||
      key === "participantCount" ||
      key === "timingsMs" ||
      value === true
    ) && result.participantCount === 1,
  }

  function terminalTeamEvidence(
    main: Element,
    message: string,
    agentName: string,
    response: string,
  ): {
    readonly userMessageVisible: boolean
    readonly roundCompleted: boolean
    readonly deliveryReplied: boolean
    readonly singleCoordinatorDelivery: boolean
    readonly publicAgentReplyVisible: boolean
    readonly singlePublicCoordinatorReply: boolean
  } | undefined {
    const messages = [...main.querySelectorAll("[data-ui-team-message]")]
    const repliedDeliveries = [...main.querySelectorAll(
      '[data-ui-team-delivery-status="replied"]',
    )]
    const publicCoordinatorReplies = messages.filter((row) =>
      row.textContent?.includes(agentName) === true &&
      row.textContent?.includes(response) === true
    )
    const value = {
      userMessageVisible: messages.some((row) => row.textContent?.includes(message)),
      roundCompleted:
        main.querySelector('[data-ui-team-round-status="completed"]') !== null,
      deliveryReplied: repliedDeliveries.length > 0,
      singleCoordinatorDelivery: repliedDeliveries.length === 1,
      publicAgentReplyVisible: publicCoordinatorReplies.length > 0,
      singlePublicCoordinatorReply: publicCoordinatorReplies.length === 1,
    }
    return Object.values(value).every(Boolean) ? value : undefined
  }

  function hasActiveRound(main: Element): boolean {
    return main.querySelector('[data-ui-team-round-status="running"]') !== null ||
      main.querySelector(
        '[data-ui-team-delivery-status="waiting"], [data-ui-team-delivery-status="responding"]',
      ) !== null
  }

  function teamComposerDiagnostic(): string {
    const main = ready.surface.querySelector("[data-ui-team-main]")
    const text = main?.textContent ?? ""
    if (text.includes("Add an agent before sending")) return "zero_agents"
    if (text.includes("Choose a coordinator before sending")) {
      return "coordinator_required"
    }
    if (text.includes("Draft the next message while this round runs")) {
      return "active_round"
    }
    if (text.includes("Connect a model in Settings to send")) {
      return "provider_blocked"
    }
    if (text.includes("This group is closed")) return "group_closed"
    const textarea = main?.querySelector('textarea[aria-label="Message the group"]')
    const send = main?.querySelector('button[aria-label="Send to group"]')
    return textarea instanceof HTMLTextAreaElement &&
        send instanceof HTMLButtonElement
      ? send.disabled && !textarea.disabled && textarea.value.trim().length === 0
        ? "draft_required"
        : send.disabled ? "disabled_unknown" : "ready"
      : "composer_missing"
  }

  function setControlValue(
    control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
    value: string,
  ): void {
    const prototype = control instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : control instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set
    setter?.call(control, value)
    control.dispatchEvent(new Event("input", { bubbles: true }))
    control.dispatchEvent(new Event("change", { bubbles: true }))
  }

  async function waitForDom<T>(
    read: () => T | undefined,
    timeoutMs: number,
    stage: string,
    diagnostic?: () => string,
  ): Promise<T> {
    const initial = read()
    if (initial !== undefined) return initial
    return await new Promise<T>((resolve, reject) => {
      let settled = false
      const observer = new MutationObserver(() => finish(read()))
      const timeout = window.setTimeout(() => {
        finish(read())
        if (!settled) {
          settled = true
          observer.disconnect()
          reject(new Error(
            `Desktop Team proof timed out during ${stage}:${diagnostic?.() ?? "unavailable"}`,
          ))
        }
      }, timeoutMs)
      const finish = (value: T | undefined): void => {
        if (settled || value === undefined) return
        settled = true
        window.clearTimeout(timeout)
        observer.disconnect()
        resolve(value)
      }
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
      })
      queueMicrotask(() => finish(read()))
    })
  }
}
