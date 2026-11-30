import { screenStatus } from "../i18n/screen.js"
import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice
} from "../i18n/screen.js"
import {
  CURSOR_MARKER,
  Input,
  SelectList,
  type Component,
  type Focusable,
  type SelectItem,
  type SelectListTheme,
  matchesKey,
  truncateToWidth,
  visibleWidth
} from "@earendil-works/pi-tui"
import { boundedTuiLines } from "./projection.js"
import { terminalSingleLineText } from "./terminal-text.js"
import { getTuiTheme, renderBoxedOverlay } from "./theme"
import type {
  PlanGenerationReadModel,
  PlanProposalReadModel
} from "@wanex/assistant"

export class TuiFullScreenFrame implements Component {
  private title = "Wanex"
  private sessionLabel: string
  private status: string
  private timeline = ""
  private attachmentSummary: string | undefined
  private footer = ""

  constructor(
    private readonly editor: Component,
    private readonly terminalRows: () => number,
    screen: ScreenLocalization = createScreenLocalization()
  ) {
    this.sessionLabel = screen.t("newConversation")
    this.status = screen.t("connecting")
  }

  update(options: {
    readonly title: string
    readonly sessionLabel: string
    readonly status: string
    readonly timeline: string
    readonly attachmentSummary?: string
    readonly footer: string
  }): void {
    this.title = options.title
    this.sessionLabel = options.sessionLabel
    this.status = options.status
    this.timeline = options.timeline
    this.attachmentSummary = options.attachmentSummary
    this.footer = options.footer
  }

  invalidate(): void {
    this.editor.invalidate()
  }

  render(width: number): string[] {
    const safeWidth = Math.max(1, width)
    const editorLines = this.editor.render(safeWidth)
    const fixedLines =
      5 + editorLines.length + (this.attachmentSummary === undefined ? 0 : 1)
    const timelineHeight = Math.max(1, this.terminalRows() - fixedLines)
    const timelineLines = boundedTuiLines(
      this.timeline,
      safeWidth,
      timelineHeight
    )
    return [
      fit(`${this.title}  ${this.sessionLabel}`, safeWidth),
      fit(this.status, safeWidth),
      "",
      ...timelineLines,
      ...Array.from({ length: timelineHeight - timelineLines.length }, () => ""),
      "",
      ...(this.attachmentSummary === undefined
        ? []
        : [fit(this.attachmentSummary, safeWidth)]),
      ...editorLines,
      fit(this.footer, safeWidth)
    ]
  }
}

export class TuiApprovalOverlay implements Component, Focusable {
  focused = false
  private selected = 0

  constructor(
    private readonly options: {
      readonly title: string
      readonly summary: string
      readonly details: readonly {
        readonly label: string
        readonly value: string
      }[]
      readonly approveAvailable: boolean
      readonly denyAvailable: boolean
      readonly decide: (decision: "approve_once" | "deny") => void
      readonly dismiss: () => void
    },
    private readonly screen: ScreenLocalization = createScreenLocalization()
  ) {
    if (!options.approveAvailable && options.denyAvailable) this.selected = 1
  }

  invalidate(): void { }

  render(width: number): string[] {
    const theme = getTuiTheme()
    const safeWidth = Math.max(24, width)
    const innerWidth = Math.max(20, safeWidth - 4)
    const approve = this.screen.t("approveOnce", {
      p0: this.selected === 0 ? ">" : " "
    })
    const deny = this.screen.t("deny", { p0: this.selected === 1 ? ">" : " " })
    const approveLine = this.options.approveAvailable
      ? this.selected === 0
        ? theme.ok(fit(approve, innerWidth))
        : theme.text(fit(approve, innerWidth))
      : theme.dim(fit(this.screen.t("approveOnceUnavailable"), innerWidth))
    const denyLine = this.options.denyAvailable
      ? this.selected === 1
        ? theme.error(fit(deny, innerWidth))
        : theme.text(fit(deny, innerWidth))
      : theme.dim(fit(this.screen.t("denyUnavailable"), innerWidth))
    const body = [
      theme.bold(fit(this.options.title, innerWidth)),
      ...boundedTuiLines(this.options.summary, innerWidth, 4).map((line) =>
        theme.muted(line)
      ),
      ...this.options.details.slice(0, 4).map((detail) =>
        `${theme.dim(fit(`${detail.label}:`, innerWidth))} ${theme.text(fit(detail.value, innerWidth))}`
      ),
      "",
      approveLine,
      denyLine,
      ...(this.focused ? [CURSOR_MARKER] : [])
    ]
    return renderBoxedOverlay(
      this.screen.t("toolApproval"),
      body,
      safeWidth,
      fit(this.screen.t("leftRightChooseEnterConfirmEscLater"), innerWidth)
    )
  }

