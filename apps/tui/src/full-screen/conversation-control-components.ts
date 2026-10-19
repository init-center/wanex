import { screenStatus } from "../i18n/screen.js"
import { screenToolTitle } from "./activity.js"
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
import type {
  ConversationRecoveryDecision,
  ConversationRecoveryItem
} from "@wanex/assistant"
import { createTerminalSafeSelectList } from "./components.js"
import { boundedTuiLines } from "./projection.js"
import { terminalSingleLineText } from "./terminal-text.js"

export interface TuiRecoveryAction {
  readonly item: ConversationRecoveryItem
  readonly decision: ConversationRecoveryDecision
}

export class TuiRecoveryReviewOverlay implements Component {
  private readonly list: SelectList
  private readonly actionCount: number

  constructor(
    private readonly options: {
      readonly items: readonly ConversationRecoveryItem[]
      readonly terminalRows: () => number
      readonly theme: SelectListTheme
      readonly onAction: (action: TuiRecoveryAction) => void
      readonly onCancel: () => void
    },
    private readonly screen: ScreenLocalization = createScreenLocalization()
  ) {
    const actions = recoveryActions(options.items)
    this.actionCount = actions.length
    this.list = createTerminalSafeSelectList(
      actions.map((action, index) => ({
        value: String(index),
        get label() {
          return `${screenToolTitle(action.item.tool, screen)}: ${decisionLabel(action.decision, screen)}`
        }
      })),
      8,
      options.theme,
      (selected) => {
        const action = actions[Number(selected.value)]
        if (action !== undefined) options.onAction(action)
      },
      this.screen
    )
    this.list.onCancel = options.onCancel
  }

  invalidate(): void {
    this.list.invalidate()
  }

  render(width: number): string[] {
    const safeWidth = Math.max(24, width)
    const details = this.options.items.flatMap((item, index) => [
      fit(
        `${index + 1}. ${screenToolTitle(item.tool, this.screen)} | ${screenStatus(item.tool.risk, this.screen)} | ${item.tool.idempotent ? this.screen.t("idempotent") : this.screen.t("nonIdempotent")}`,
        safeWidth
      ),
      ...boundedTuiLines(item.evidence.message, safeWidth, 3),
      fit(
        this.screen.t("attempts", {
          p0: item.attemptCount,
          p1: item.attemptsTruncated ? "+" : "",
          p2:
            item.attempts.length === 0 ? "" : this.screen.t("latest", {
              p0: screenStatus(
                item.attempts.at(-1)?.state ?? "unknown",
                this.screen
              )
            })
        }),
        safeWidth
      )
    ])
    const maxRows = Math.max(8, Math.floor(this.options.terminalRows() * 0.82))
    const detailBudget = Math.max(1, maxRows - this.actionCount - 5)
    const visibleDetails = details.slice(0, detailBudget)
    if (details.length > detailBudget) {
      visibleDetails[visibleDetails.length - 1] = fit(
        this.screen.t("recoveryDetailsTruncated"),
        safeWidth
      )
    }
    return [
      fit(this.screen.t("recoveryRequired"), safeWidth),
      fit(
        this.screen.t(
          "reviewAmbiguousToolWorkWanexWillNotReplayItAutomatically"
        ), safeWidth),
      ...visibleDetails,
      "",
      ...this.list.render(safeWidth),
      "",
      fit(this.screen.t("upDownChooseEnterContinueEscLater"), safeWidth)
    ]
  }

  handleInput(data: string): void {
    this.list.handleInput(data)
  }
}

export function decisionLabel(
  decision: ConversationRecoveryDecision,
  screen: ScreenLocalization = createScreenLocalization()
): string {
  switch (decision) {
    case "confirm_succeeded":
      return screen.t("confirmSucceeded")
    case "confirm_failed":
      return screen.t("confirmFailed")
    case "retry":
      return screen.t("retry")
    case "abandon_turn":
      return screen.t("abandonTurn")
  }
}

function recoveryActions(
  items: readonly ConversationRecoveryItem[]
): readonly TuiRecoveryAction[] {
  return items.flatMap((item) =>
    item.availableDecisions.map((decision) => ({ item, decision }))
  )
}

function fit(text: string, width: number): string {
  const safe = terminalSingleLineText(text, {
    maxWidth: Math.max(1, width),
    fallback: ""
  })
  return visibleWidth(safe) <= width ? safe : truncateToWidth(safe, width)
}
