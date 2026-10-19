import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice,
  ScreenMessageError
} from "../i18n/screen.js"
import type {
  EditorTheme,
  TUI
} from "@earendil-works/pi-tui"
import type {
  PlanProposalReadModel,
  RevisePlanProposalRequest
} from "@wanex/assistant"
import type { PlanProposalStep } from "@wanex/protocol"
import {
  TuiStructuredFormOverlay,
  type TuiStructuredFormField
} from "./structured-form.js"

export type PlanRevisionFieldName =
  "title"
  | "summary"
  | `step-${number}-title`
  | `step-${number}-detail`

const MAX_PLAN_TITLE_CHARS = 500
const MAX_PLAN_SUMMARY_CHARS = 20000
const MAX_PLAN_STEP_TITLE_CHARS = 500
const MAX_PLAN_STEP_DETAIL_CHARS = 20000
export function createPlanRevisionForm(options: {
  readonly proposal: PlanProposalReadModel
  readonly tui: TUI
  readonly theme: EditorTheme
  readonly terminalRows: () => number
  readonly onCancel: () => void
  readonly onComplete: (
    values: Readonly<Record<PlanRevisionFieldName, string>>
  ) => void
},
  screen: ScreenLocalization = createScreenLocalization()
): TuiStructuredFormOverlay<PlanRevisionFieldName> {
  return new TuiStructuredFormOverlay({
    tui: options.tui,
    theme: options.theme,
    get title() {
      return screen.t("editPlan")
    },
    get fields() {
      return planRevisionFields(options.proposal, screen)
    },
    terminalRows: options.terminalRows,
    onCancel: options.onCancel,
    onComplete: options.onComplete
  }, screen)
}

export function buildPlanRevisionRequest(
  proposal: PlanProposalReadModel,
  values: Readonly<Record<PlanRevisionFieldName, string>>,
  screen: ScreenLocalization = createScreenLocalization()
): RevisePlanProposalRequest {
  const title = requiredValue(values.title, screen.message("planTitle"), screen)
  const summary = requiredValue(values.summary,
    screen.message("planSummary"),
    screen
  )
  const steps: PlanProposalStep[] = proposal.steps.map((step, index) => {
    const stepTitle = requiredValue(
      values[`step-${index}-title`],
      screen.message("stepTitle", { p0: index + 1 }),
      screen
    )
    const detail = values[`step-${index}-detail`]?.trim() ?? ""
    const { detail: _existingDetail, ...stepWithoutDetail } = step
    return detail.length === 0
      ? {
        ...stepWithoutDetail,
        get title() {
          return stepTitle
        }
      }
      : {
        ...step,
        get title() {
          return stepTitle
        }, detail
      }
  })
  return {
    proposalId: proposal.proposalId,
    expectedRevision: proposal.revision,
    title,
    summary,
    steps
  }
}

function planRevisionFields(
  proposal: PlanProposalReadModel,
  screen: ScreenLocalization = createScreenLocalization()
): readonly TuiStructuredFormField<PlanRevisionFieldName>[] {
  const fields: TuiStructuredFormField<PlanRevisionFieldName>[] = [
    {
      name: "title",
      get label() {
        return screen.t("planTitle")
      },
      get description() {
        return screen.t("nameTheOutcomeThisPlanProposes")
      },
      initialValue: proposal.title,
      get validate() {
        return boundedRequired(
          screen.message("planTitle"), MAX_PLAN_TITLE_CHARS,
          screen
        )
      }
    },
    {
      name: "summary",
      get label() {
        return screen.t("planSummary")
      },
      get description() {
        return screen.t("explainTheIntendedResultBeforeTheIndividualSteps")
      },
      initialValue: proposal.summary,
      get validate() {
        return boundedRequired(
          screen.message("planSummary"), MAX_PLAN_SUMMARY_CHARS,
          screen
        )
      }
    }
  ]
  for (const [index, step] of proposal.steps.entries()) {
    fields.push({
      name: `step-${index}-title`,
      get label() {
        return screen.t("stepTitle", { p0: index + 1 })
      },
      get description() {
        return screen.t("keepThisStepConcreteAndIndependentlyUnderstandable")
      },
      initialValue: step.title,
      get validate() {
        return boundedRequired(
          screen.message("stepTitle", { p0: index + 1 }),
          MAX_PLAN_STEP_TITLE_CHARS,
          screen
        )
      }
    })
    fields.push({
      name: `step-${index}-detail`,
      get label() {
        return screen.t("stepDetail", { p0: index + 1 })
      },
      get description() {
        return screen.t("optionalDetailLeaveEmptyToRemoveTheExistingDetail")
      },
      initialValue: step.detail ?? "",
      get validate() {
        return boundedOptional(
          screen.message("stepDetail", { p0: index + 1 }),
          MAX_PLAN_STEP_DETAIL_CHARS,
          screen
        )
      }
    })
  }
  return fields
}

function boundedRequired(
  label: ScreenNotice,
  maxCharacters: number,
  screen: ScreenLocalization = createScreenLocalization()
): (value: string) => ScreenNotice | undefined {
  return (value) => {
    const normalized = value.trim()
    if (normalized.length === 0) return screen.message("isRequired", { p0: label })
    if (Array.from(normalized).length > maxCharacters) {
      return screen.message("mustNotExceedCharacters", {
        p0: label,
        p1: maxCharacters
      })
    }
    return undefined
  }
}

function boundedOptional(
  label: ScreenNotice,
  maxCharacters: number,
  screen: ScreenLocalization = createScreenLocalization()
): (value: string) => ScreenNotice | undefined {
  return (value) =>
    Array.from(value.trim()).length > maxCharacters
      ? screen.message("mustNotExceedCharacters", {
        p0: label,
        p1: maxCharacters
      })
      : undefined
}

function requiredValue(value: string | undefined, label: ScreenNotice,
  screen: ScreenLocalization = createScreenLocalization()
): string {
  const normalized = value?.trim() ?? ""
  if (normalized.length === 0) throw new ScreenMessageError(
    screen.message("isRequired", { p0: label }),
    screen
  )
  return normalized
}