  handleInput(data: string): void {
    if (matchesKey(data, "escape")) {
      this.options.dismiss()
      return
    }
    if (matchesKey(data, "left") || matchesKey(data, "up")) {
      this.selected = this.options.approveAvailable ? 0 : 1
      return
    }
    if (matchesKey(data, "right") || matchesKey(data, "down")) {
      this.selected = this.options.denyAvailable ? 1 : 0
      return
    }
    if (matchesKey(data, "enter")) {
      const decision = this.selected === 0 ? "approve_once" : "deny"
      if (
        (decision === "approve_once" && this.options.approveAvailable) ||
        (decision === "deny" && this.options.denyAvailable)
      ) {
        this.options.decide(decision)
      }
    }
  }
}

export class TuiSelectOverlay implements Component {
  private readonly list: SelectList

  constructor(
    private readonly title: string | (() => string),
    items: readonly SelectItem[],
    options: {
      readonly selectedIndex: number
      readonly theme: SelectListTheme
      readonly onSelect: (item: SelectItem) => void
      readonly onCancel: () => void
    },
    private readonly screen: ScreenLocalization = createScreenLocalization()
  ) {
    this.list = createTerminalSafeSelectList(
      items,
      8,
      options.theme,
      options.onSelect,
      this.screen
    )
    this.list.setSelectedIndex(options.selectedIndex)
    this.list.onCancel = options.onCancel
  }

  invalidate(): void {
    this.list.invalidate()
  }

  render(width: number): string[] {
    const safeWidth = Math.max(24, width)
    const innerWidth = Math.max(20, safeWidth - 4)
    const titleText = typeof this.title === "function" ? this.title() : this.title
    return renderBoxedOverlay(
      fit(titleText, innerWidth),
      this.list.render(innerWidth),
      safeWidth,
      fit(this.screen.t("upDownChooseEnterConfirmEscCancel"), innerWidth)
    )
  }

  handleInput(data: string): void {
    this.list.handleInput(data)
  }
}

export class TuiFilterableSelectOverlay
  implements Component, Focusable {
  private readonly input = new Input()
  private list: SelectList

  constructor(
    private readonly title: string | (() => string),
    private readonly items: readonly SelectItem[],
    private readonly options: {
      readonly theme: SelectListTheme
      readonly onSelect: (item: SelectItem) => void
      readonly onCancel: () => void
    },
    private readonly screen: ScreenLocalization = createScreenLocalization()
  ) {
    this.list = this.createList(items)
    this.input.onEscape = options.onCancel
  }

  get focused(): boolean {
    return this.input.focused
  }

  set focused(value: boolean) {
    this.input.focused = value
  }

  invalidate(): void {
    this.input.invalidate()
    this.list.invalidate()
  }

  render(width: number): string[] {
    const theme = getTuiTheme()
    const safeWidth = Math.max(24, width)
    const innerWidth = Math.max(20, safeWidth - 4)
    const titleText = typeof this.title === "function" ? this.title() : this.title
    const body = [
      theme.muted(fit(this.screen.t("search"), innerWidth)),
      ...this.input.render(innerWidth),
      "",
      ...this.list.render(innerWidth)
    ]
    return renderBoxedOverlay(
      fit(titleText, innerWidth),
      body,
      safeWidth,
      fit(this.screen.t("typeToFilterUpDownChooseEnterConfirmEscCancel"), innerWidth)
    )
  }

  handleInput(data: string): void {
    if (matchesKey(data, "escape")) {
      this.options.onCancel()
      return
    }
    if (
      matchesKey(data, "up") ||
      matchesKey(data, "down") ||
      matchesKey(data, "enter")
    ) {
      this.list.handleInput(data)
      return
    }
    this.input.handleInput(data)
    this.list = this.createList(this.filteredItems(this.input.getValue()))
  }

  private filteredItems(query: string): readonly SelectItem[] {
    const normalized = query.trim().toLowerCase()
    if (normalized.length === 0) return this.items
    return this.items.filter((item) =>
      [item.label, item.value, item.description ?? ""].some((value) =>
        value.toLowerCase().includes(normalized)
      )
    )
  }

  private createList(items: readonly SelectItem[]): SelectList {
    const list = createTerminalSafeSelectList(
      items,
      8,
      this.options.theme,
      this.options.onSelect,
      this.screen
    )
    list.onCancel = this.options.onCancel
    return list
  }
}

