import { screenStatus } from "../i18n/screen.js"
import {
  createScreenLocalization,
  type ScreenLocalization
} from "../i18n/screen.js"
import {
  truncateToWidth,
  visibleWidth,
  type Component,
  type SelectList,
  type SelectListTheme
} from "@earendil-works/pi-tui"
import type { GoalReadModel } from "@wanex/assistant"
import { createTerminalSafeSelectList } from "./components.js"
import { boundedTuiLines } from "./projection.js"
import { terminalSingleLineText } from "./terminal-text.js"

export type TuiGoalAction =
  "pause"
  | "resume"
  | "cancel"
  | "start-new"
  | "close"

export class TuiGoalReviewOverlay implements Component {
  private readonly list: SelectList

  constructor(
    private readonly options: {
      readonly goal?: GoalReadModel
      readonly loading?: boolean
      readonly terminalRows: () => number
      readonly actions: readonly {
        readonly value: TuiGoalAction
        readonly label: string
      }[]
      readonly theme: SelectListTheme
      readonly onAction: (action: TuiGoalAction) => void
      readonly onCancel: () => void
    },
    private readonly screen: ScreenLocalization = createScreenLocalization()
  ) {
    this.list = createTerminalSafeSelectList(
      options.actions.map((action) => ({
        value: action.value,
        get label() {
          return action.label
        }
      })),
      6,
      options.theme,
      (item) => options.onAction(item.value as TuiGoalAction),
      this.screen
    )
    this.list.onCancel = options.onCancel
  }

  invalidate(): void {
    this.list.invalidate()
  }

  render(width: number): string[] {
    const safeWidth = Math.max(24, width)
    const details = this.details(safeWidth)
    const maxRows = Math.max(8, Math.floor(this.options.terminalRows() * 0.82))
    const detailBudget = Math.max(1, maxRows - this.options.actions.length - 4)
    const visibleDetails = details.slice(0, detailBudget)
    if (details.length > detailBudget) {
      visibleDetails[visibleDetails.length - 1] = fit(
        this.screen.t("goalDetailsTruncated"),
        safeWidth
      )
    }
    return [
      fit(this.screen.t("goal"), safeWidth),
      ...visibleDetails,
      "",
      ...this.list.render(safeWidth),
      "",
      fit(this.screen.t("upDownChooseEnterConfirmEscClose"), safeWidth)
    ]
  }

  handleInput(data: string): void {
    this.list.handleInput(data)
  }

  private details(width: number): string[] {
    if (this.options.loading) return [fit(this.screen.t("readingCurrentGoalState"), width)]
    const goal = this.options.goal
    if (goal === undefined) return []
    const details: string[] = [
      fit(
        this.screen.t("stateRevision", {
          p0: screenStatus(goal.state, this.screen),
          p1: goal.revision
        }), width),
      ...boundedTuiLines(
        this.screen.t("objective", { p0: goal.objective }), width, 4),
      fit(
        this.screen.t("stopPolicyAttemptsBlockedInARow", {
          p0: goal.stopPolicy.maxAttempts,
          p1: goal.stopPolicy.maxConsecutiveBlockedAttempts
        }),
        width
      )
    ]
    if (goal.stopPolicy.deadlineAt !== undefined || goal.stopPolicy.budget !== undefined) {
      details.push(fit(this.screen.t("additionalDeadlineOrBudgetLimitsApply"), width))
    }
    details.push(fit(this.screen.t("successCriteria"), width))
    for (const [index, criterion] of goal.successCriteria.slice(0, 8).entries()) {
      details.push(
        ...boundedTuiLines(`${index + 1}. ${criterion.description}`, width, 2)
      )
    }
    if (goal.successCriteria.length > 8) {
      details.push(fit(
        this.screen.t("moreCriteria", {
          p0: goal.successCriteria.length - 8
        }), width))
    }
    if (goal.reason.detail !== undefined) {
      details.push(...boundedTuiLines(
        this.screen.t("status", { p0: goal.reason.detail }), width, 2))
    }
    for (const attempt of goal.attempts.slice(-6)) {
      details.push(
        fit(
          this.screen.t("attempt", {
            p0: attempt.attemptNumber,
            p1: terminalSingleLineText(
              screenStatus(attempt.trigger, this.screen),
              {
                maxWidth: 128,
                fallback: this.screen.t("unknown")
              })
          }),
          width
        )
      )
      if (attempt.review !== undefined) {
        details.push(
          ...boundedTuiLines(
            this.screen.t("review", {
              p0: screenStatus(attempt.review.disposition, this.screen),
              p1:
                attempt.review.reason === undefined ? "" : ` - ${attempt.review.reason}`
            }),
            width,
            2
          )
        )
      }
      for (const [index, verification] of attempt.verifications.entries()) {
        details.push(
          ...boundedTuiLines(
            this.screen.t("verification", {
              p0: index + 1,
              p1: screenStatus(verification.result, this.screen),
              p2:
                verification.reason === undefined ? "" : ` - ${verification.reason}`
            }),
            width,
            2
          )
        )
      }
    }
    return details
  }
}

function fit(text: string, width: number): string {
  const safe = terminalSingleLineText(text, {
    maxWidth: Math.max(1, width),
    fallback: ""
  })
  return visibleWidth(safe) <= width ? safe : truncateToWidth(safe, width)
}
