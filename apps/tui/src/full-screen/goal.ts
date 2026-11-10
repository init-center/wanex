import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice,
  ScreenMessageError
} from "../i18n/screen.js"
import type {
  EditorTheme,
  OverlayHandle,
  SelectListTheme,
  TUI
} from "@earendil-works/pi-tui"
import type {
  GoalReadModel,
  ReadGoalResult,
  StartGoalRequest
} from "@wanex/assistant"
import type { SurfaceEvent } from "@wanex/assistant/surface"
import { TuiConfirmationOverlay } from "./components.js"
import {
  TuiGoalReviewOverlay,
  type TuiGoalAction
} from "./goal-components.js"
import {
  TuiStructuredFormOverlay,
  type TuiStructuredFormField
} from "./structured-form.js"
import type { TuiGoalClient } from "./types.js"

const TERMINAL_GOAL_STATES = new Set([
  "limit_reached",
  "succeeded",
  "failed",
  "cancelled"
])
const MAX_GOAL_TEXT_BYTES = 32768
const MAX_GOAL_ITEM_BYTES = 4096
const MAX_GOAL_ATTEMPT_LIMIT = 100

type GoalFieldName =
  | "objective"
  | "successCriteria"
  | "boundaries"
  | "constraints"
  | "maxAttempts"
  | "maxBlockedAttempts"

export interface TuiGoal {
  open(): void
  close(): void
  isOpen(): boolean
  handleInvalidation(event: SurfaceEvent): void
  reconcileActive(): Promise<void>
  resetSession(sessionId: string | undefined): void
}