export class TuiInputOverlay implements Component, Focusable {
  private readonly input = new Input()
  private error: ScreenNotice | undefined

  constructor(
    private readonly options: {
      readonly title: string
      readonly description?: string
      readonly onSubmit: (value: string) => ScreenNotice | undefined
      readonly onCancel: () => void
    },
    private readonly screen: ScreenLocalization = createScreenLocalization()
  ) {
    this.input.onEscape = options.onCancel
    this.input.onSubmit = (value) => {
      this.error = options.onSubmit(value)
    }
  }

  get focused(): boolean {
    return this.input.focused
  }

  set focused(value: boolean) {
    this.input.focused = value
  }

  invalidate(): void {
    this.input.invalidate()
  }

  render(width: number): string[] {
    const theme = getTuiTheme()
    const safeWidth = Math.max(24, width)
    const innerWidth = Math.max(20, safeWidth - 4)
    const body = [
      ...(this.options.description === undefined
        ? []
        : boundedTuiLines(
          this.options.description,
          innerWidth,
          3
        ).map((line) => theme.muted(line))),
      ...(this.options.description === undefined ? [] : [""]),
      ...this.input.render(innerWidth),
      ...(this.error === undefined
        ? []
        : ["", theme.error(fit(
          this.screen.t("invalidInput", {
            p0: this.screen.text(this.error)
          }), innerWidth))])
    ]
    return renderBoxedOverlay(
      fit(this.options.title, innerWidth),
      body,
      safeWidth,
      fit(this.screen.t("enterContinueEscCancel"), innerWidth)
    )
  }

  handleInput(data: string): void {
    if (!matchesKey(data, "enter")) this.error = undefined
    this.input.handleInput(data)
  }
}

export class TuiConfirmationOverlay implements Component {
  private readonly list: SelectList

  constructor(
    private readonly options: {
      readonly title: string
      readonly details: readonly string[]
      readonly theme: SelectListTheme
      readonly confirmLabel: string
      readonly onConfirm: () => void
      readonly onCancel: () => void
    },
    private readonly screen: ScreenLocalization = createScreenLocalization()
  ) {
    this.list = createTerminalSafeSelectList(
      [
        {
          value: "confirm",
          get label() {
            return options.confirmLabel
          }
        },
        {
          value: "cancel",
          get label() {
            return screen.t("cancel")
          }
        }
      ],
      2,
      options.theme,
      () => { },
      screen
    )
    this.list.onSelect = (item) => {
      if (item.value === "confirm") options.onConfirm()
      else options.onCancel()
    }
    this.list.onCancel = options.onCancel
  }

  invalidate(): void {
    this.list.invalidate()
  }

  render(width: number): string[] {
    const theme = getTuiTheme()
    const safeWidth = Math.max(24, width)
    const innerWidth = Math.max(20, safeWidth - 4)
    const body = [
      ...this.options.details.flatMap((detail) =>
        boundedTuiLines(
          terminalSingleLineText(detail, {
            maxWidth: 4096,
            fallback: ""
          }),
          innerWidth,
          2
        ).map((line) => theme.muted(line))
      ),
      "",
      ...this.list.render(innerWidth)
    ]
    return renderBoxedOverlay(
      fit(this.options.title, innerWidth),
      body,
      safeWidth,
      fit(this.screen.t("upDownChooseEnterConfirmEscCancel"), innerWidth)
    )
  }

  handleInput(data: string): void {
    this.list.handleInput(data)
  }
}

export type TuiPlanAction =
  | "cancel-generation"
  | "dismiss-generation"
  | "start-generation"
  | "edit"
  | "approve"
  | "reject"
  | "withdraw"
  | "execute"
  | "close"

export class TuiPlanReviewOverlay implements Component {
  private readonly list: SelectList

  constructor(
    private readonly options: {
      readonly generation?: PlanGenerationReadModel
      readonly proposal?: PlanProposalReadModel
      readonly loading?: boolean
      readonly terminalRows: () => number
      readonly actions: readonly {
        readonly value: TuiPlanAction
        readonly label: string
      }[]
      readonly theme: SelectListTheme
      readonly onAction: (action: TuiPlanAction) => void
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
      8,
      options.theme,
      (item) => options.onAction(item.value as TuiPlanAction),
      this.screen
    )
    this.list.onCancel = options.onCancel
  }

