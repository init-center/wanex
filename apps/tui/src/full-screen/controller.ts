import { createScreenLocalization, ScreenMessageError } from "../i18n/screen.js"
import { screenConversationActionMessage } from "./activity.js"
import {
  Editor,
  HStack,
  ProcessTerminal,
  ScrollView,
  TuiAltScreen,
  VStack,
  type TUI,
  matchesKey
} from "@earendil-works/pi-tui"
import type {
  ConversationOperationReadModel,
  LanguagePreference
} from "@wanex/assistant"
import type { SurfaceEvent } from "@wanex/assistant/surface"
import {
  stopTuiConversation,
  submitTuiConversationText,
  type TuiComposerMode
} from "../application/conversation-actions.js"
import { TuiSelectOverlay } from "./components.js"
import {
  createTuiAutocompleteProvider,
  matchTuiSlashCommand,
  type TuiSlashCommandId
} from "./slash-commands"
import {
  TuiAttachmentBar,
  TuiContextSidebar,
  TuiFooterBar,
  TuiHeaderBar,
  TuiTranscriptView
} from "./transcript"
import { switchTuiComposerMode } from "./composer-mode.js"
import {
  createTuiConversationControlManager,
  type TuiConversationControlManager
} from "./conversation-control.js"
import { readTuiFullScreenCanonical } from "./canonical.js"
import {
  createTuiCommandPalette,
  type TuiCommandPalette
} from "./command-palette.js"
import {
  createTuiAttachmentManager,
  type TuiAttachmentManager
} from "./attachments.js"
import {
  createTuiNavigation,
  type TuiNavigation
} from "./team/navigation.js"
import {
  createTuiTeamCreation,
  type TuiTeamCreation
} from "./team/creation.js"
import {
  createTuiTeamDetails,
  type TuiTeamDetails
} from "./team/details.js"
import {
  submitTuiTeamText,
  teamComposerAvailability
} from "./team/composer.js"
import {
  createTuiPlan,
  type TuiPlan
} from "./plan.js"
import {
  createTuiGoal,
  type TuiGoal
} from "./goal.js"
import {
  createTuiSideQuery,
  type TuiSideQuery
} from "./side-query.js"
import { projectTuiFullScreen } from "./projection.js"
import {
  createTuiFullScreenState,
  snapshotTuiFullScreenState
} from "./state.js"
import { createTuiStartupEventBuffer } from "./surface-event-buffer.js"
import { terminalBracketedPasteInput } from "./terminal-text.js"
import { safeErrorMessage } from "./error.js"
import { drainFullScreenWork } from "./lifecycle.js"
import {
  sessionIdFromSelection,
  teamConversationIdFromSelection
} from "../selection.js"
import {
  getTuiTheme,
  getTuiThemeMode,
  toggleTuiThemeMode,
  tuiEditorTheme as editorTheme,
  tuiSelectListTheme as selectListTheme
} from "./theme.js"
import type {
  TuiFullScreenExitReason,
  TuiFullScreenHandle,
  TuiFullScreenOptions
} from "./types.js"