export function createTuiGoal(options: {
  readonly tui: TUI
  readonly terminalRows: () => number
  readonly editorTheme: EditorTheme
  readonly selectTheme: SelectListTheme
  readonly client: TuiGoalClient
  readonly canOpen: () => boolean
  readonly sessionId: () => string | undefined
  readonly perform: (action: () => Promise<void>) => Promise<void>
  readonly refreshCanonical: () => Promise<void>
  readonly accepted: (message: ScreenNotice) => void
  readonly rejected: (message: ScreenNotice) => void
},
  screen: ScreenLocalization = createScreenLocalization()
): TuiGoal {
  let overlay: OverlayHandle | undefined
  let active = false
  let workflow = 0
  let goal: GoalReadModel | undefined
  let goalId: string | undefined
  let currentSession = options.sessionId()
  let sessionAtOpen: string | undefined
  let form: TuiStructuredFormOverlay<GoalFieldName> | undefined
  let reconcileTail = Promise.resolve()

  return {
    open() {
      if (!options.canOpen() || active) return
      active = true
      sessionAtOpen = options.sessionId()
      const token = ++workflow
      showReview(token, { loading: true })
      void reconcile(token).catch((error) =>
        rejectAndClose(token, safeErrorMessage(error))
      )
    },
    close,
    isOpen: () => active,
    handleInvalidation(event) {
      if (
        event.type !== "assistant.surface.goal.invalidated" ||
        event.goal === undefined
      ) {
        return
      }
      if (event.goal.sessionId !== currentSession) return
      goalId = event.goal.goalId
      if (active) enqueueReconcile()
    },
    async reconcileActive() {
      if (!active) return
      enqueueReconcile()
      await reconcileTail
    },
    resetSession(sessionId) {
      if (currentSession === sessionId) return
      currentSession = sessionId
      goal = undefined
      goalId = undefined
      form = undefined
      if (active) close()
    }
  }

  function enqueueReconcile(): void {
    reconcileTail = reconcileTail
      .then(async () => await reconcile(workflow))
      .catch((error) => {
        if (active) rejectAndClose(workflow, safeErrorMessage(error))
      })
  }

  async function reconcile(token: number): Promise<void> {
    if (!isCurrent(token)) return
    if (sessionAtOpen !== options.sessionId()) {
      close()
      return
    }
    const result = await options.client.readGoal(
      goalId !== undefined
        ? { goalId }
        : sessionAtOpen === undefined
          ? undefined
          : { sessionId: sessionAtOpen }
    )
    if (!isCurrent(token)) return
    if (!result.ok) throw new Error(result.error.message)
    applyGoal(result.value)
    if (result.value.kind === "assistant.goal.no-session") {
      rejectAndClose(token, result.value.message)
      return
    }
    if (goal === undefined) {
      showCreationForm(token, false)
      return
    }
    showReview(token, { goal })
  }

  function showCreationForm(token: number, reset: boolean): void {
    if (reset || form === undefined) {
      form = new TuiStructuredFormOverlay({
        tui: options.tui,
        theme: options.editorTheme,
        get title() {
          return screen.t("createGoal")
        },
        get fields() {
          return goalFields(screen)
        },
        terminalRows: options.terminalRows,
        onCancel: close,
        onComplete: (values) => showStartConfirmation(values, token)
      }, screen)
    }
    showOverlay(form, token)
  }

  function showStartConfirmation(
    values: Readonly<Record<GoalFieldName, string>>,
    token: number
  ): void {
    let request: StartGoalRequest
    try {
      request = goalRequest(values, sessionAtOpen, screen)
    } catch (error) {
      options.rejected(safeErrorMessage(error))
      showCreationForm(token, false)
      return
    }
    showOverlay(
      new TuiConfirmationOverlay({
        get title() {
          return screen.t("startGoal")
        },
        get details() {
          return [
            request.objective,
            screen.t("successCriteriaLabel", {
              p0: request.successCriteria?.length ?? 1
            }),
            screen.t("stopAfterAttemptsOrBlockedAttemptsInARow", {
              p0: request.stopPolicy?.maxAttempts ?? 8,
              p1: request.stopPolicy?.maxConsecutiveBlockedAttempts ?? 2
            })
          ]
        },
        theme: options.selectTheme,
        get confirmLabel() {
          return screen.t("startGoalLabel")
        },
        onCancel: () => showCreationForm(token, false),
        onConfirm: () => void startGoal(request, token)
      }, screen),
      token
    )
  }

  async function startGoal(
    request: StartGoalRequest,
    token: number
  ): Promise<void> {
    hideOverlay()
    await options.perform(async () => {
      try {
        const result = await options.client.startGoal(request)
        if (!isCurrent(token)) return
        if (!result.ok) {
          options.rejected(result.error.message)
          showCreationForm(token, false)
          return
        }
        goal = result.value
        goalId = result.value.goalId
        form = undefined
        options.accepted(screen.message("goalStarted"))
        showReview(token, { goal })
        await options.refreshCanonical()
      } catch (error) {
        options.rejected(safeErrorMessage(error))
        if (isCurrent(token)) showCreationForm(token, false)
      }
    })
  }

  function handleAction(action: TuiGoalAction, token: number): void {
    if (!isCurrent(token)) return
    if (action === "close") {
      close()
      return
    }
    if (action === "start-new") {
      goal = undefined
      goalId = undefined
      showCreationForm(token, true)
      return
    }
    showControlConfirmation(action, token)
  }

  function showControlConfirmation(
    action: "pause" | "resume" | "cancel",
    token: number
  ): void {
    const current = goal
    if (current === undefined) return
    const label = screen.message(
      action === "pause" ? "pause" : action === "resume" ? "resume" : "cancel"
    )
    showOverlay(
      new TuiConfirmationOverlay({
        get title() {
          return screen.t("goalControlQuestion", { p0: label })
        },
        get details() {
          return [
            current.objective,
            screen.t("revision", { p0: current.revision }),
            action === "cancel"
              ? screen.t("cancellationStopsFutureGoalAttempts")
              : screen.t("changesTheCurrentGoalState", { p0: label })
          ]
        },
        theme: options.selectTheme,
        get confirmLabel() {
          return screen.t("goalControlAction", { p0: label })
        },
        onCancel: () => showReview(token, { goal: current }),
        onConfirm: () => void controlGoal(action, current, token)
      }, screen),
      token
    )
  }

  async function controlGoal(
    action: "pause" | "resume" | "cancel",
    current: GoalReadModel,
    token: number
  ): Promise<void> {
    hideOverlay()
    await options.perform(async () => {
      const request = {
        goalId: current.goalId,
        expectedRevision: current.revision
      }
      const result =
        action === "pause"
          ? await options.client.pauseGoal({
            ...request,
            reason: "paused by user in TUI"
          })
          : action === "resume"
            ? await options.client.resumeGoal({
              ...request,
              reason: "resumed by user in TUI"
            })
            : await options.client.cancelGoal({
              ...request,
              reason: "cancelled by user in TUI"
            })
      if (!isCurrent(token)) return
      if (!result.ok) {
        options.rejected(result.error.message)
        await reconcile(token)
        return
      }
      goal = result.value
      goalId = result.value.goalId
      options.accepted(
        screen.message("goalLabel", {
          p0: screen.message(
            action === "pause" ? "paused" : action === "resume" ? "resumed" : "cancellationRequested"
          )
        })
      )
      showReview(token, { goal })
      await options.refreshCanonical()
    })
  }

  function showReview(
    token: number,
    view: {
      readonly loading?: boolean
      readonly goal?: GoalReadModel
    }
  ): void {
    showOverlay(
      new TuiGoalReviewOverlay({
        ...(view.loading === undefined ? {} : { loading: view.loading }),
        ...(view.goal === undefined ? {} : { goal: view.goal }),
        get actions() {
          return goalActions(view.goal, screen)
        },
        terminalRows: options.terminalRows,
        theme: options.selectTheme,
        onAction: (action) => handleAction(action, token),
        onCancel: close
      }, screen),
      token
    )
  }

  function showOverlay(
    component: Parameters<TUI["showOverlay"]>[0],
    token: number
  ): void {
    if (!isCurrent(token)) return
    hideOverlay()
    overlay = options.tui.showOverlay(component, {
      width: "88%",
      minWidth: 40,
      maxHeight: "82%",
      margin: 1
    })
  }

  function hideOverlay(): void {
    overlay?.hide()
    overlay = undefined
  }

  function close(): void {
    hideOverlay()
    active = false
    workflow += 1
    form = undefined
  }

  function rejectAndClose(token: number, message: ScreenNotice): void {
    if (!isCurrent(token)) return
    close()
    options.rejected(message)
  }

  function isCurrent(token: number): boolean {
    return active && workflow === token
  }

  function applyGoal(result: ReadGoalResult): void {
    if (result.kind === "assistant.goal.found") {
      goal = result.goal
      goalId = result.goal.goalId
      return
    }
    goal = undefined
    goalId = undefined
  }
}