  invalidate(): void {
    this.list.invalidate()
  }

  render(width: number): string[] {
    const safeWidth = Math.max(24, width)
    const innerWidth = Math.max(20, safeWidth - 4)
    const details: string[] = []
    if (this.options.loading) {
      details.push(fit(this.screen.t("readingCurrentPlanState"), innerWidth))
    }
    const generation = this.options.generation
    if (generation !== undefined) {
      details.push(
        fit(
          this.screen.t("generation", {
            p0: terminalSingleLineText(
              screenStatus(generation.state, this.screen),
              { maxWidth: 128, fallback: this.screen.t("unknown") })
          }), innerWidth)
      )
      if (generation.error !== undefined) {
        details.push(...boundedTuiLines(generation.error.message, innerWidth, 3))
      }
    }
    const proposal = this.options.proposal
    if (proposal !== undefined) {
      details.push(...boundedTuiLines(
        this.screen.t("title", { p0: proposal.title }), innerWidth, 2))
      details.push(...boundedTuiLines(
        this.screen.t("revisionState", {
          p0: proposal.revision,
          p1: screenStatus(proposal.state, this.screen)
        }),
        innerWidth, 1))
      details.push(...boundedTuiLines(proposal.summary, innerWidth, 4))
      details.push(fit(this.screen.t("steps"), innerWidth))
      for (const [index, step] of proposal.steps.slice(0, 12).entries()) {
        details.push(...boundedTuiLines(`${index + 1}. ${step.title}`, innerWidth, 2))
        if (step.detail !== undefined) {
          details.push(...boundedTuiLines(`   ${step.detail}`, innerWidth, 2))
        }
      }
      if (proposal.steps.length > 12) {
        details.push(fit(
          this.screen.t("moreSteps", { p0: proposal.steps.length - 12 }), innerWidth))
      }
      if (proposal.execution !== undefined) {
        details.push(
          fit(
            this.screen.t("execution", {
              p0: terminalSingleLineText(
                screenStatus(proposal.execution.jobState, this.screen),
                { maxWidth: 128, fallback: this.screen.t("unknown") })
            }),
            innerWidth
          )
        )
      }
    }
    const maxRows = Math.max(8, Math.floor(this.options.terminalRows() * 0.82))
    const detailBudget = Math.max(1, maxRows - this.options.actions.length - 6)
    const visibleDetails = details.slice(0, detailBudget)
    if (details.length > detailBudget) {
      visibleDetails[visibleDetails.length - 1] = fit(
        this.screen.t("planDetailsTruncated"), innerWidth)
    }
    const body = [
      ...visibleDetails,
      "",
      ...this.list.render(innerWidth)
    ]
    return renderBoxedOverlay(
      fit(this.screen.t("plan"), innerWidth),
      body,
      safeWidth,
      fit(this.screen.t("upDownChooseEnterConfirmEscClose"), innerWidth)
    )
  }

  handleInput(data: string): void {
    this.list.handleInput(data)
  }
}

function fit(text: string, width: number): string {
  const safe = terminalSingleLineText(text, {
    maxWidth: Math.max(1, width),
    fallback: ""
  })
  return visibleWidth(safe) <= width ? safe : truncateToWidth(safe, width)
}

export function createTerminalSafeSelectList(
  items: readonly SelectItem[],
  maxVisible: number,
  theme: SelectListTheme,
  onSelect: (item: SelectItem) => void,
  screen: ScreenLocalization = createScreenLocalization()
): SelectList {
  const originals = new WeakMap<SelectItem, SelectItem>()
  const displayItems = items.map((item) => {
    const displayItem: SelectItem = {
      value: item.value,
      get label() {
        return terminalSingleLineText(item.label, {
          maxWidth: 512,
          fallback: screen.t("unnamed")
        })
      },
      ...(item.description === undefined
        ? {}
        : {
          get description() {
            return terminalSingleLineText(item.description ?? "", {
              maxWidth: 1024,
              fallback: ""
            })
          }
        })
    }
    originals.set(displayItem, item)
    return displayItem
  })
  const list = new (class extends SelectList {
    override render(width: number): string[] {
      return displayItems.length === 0
        ? [fit(screen.t("noMatchingCommands"), width)]
        : super.render(width)
    }
  })(displayItems, maxVisible, theme)
  list.onSelect = (item) => onSelect(originals.get(item) ?? item)
  return list
}