export function createTuiFullScreen(
  options: TuiFullScreenOptions
): TuiFullScreenHandle {
  const screen = createScreenLocalization(
    options.language,
    options.clientLanguages
  )
  let languageOverride = options.language
  let displayLanguagePreference = options.language
  let languageOverlay: ReturnType<TUI["showOverlay"]> | undefined
  let languageTail = Promise.resolve()
  let preferenceGeneration = 0
  let lastPreferenceSequence: number | undefined
  let refreshGeneration = 0
  let appliedRefreshGeneration = 0
  const terminal = options.terminal ?? new ProcessTerminal()
  const workspaceDir = process.cwd()
  let sidebarOpen = true
  const tui = new TuiAltScreen(terminal, true, undefined, {
    wheelScrollLines: "auto",
    mouse: true,
    scrollToEndIndicator: () =>
      getTuiTheme().pill(
        screen.locale === "zh-CN"
          ? " ↓ 跳转到最新消息 "
          : " ↓ Jump to latest "
      )
  })
  const editor = new Editor(tui, editorTheme, { paddingX: 1 })
  editor.setAutocompleteProvider(
    createTuiAutocompleteProvider(
      workspaceDir,
      () => screen.locale === "zh-CN"
    )
  )
  const headerBar = new TuiHeaderBar(workspaceDir, screen)
  const transcriptView = new TuiTranscriptView(workspaceDir, screen)
  const transcriptScroll = new ScrollView(transcriptView, {
    follow: "end",
    primary: true,
    scrollbar: "auto",
    scrollbarTrackStyle: (text) => getTuiTheme().dim(text),
    scrollbarThumbStyle: (text) => getTuiTheme().accent(text)
  })
  const sidebar = new TuiContextSidebar(workspaceDir, screen)
  const sidebarScroll = new ScrollView(sidebar, {
    scrollbar: "hidden"
  })
  const attachmentBar = new TuiAttachmentBar()
  const footerBar = new TuiFooterBar()
  const mainBody = new HStack([
    { component: transcriptScroll, grow: 1, shrink: 1, minSize: 20 },
    {
      component: sidebarScroll,
      basis: 30,
      shrink: 0,
      visible: (viewport) => sidebarOpen && viewport.width >= 100
    }
  ])
  const layoutRoot = new VStack([
    { component: headerBar, shrink: 0 },
    { component: mainBody, grow: 1, shrink: 1, minSize: 1 },
    { component: attachmentBar, shrink: 0 },
    { component: editor, shrink: 0 },
    { component: footerBar, shrink: 0 }
  ])
  const state = createTuiFullScreenState()
  let unsubscribe: (() => void) | undefined
  let inputUnsubscribe: (() => void) | undefined
  let refreshTail = Promise.resolve()
  let canonicalRefreshQueued = false
  let actionTail = Promise.resolve()
  let stopTask: Promise<void> | undefined
  let canonicalReady = false
  const startupEvents = createTuiStartupEventBuffer()
  let stopReason: TuiFullScreenExitReason = "quit"
  let resolveStopped!: (reason: TuiFullScreenExitReason) => void
  const stopped = new Promise<TuiFullScreenExitReason>((resolve) => {
    resolveStopped = resolve
  })
  let commandPalette: TuiCommandPalette | undefined
  let attachmentManager: TuiAttachmentManager | undefined
  let plan: TuiPlan | undefined
  let goal: TuiGoal | undefined
  let sideQuery: TuiSideQuery | undefined
  let conversationControl: TuiConversationControlManager | undefined
  let navigation: TuiNavigation | undefined
  let teamCreation: TuiTeamCreation | undefined
  let teamDetails: TuiTeamDetails | undefined

  interface ManagedOverlay {
    isOpen(): boolean
    close(): void
  }

  function managedOverlays(): readonly (ManagedOverlay | undefined)[] {
    return [
      conversationControl,
      navigation,
      teamCreation,
      teamDetails,
      commandPalette,
      attachmentManager,
      plan,
      goal,
      sideQuery
    ]
  }

  function isAnyOverlayOpen(except?: ManagedOverlay): boolean {
    return managedOverlays().some(
      (overlay) => overlay !== undefined && overlay !== except && overlay.isOpen()
    )
  }

  function closeAllOverlays(except?: ManagedOverlay): void {
    for (const overlay of managedOverlays()) {
      if (overlay !== undefined && overlay !== except) overlay.close()
    }
  }

  function canOpenOverlay(
    self: () => ManagedOverlay | undefined,
    extra: () => boolean = () => true
  ): boolean {
    return !state.stopped && !state.busy && extra() && !isAnyOverlayOpen(self())
  }

  const isSessionSelection = () => currentSelection()?.kind !== "team"
  const isTeamSelection = () => currentSelection()?.kind === "team"

  teamCreation = createTuiTeamCreation({
    tui,
    selectTheme: selectListTheme,
    client: options.client,
    canOpen: () => canOpenOverlay(() => teamCreation),
    perform,
    refreshCanonical,
    accepted(message) {
      state.statusMessage = message
      state.errorMessage = undefined
      render()
    },
    rejected(message) {
      state.errorMessage = message
      render()
    }
  }, screen)
  teamDetails = createTuiTeamDetails({
    tui,
    theme: selectListTheme,
    client: options.client,
    canOpen: () => canOpenOverlay(() => teamDetails, isTeamSelection),
    page: () => state.team,
    conversationId: () => teamConversationIdFromSelection(currentSelection()),
    perform,
    refreshCanonical,
    accepted(message) {
      state.statusMessage = message
      state.errorMessage = undefined
      render()
    },
    rejected(message) {
      state.errorMessage = message
      render()
    }
  }, screen)
  navigation = createTuiNavigation({
    tui,
    theme: selectListTheme,
    client: options.client,
    canOpen: () => canOpenOverlay(() => navigation),
    home: () => state.home,
    perform,
    refreshCanonical,
    openNewGroup: () => teamCreation?.open(),
    accepted(message, clearTransient) {
      state.statusMessage = message
      if (clearTransient) state.transientAssistantText = undefined
    },
    rejected(message) {
      state.errorMessage = message
      render()
    }
  }, screen)
  commandPalette = createTuiCommandPalette({
    tui,
    theme: selectListTheme,
    client: options.client,
    canOpen: () => canOpenOverlay(() => commandPalette),
    perform,
    refreshCanonical,
    accepted(message) {
      state.statusMessage = message
      state.errorMessage = undefined
    },
    rejected(message) {
      state.errorMessage = message
    }
  }, screen)
  attachmentManager = createTuiAttachmentManager({
    tui,
    theme: selectListTheme,
    client: options.client,
    ...(options.attachmentHost === undefined
      ? {}
      : { host: options.attachmentHost }),
    canOpen: () => canOpenOverlay(() => attachmentManager, isSessionSelection),
    sessionId: currentSessionId,
    attachments: () => state.attachments,
    perform,
    refreshCanonical,
    accepted(message) {
      state.statusMessage = message
      state.errorMessage = undefined
    },
    rejected(message) {
      state.errorMessage = message
    }
  }, screen)
  plan = createTuiPlan({
    tui,
    terminalRows: () => terminal.rows,
    editorTheme,
    theme: selectListTheme,
    client: options.client,
    canOpen: () => canOpenOverlay(() => plan, isSessionSelection),
    sessionId: currentSessionId,
    perform,
    refreshCanonical,
    adoptOperation(result) {
      if (result?.kind === "assistant.conversation-operation.found") {
        adoptOperation(result.operation)
      }
    },
    accepted(message) {
      state.statusMessage = message
      state.errorMessage = undefined
    },
    rejected(message) {
      state.errorMessage = message
    }
  }, screen)
  goal = createTuiGoal({
    tui,
    terminalRows: () => terminal.rows,
    editorTheme,
    selectTheme: selectListTheme,
    client: options.client,
    canOpen: () => canOpenOverlay(() => goal, isSessionSelection),
    sessionId: currentSessionId,
    perform,
    refreshCanonical,
    accepted(message) {
      state.statusMessage = message
      state.errorMessage = undefined
    },
    rejected(message) {
      state.errorMessage = message
      render()
    }
  }, screen)
  sideQuery = createTuiSideQuery({
    tui,
    terminalRows: () => terminal.rows,
    editorTheme,
    selectTheme: selectListTheme,
    client: options.client,
    canOpen: () => canOpenOverlay(() => sideQuery, isSessionSelection),
    sessionId: currentSessionId,
    perform,
    accepted(message) {
      state.statusMessage = message
      state.errorMessage = undefined
    },
    rejected(message) {
      state.errorMessage = message
      render()
    }
  }, screen)
  conversationControl = createTuiConversationControlManager({
    tui,
    editor,
    terminalRows: () => terminal.rows,
    editorTheme,
    selectTheme: selectListTheme,
    client: options.client,
    stopped: () => state.stopped,
    preempt() {
      closeAllOverlays(conversationControl)
    },
    perform,
    adoptOperation,
    refreshCanonical,
    accepted(message) {
      state.statusMessage = message
    },
    rejected(message) {
      state.errorMessage = message
    }
  }, screen)

  editor.onChange = (draft) => {
    state.draft = draft
  }
  editor.onSubmit = (text) => {
    const draft = text.trim()
    const slashCommand = matchTuiSlashCommand(draft)
    if (slashCommand !== undefined) {
      editor.setText("")
      state.draft = ""
      executeSlashCommand(slashCommand)
      return
    }
    const hasAttachments = (state.attachments?.attachments.length ?? 0) > 0
    if (draft.length === 0 && !hasAttachments) return
    if (currentSelection()?.kind === "team") {
      if (draft.length === 0) {
        state.errorMessage = screen.message("groupMessagesRequireText")
        render()
        return
      }
      if (hasAttachments) {
        state.errorMessage = screen.message(
          "attachmentsAreAvailableInConversationsNotGroups"
        )
        render()
        return
      }
      const team = state.team
      const providerCanRun = state.home?.providerReadiness.canRun === true
      const availability = teamComposerAvailability(
        { page: team, providerCanRun }, screen)
      if (!availability.canSubmit || state.team === undefined) {
        state.errorMessage = screen.defer(
          () =>
            teamComposerAvailability({ page: team, providerCanRun }, screen)
              .message
        )
        render()
        return
      }
      state.draft = draft
      void perform(async () => {
        const result = await submitTuiTeamText({
          client: options.client,
          page: state.team!,
          text: draft
        }, screen)
        if (!result.accepted) {
          editor.setText(draft)
          state.draft = draft
          state.errorMessage = result.message
        } else {
          editor.addToHistory(draft)
          state.draft = ""
          state.errorMessage = undefined
          state.statusMessage = screen.message("groupMessageAccepted")
        }
        await refreshCanonical()
      })
      return
    }
    const sessionId = currentSessionId()
    state.draft = draft
    void perform(async () => {
      const result = await submitTuiConversationText(
        {
          client: options.client,
          ...(sessionId === undefined
            ? {}
            : { sessionId }),
          ...(state.operation === undefined
            ? {}
            : { operation: state.operation }),
          hasAttachments
        },
        state.mode,
        draft
      )
      if (!result.accepted) {
        editor.setText(draft)
        state.draft = draft
        state.errorMessage = screen.defer(
          () => screenConversationActionMessage(result, screen) ?? screen.t("assistantRejectedTheMessage")
        )
      } else {
        if (draft.length > 0) editor.addToHistory(draft)
        state.draft = ""
        state.errorMessage = undefined
        state.statusMessage = screen.message(
          state.mode === "queue"
            ? "followUpQueued"
            : state.mode === "guide"
              ? "guidanceAccepted"
              : "messageAccepted"
        )
        state.mode = "submit"
        adoptOperation(result.operation)
      }
      await refreshCanonical()
    })
  }

  const handle: TuiFullScreenHandle = {
    terminal,
    state: () => snapshotTuiFullScreenState(state, screen),
    async start() {
      if (state.started && !state.stopped) return
      if (state.stopped) {
        throw new ScreenMessageError(
          screen.message("aStoppedFullScreenTUIHandleCannotRestart"),
          screen
        )
      }
      state.started = true
      tui.setLayoutRoot(layoutRoot)
      tui.setFocus(editor)
      inputUnsubscribe = tui.addInputListener(handleGlobalInput)
      unsubscribe = options.client.subscribeSurfaceEvents(handleSurfaceEvent)
      terminal.setTitle("Wanex")
      tui.start()
      try {
        await refreshCanonical()
        canonicalReady = true
        const buffered = startupEvents.drain()
        if (buffered.gap) {
          await refreshCanonical()
        } else {
          for (const event of buffered.events) {
            handleSurfaceEvent(event)
          }
          await refreshTail
        }
        render()
      } catch (error) {
        await handle.stop()
        throw error
      }
    },
    async stop(reason = "quit") {
      if (stopTask === undefined) {
        stopReason = reason
        stopTask = (async () => {
          state.stopped = true
          languageOverlay?.hide()
          languageOverlay = undefined
          unsubscribe?.()
          unsubscribe = undefined
          inputUnsubscribe?.()
          inputUnsubscribe = undefined
          closeAllOverlays()
          try {
            await terminal.drainInput(250, 25)
          } finally {
            try {
              tui.stop()
            } finally {
              await drainFullScreenWork([actionTail, refreshTail, languageTail])
              resolveStopped(stopReason)
            }
          }
        })()
      }
      await stopTask
    },
    waitUntilStopped: () => stopped,
    async refresh() {
      await refreshCanonical()
    },
    setLanguage(language) {
      languageTail = languageTail.then(() => saveLanguage(language))
      return languageTail
    }
  }
  return handle

  function handleGlobalInput(
    data: string
  ): { consume?: boolean; data?: string } | undefined {
    const safeInput = terminalBracketedPasteInput(data)
    if (safeInput !== data) return { data: safeInput }
    if (matchesKey(data, "ctrl+q")) {
      void handle.stop()
      return { consume: true }
    }
    if (matchesKey(data, "f9")) {
      if (languageOverlay === undefined) openLanguagePicker()
      return { consume: true }
    }
    if (languageOverlay !== undefined) return undefined
    if (isAnyOverlayOpen()) {
      return undefined
    }
    if (matchesKey(data, "ctrl+b")) {
      toggleSidebar()
      return { consume: true }
    }
    if (matchesKey(data, "ctrl+x")) {
      void perform(async () => {
        if (currentSelection()?.kind === "team") {
          state.statusMessage = screen.message(
            "teamOperationControlsAreNotAvailableYet"
          )
          return
        }
        const sessionId = currentSessionId()
        const result = await stopTuiConversation({
          client: options.client,
          ...(sessionId === undefined
            ? {}
            : { sessionId }),
          ...(state.operation === undefined
            ? {}
            : { operation: state.operation })
        })
        state.statusMessage = screen.defer(() =>
          result.accepted
            ? screen.t("stopRequested")
            : (screenConversationActionMessage(result, screen) ?? screen.t("stopIsUnavailable"))
        )
        adoptOperation(result.operation)
        await refreshCanonical()
      })
      return { consume: true }
    }
    if (matchesKey(data, "ctrl+o")) {
      navigation?.openSessionPicker()
      return { consume: true }
    }
    if (matchesKey(data, "ctrl+p")) {
      commandPalette?.open()
      return { consume: true }
    }
    if (matchesKey(data, "f2")) {
      void navigation?.openModelPicker()
      return { consume: true }
    }
    if (matchesKey(data, "f3")) {
      if (currentSelection()?.kind === "team") teamDetails?.open()
      else attachmentManager?.open()
      return { consume: true }
    }
    if (matchesKey(data, "f4")) {
      plan?.open()
      return { consume: true }
    }
    if (matchesKey(data, "f5")) {
      goal?.open()
      return { consume: true }
    }
    if (matchesKey(data, "f6")) {
      sideQuery?.open()
      return { consume: true }
    }
    if (matchesKey(data, "f7")) {
      if (currentSelection()?.kind === "team") teamDetails?.open()
      else conversationControl?.openContextual()
      return { consume: true }
    }
    if (matchesKey(data, "f8")) {
      void handle.stop("provider-management")
      return { consume: true }
    }
    if (matchesKey(data, "ctrl+n")) {
      if (currentSelection()?.kind !== "team") switchMode("queue")
      return { consume: true }
    }
    if (matchesKey(data, "ctrl+g")) {
      if (currentSelection()?.kind !== "team") switchMode("guide")
      return { consume: true }
    }
    return undefined
  }

  function switchMode(mode: Exclude<TuiComposerMode, "submit">): void {
    const result = switchTuiComposerMode({
      current: state.mode,
      requested: mode,
      ...(state.operation === undefined ? {} : { operation: state.operation })
    }, screen)
    state.mode = result.mode
    state.errorMessage = result.errorMessage
    render()
  }

  function handleSurfaceEvent(event: SurfaceEvent): void {
    if (state.stopped) return
    if (!canonicalReady) {
      startupEvents.push(event)
      return
    }
    if (
      state.lastEventSequence !== undefined &&
      event.sequence <= state.lastEventSequence
    ) {
      return
    }
    if (
      state.lastEventSequence !== undefined &&
      event.sequence > state.lastEventSequence + 1
    ) {
      state.lastEventSequence = event.sequence
      state.transientAssistantText = undefined
      scheduleCanonicalRefresh()
      void plan?.reconcileActive().catch((error) => {
        state.errorMessage = safeErrorMessage(error)
        render()
      })
      void goal?.reconcileActive().catch((error) => {
        state.errorMessage = safeErrorMessage(error)
        render()
      })
      void sideQuery?.reconcileActive().catch((error) => {
        state.errorMessage = safeErrorMessage(error)
        render()
      })
      return
    }
    state.lastEventSequence = event.sequence
    if (
      event.command === "updatePreferences" &&
      (event.type === "assistant.surface.command_completed" ||
        event.type === "assistant.surface.state_changed") &&
      event.state !== undefined
    ) {
      preferenceGeneration += 1
      lastPreferenceSequence = event.sequence
      if (state.home !== undefined) {
        state.home = {
          ...state.home,
          state: { ...state.home.state, preferences: event.state.preferences }
        }
      }
      displayLanguagePreference = languageOverride ?? event.state.preferences.language
      screen.setLanguage(displayLanguagePreference)
      render()
      return
    }
    if (
      event.type === "assistant.surface.command_completed" ||
      event.type === "assistant.surface.command_rejected"
    ) {
      return
    }
    if (event.type === "assistant.surface.command-catalog.invalidated") {
      commandPalette?.invalidate()
      scheduleCanonicalRefresh()
      return
    }
    plan?.handleInvalidation(event)
    goal?.handleInvalidation(event)
    sideQuery?.handleInvalidation(event)
    if (event.type === "assistant.surface.side-query.invalidated") {
      return
    }
    if (event.type === "assistant.surface.team.invalidated") {
      const selectedConversationId = teamConversationIdFromSelection(
        currentSelection()
      )
      if (
        selectedConversationId === undefined ||
        (event.team?.conversationId !== undefined &&
          event.team.conversationId !== selectedConversationId)
      ) {
        return
      }
      scheduleCanonicalRefresh()
      return
    }
    if (
      event.conversation?.kind ===
      "assistant.conversation.assistant-part-delta" &&
      event.conversation.partType === "reasoning"
    )
      return
    if (
      event.type === "assistant.surface.conversation.assistant-part-delta" &&
      event.conversation?.kind ===
      "assistant.conversation.assistant-part-delta" &&
      event.conversation.partType === "text" &&
      event.conversation.sessionId === currentSessionId() &&
      event.conversation.operationId === state.operation?.operationId
    ) {
      state.transientAssistantText = `${state.transientAssistantText ?? ""}${event.conversation.text}`
      render()
      return
    }
    scheduleCanonicalRefresh()
  }

  function scheduleCanonicalRefresh(): void {
    if (canonicalRefreshQueued) return
    canonicalRefreshQueued = true
    refreshTail = refreshTail
      .then(async () => {
        canonicalRefreshQueued = false
        await refreshCanonical()
      })
      .catch((error) => {
        canonicalRefreshQueued = false
        state.errorMessage = safeErrorMessage(error)
        render()
      })
  }

  async function refreshCanonical(): Promise<void> {
    const readGeneration = ++refreshGeneration
    const readPreferenceGeneration = preferenceGeneration
    const canonical = await readTuiFullScreenCanonical({
      client: options.client
    }, screen)
    if (readGeneration < appliedRefreshGeneration) return
    appliedRefreshGeneration = readGeneration
    const acceptPreferences = readPreferenceGeneration === preferenceGeneration
    const currentPreferences = state.home?.state.preferences
    // A completed preference write owns display state over an older in-flight read.
    state.home =
      !acceptPreferences && currentPreferences !== undefined
        ? {
          ...canonical.home,
          state: { ...canonical.home.state, preferences: currentPreferences }
        }
        : canonical.home
    if (acceptPreferences) {
      displayLanguagePreference =
        languageOverride ?? canonical.home.state.preferences.language
      screen.setLanguage(displayLanguagePreference)
    }
    teamDetails?.resetSelection(teamConversationIdFromSelection(canonical.home.state.selection))
    const sessionId = currentSessionId()
    plan?.resetSession(sessionId)
    goal?.resetSession(sessionId)
    sideQuery?.resetSession(sessionId)
    state.operation = canonical.operation
    if (state.operation?.capabilities.terminal !== false) {
      state.transientAssistantText = undefined
      state.mode = "submit"
    }
    state.transcript = canonical.transcript
    state.attachments = canonical.attachments
    state.team = canonical.team
    render()
  }

  function adoptOperation(
    operation: ConversationOperationReadModel | undefined
  ): void {
    if (operation === undefined) return
    state.operation = operation
  }

  function perform(action: () => Promise<void>): Promise<void> {
    if (state.busy || state.stopped) return Promise.resolve()
    const current = (async () => {
      state.busy = true
      state.errorMessage = undefined
      render()
      try {
        await action()
      } catch (error) {
        state.errorMessage = safeErrorMessage(error)
        if (state.draft.length > 0 && editor.getText().length === 0) {
          editor.setText(state.draft)
        }
      } finally {
        state.busy = false
        render()
      }
    })()
    actionTail = current
    return current
  }

  function toggleSidebar(): void {
    sidebarOpen = !sidebarOpen
    state.statusMessage = screen.defer(() =>
      screen.locale === "zh-CN"
        ? sidebarOpen
          ? "已显示右侧上下文栏"
          : "已隐藏右侧上下文栏"
        : sidebarOpen
          ? "Sidebar shown"
          : "Sidebar hidden"
    )
    render()
  }

  function executeSlashCommand(command: TuiSlashCommandId): void {
    switch (command) {
      case "new":
        void perform(async () => {
          const result = await options.client.startNewConversation()
          if (!result.ok) {
            state.errorMessage = screen.text(result.error.message)
          } else {
            state.statusMessage = screen.message("newConversation")
            state.transientAssistantText = undefined
          }
          await refreshCanonical()
        })
        return
      case "sessions":
        navigation?.openSessionPicker()
        return
      case "model":
        void navigation?.openModelPicker()
        return
      case "commands":
        commandPalette?.open()
        return
      case "plan":
        plan?.open()
        return
      case "goal":
        goal?.open()
        return
      case "side":
        sideQuery?.open()
        return
      case "attachments":
        if (currentSelection()?.kind === "team") teamDetails?.open()
        else attachmentManager?.open()
        return
      case "providers":
        void handle.stop("provider-management")
        return
      case "sidebar":
        toggleSidebar()
        return
      case "theme":
        toggleTuiThemeMode()
        transcriptView.invalidate()
        state.statusMessage = screen.defer(() =>
          screen.locale === "zh-CN"
            ? getTuiThemeMode() === "dark"
              ? "已切换为深色主题"
              : "已切换为浅色主题"
            : getTuiThemeMode() === "dark"
              ? "Switched to dark theme"
              : "Switched to light theme"
        )
        render()
        return
      case "lang":
        if (languageOverlay === undefined) openLanguagePicker()
        return
      case "stop":
        void handleGlobalInput("\x18")
        return
      case "quit":
        void handle.stop()
        return
    }
  }

  function render(): void {
    if (state.stopped) return
    const selection = currentSelection()
    const projection = projectTuiFullScreen({
      ...state,
      selection
    }, screen)
    headerBar.update({
      title: projection.title,
      sessionLabel: projection.sessionLabel,
      status: projection.status,
      busy: state.busy || state.operation?.capabilities.terminal === false,
      hasError: state.errorMessage !== undefined,
      ready: state.home?.providerReadiness.canRun === true
    })
    transcriptView.update({
      selection,
      transcript: state.transcript,
      operation: state.operation,
      team: state.team,
      transientAssistantText: state.transientAssistantText,
      busy: state.busy
    })
    sidebar.update({
      home: state.home,
      selection,
      attachments: state.attachments,
      operation: state.operation,
      sessionLabel: projection.sessionLabel
    })
    attachmentBar.update(projection.attachmentSummary)
    footerBar.update(projection.footer)
    editor.disableSubmit =
      state.busy ||
      (selection?.kind === "team" &&
        !teamComposerAvailability({
          page: state.team,
          providerCanRun: state.home?.providerReadiness.canRun === true
        }, screen).canSubmit)
    conversationControl?.synchronize(projection.approval, state.operation)
    tui.requestRender()
  }

  function currentSelection() {
    return state.home?.state.selection
  }

  function currentSessionId(): string | undefined {
    return sessionIdFromSelection(currentSelection())
  }
  function openLanguagePicker(): void {
    const preferences = ["system", "en", "zh-CN"] as const
    const current = displayLanguagePreference ?? "system"
    languageOverlay = tui.showOverlay(
      new TuiSelectOverlay(
        () => screen.t("language"),
        preferences.map((value) => ({
          value,
          get label() {
            return value === "system"
              ? screen.t("languageSystem")
              : value === "en"
                ? "English"
                : "简体中文"
          }
        })),
        {
          selectedIndex: preferences.indexOf(current),
          theme: selectListTheme,
          onCancel: closeLanguagePicker,
          onSelect(item) {
            const language = preferences.find((value) => value === item.value)
            if (language === undefined) return
            closeLanguagePicker()
            void handle.setLanguage(language)
          }
        }, screen),
      { width: "80%", minWidth: 24, maxHeight: "70%", margin: 1 }
    )
  }
  function closeLanguagePicker(): void {
    languageOverlay?.hide()
    languageOverlay = undefined
  }
  async function saveLanguage(language: LanguagePreference): Promise<void> {
    if (state.stopped) return
    const update = options.client.updatePreferences
    const home = state.home
    if (update === undefined || home === undefined) {
      state.errorMessage = screen.message("languageUnavailable")
      render()
      return
    }
    try {
      const result = await update.call(options.client, {
        preferences: { language }
      })
      if (state.stopped) return
      if (!result.ok) {
        state.errorMessage = screen.message("languageSaveFailed", {
          message: result.error.message
        })
        render()
        return
      }
      preferenceGeneration += 1
      languageOverride = undefined
      if (lastPreferenceSequence === undefined || result.event.sequence >= lastPreferenceSequence) {
        state.home = {
          ...state.home!,
          state: { ...state.home!.state, preferences: result.value.preferences }
        }
      }
      displayLanguagePreference = state.home!.state.preferences.language
      screen.setLanguage(displayLanguagePreference)
      render()
    } catch (error) {
      if (state.stopped) return
      state.errorMessage = screen.message("languageSaveFailed", {
        message: error instanceof Error ? error.message : String(error)
      })
      render()
    }
  }
}