function goalFields(
  screen: ScreenLocalization = createScreenLocalization()
): readonly TuiStructuredFormField<GoalFieldName>[] {
  return [
    {
      name: "objective",
      get label() {
        return screen.t("objectiveField")
      },
      get description() {
        return screen.t("describeTheDurableOutcomeThisGoalShouldAchieve")
      },
      get validate() {
        return requiredText(
          screen.message("objectiveLabel"), MAX_GOAL_TEXT_BYTES,
          screen
        )
      }
    },
    {
      name: "successCriteria",
      get label() {
        return screen.t("successCriteria")
      },
      get description() {
        return screen.t("enterOneIndependentlyVerifiableCriterionPerLine")
      },
      validate(value) {
        const items = textList(value)
        if (items.length === 0) return screen.message("atLeastOneSuccessCriterionIsRequired")
        return oversizedItem(items, screen.message("successCriterion"), screen)
      }
    },
    {
      name: "boundaries",
      get label() {
        return screen.t("boundaries")
      },
      get description() {
        return screen.t("optionalScopeBoundariesOnePerLine")
      },
      get validate() {
        return optionalList(screen.message("boundary"), screen)
      }
    },
    {
      name: "constraints",
      get label() {
        return screen.t("constraints")
      },
      get description() {
        return screen.t("optionalNonNegotiableConstraintsOnePerLine")
      },
      get validate() {
        return optionalList(screen.message("constraint"), screen)
      }
    },
    {
      name: "maxAttempts",
      get label() {
        return screen.t("maximumAttempts")
      },
      initialValue: "8",
      get validate() {
        return positiveAttemptLimit(
          screen.message("maximumAttemptsLabel"),
          screen
        )
      }
    },
    {
      name: "maxBlockedAttempts",
      get label() {
        return screen.t("blockedAttemptLimit")
      },
      initialValue: "2",
      validate(value, values) {
        const error = positiveAttemptLimit(
          screen.message("blockedAttemptLimitLabel"),
          screen
        )(value, values)
        if (error !== undefined) return error
        if (Number(value) > Number(values.maxAttempts)) {
          return screen.message(
            "blockedAttemptLimitCannotExceedMaximumAttempts"
          )
        }
        return undefined
      }
    }
  ]
}

