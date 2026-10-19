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
import type { SideQueryReadModel } from "@wanex/assistant"
import { createTerminalSafeSelectList } from "./components.js"
import { boundedTuiLines } from "./projection.js"
import { terminalSingleLineText } from "./terminal-text.js"

export type TuiSideQueryAction = "cancel"
  | "ask-another"
  | "dismiss"
  | "close"

export class TuiSideQueryReviewOverlay implements Component {
  private readonly list: SelectList

  constructor(
    private readonly options: {
      readonly query?: SideQueryReadModel
      readonly loading?: boolean
      readonly contextChanged?: boolean
      readonly terminalRows: () => number
      readonly actions: readonly {
        readonly value: TuiSideQueryAction
        readonly label: string
      }[]
      readonly theme: SelectListTheme
      readonly onAction: (action: TuiSideQueryAction) => void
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
      5,
      options.theme,
      (item) => options.onAction(item.value as TuiSideQueryAction),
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
        this.screen.t("sideQueryAnswerTruncated"),
        safeWidth
      )
    }
    return [
      fit(this.screen.t("sideQuery"), safeWidth),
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
    if (this.options.loading) return [fit(this.screen.t("readingSideQueryState"), width)]
    const query = this.options.query
    if (query === undefined) return []
    const details = [
      fit(
        this.screen.t("state", { p0: screenStatus(query.state, this.screen) }),
        width),
      ...(this.options.contextChanged === true
        ? [fit(
          this.screen.t(
            "questionBelongsToTheConversationSelectedWhenItStarted"
          ), width)]
        : []),
      ...boundedTuiLines(
        this.screen.t("question", { p0: query.question }), width, 4)
    ]
    if (query.state === "running") {
      details.push(fit(this.screen.t("waitingForTheTemporaryAnswer"), width))
    }
    if (query.answerText !== undefined) {
      details.push(fit(this.screen.t("answer"), width))
      details.push(...boundedTuiLines(query.answerText, width, 12))
      if (query.answerTruncated === true) {
        details.push(fit(this.screen.t("answerWasBoundedByAssistant"), width))
      }
    }
    if (query.error !== undefined) {
      details.push(fit(this.screen.t("error", { p0: query.error.message }), width))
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