function goalRequest(
  values: Readonly<Record<GoalFieldName, string>>,
  sessionId: string | undefined,
  screen: ScreenLocalization = createScreenLocalization()
): StartGoalRequest {
  const objective = values.objective.trim()
  const successCriteria = textList(values.successCriteria)
  const boundaries = textList(values.boundaries)
  const constraints = textList(values.constraints)
  const maxAttempts = attemptLimit(values.maxAttempts,
    screen.message("maximumAttemptsLabel"),
    screen
  )
  const maxConsecutiveBlockedAttempts = attemptLimit(
    values.maxBlockedAttempts,
    screen.message("blockedAttemptLimitLabel"),
    screen
  )
  if (utf8Bytes(objective) === 0) throw new ScreenMessageError(screen.message("objectiveIsRequired"), screen)
  if (utf8Bytes(objective) > MAX_GOAL_TEXT_BYTES) throw new ScreenMessageError(screen.message("objectiveIsTooLong"), screen)
  if (successCriteria.length === 0) {
    throw new ScreenMessageError(
      screen.message("atLeastOneSuccessCriterionIsRequired"),
      screen
    )
  }
  const itemError =
    oversizedItem(successCriteria,
      screen.message("successCriterion"),
      screen
    ) ??
    oversizedItem(boundaries, screen.message("boundary"), screen) ??
    oversizedItem(constraints, screen.message("constraint"), screen)
  if (itemError !== undefined) throw new ScreenMessageError(itemError, screen)
  if (maxConsecutiveBlockedAttempts > maxAttempts) {
    throw new ScreenMessageError(
      screen.message("blockedAttemptLimitCannotExceedMaximumAttempts"),
      screen
    )
  }
  return {
    ...(sessionId === undefined ? {} : { sessionId }),
    objective,
    successCriteria,
    boundaries,
    constraints,
    stopPolicy: { maxAttempts, maxConsecutiveBlockedAttempts }
  }
}

function goalActions(
  goal: GoalReadModel | undefined,
  screen: ScreenLocalization = createScreenLocalization()
): readonly {
  readonly value: TuiGoalAction
  readonly label: string
}[] {
  if (goal === undefined) return [{
    value: "close",
    get label() {
      return screen.t("close")
    }
  }
  ]
  const actions: {
    value: TuiGoalAction
    label: string
  }[] = []
  if (goal.canPause) actions.push({
    value: "pause",
    get label() {
      return screen.t("pauseGoal")
    }
  })
  if (goal.canResume) actions.push({
    value: "resume",
    get label() {
      return screen.t("resumeGoal")
    }
  })
  if (goal.canCancel) actions.push({
    value: "cancel",
    get label() {
      return screen.t("cancelGoal")
    }
  })
  if (TERMINAL_GOAL_STATES.has(goal.state)) {
    actions.push({
      value: "start-new",
      get label() {
        return screen.t("startNewGoal")
      }
    })
  }
  actions.push({
    value: "close",
    get label() {
      return screen.t("close")
    }
  })
  return actions
}

function requiredText(
  label: ScreenNotice,
  maxBytes: number,
  screen: ScreenLocalization = createScreenLocalization()
): (value: string) => ScreenNotice | undefined {
  return (value) => {
    const normalized = value.trim()
    if (normalized.length === 0) return screen.message("isRequired", { p0: label })
    return utf8Bytes(normalized) > maxBytes ? screen.message("isTooLong", { p0: label })
      : undefined
  }
}

function optionalList(label: ScreenNotice,
  screen: ScreenLocalization = createScreenLocalization()
): (value: string) => ScreenNotice | undefined {
  return (value) => oversizedItem(textList(value), label, screen)
}

function oversizedItem(items: readonly string[], label: ScreenNotice,
  screen: ScreenLocalization = createScreenLocalization()
): ScreenNotice | undefined {
  return items.some((item) => utf8Bytes(item) > MAX_GOAL_ITEM_BYTES)
    ? screen.message("exceedsBytes", { p0: label, p1: MAX_GOAL_ITEM_BYTES })
    : undefined
}

function textList(value: string): readonly string[] {
  return value
    .split("\n")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

function positiveAttemptLimit(
  label: ScreenNotice,
  screen: ScreenLocalization = createScreenLocalization()
): (
  value: string,
  values: Readonly<Record<GoalFieldName, string>>
) => ScreenNotice | undefined {
  return (value) => {
    try {
      attemptLimit(value, label, screen)
      return undefined
    } catch (error) {
      return safeErrorMessage(error)
    }
  }
}

function attemptLimit(value: string, label: ScreenNotice,
  screen: ScreenLocalization = createScreenLocalization()
): number {
  const normalized = value.trim()
  if (!/^[1-9]\d*$/u.test(normalized)) {
    throw new ScreenMessageError(
      screen.message("mustBeAPositiveInteger", { p0: label }),
      screen
    )
  }
  const parsed = Number(normalized)
  if (!Number.isSafeInteger(parsed) || parsed > MAX_GOAL_ATTEMPT_LIMIT) {
    throw new ScreenMessageError(
      screen.message("mustNotExceed", {
        p0: label,
        p1: MAX_GOAL_ATTEMPT_LIMIT
      }),
      screen
    )
  }
  return parsed
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

function safeErrorMessage(error: unknown): ScreenNotice {
  return error instanceof ScreenMessageError
    ? error.notice
    : error instanceof Error ? error.message : String(error)
}
