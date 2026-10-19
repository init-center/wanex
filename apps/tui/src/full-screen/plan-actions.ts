import {
  createScreenLocalization,
  type ScreenLocalization
} from "../i18n/screen.js"
import type { SelectListTheme } from "@earendil-works/pi-tui"
import type {
  PlanGenerationReadModel,
  PlanProposalReadModel
} from "@wanex/assistant"
import {
  TuiPlanReviewOverlay,
  type TuiPlanAction
} from "./components.js"

export interface TuiPlanReviewView {
  readonly loading?: boolean
  readonly generation: PlanGenerationReadModel | undefined
  readonly proposal: PlanProposalReadModel | undefined
  readonly actions: readonly {
    readonly value: TuiPlanAction
    readonly label: string
  }[]
}

export function createPlanReviewOverlay(options: {
  readonly loading?: boolean
  readonly generation: PlanGenerationReadModel | undefined
  readonly proposal: PlanProposalReadModel | undefined
  readonly actions: TuiPlanReviewView["actions"]
  readonly terminalRows: () => number
  readonly theme: SelectListTheme
  readonly onAction: (action: TuiPlanAction) => void
  readonly onCancel: () => void
},
  screen: ScreenLocalization = createScreenLocalization()
): TuiPlanReviewOverlay {
  return new TuiPlanReviewOverlay({
    ...(options.loading === undefined ? {} : { loading: options.loading }),
    ...(options.generation === undefined ? {} : { generation: options.generation }),
    ...(options.proposal === undefined ? {} : { proposal: options.proposal }),
    get actions() {
      return options.actions
    },
    terminalRows: options.terminalRows,
    theme: options.theme,
    onAction: options.onAction,
    onCancel: options.onCancel
  }, screen)
}

export function planActions(
  generation: PlanGenerationReadModel | undefined,
  proposal: PlanProposalReadModel | undefined,
  screen: ScreenLocalization = createScreenLocalization()
): readonly {
  readonly value: TuiPlanAction
  readonly label: string
}[] {
  if (generation?.state === "running") {
    return [
      {
        value: "cancel-generation",
        get label() {
          return screen.t("cancelGeneration")
        }
      },
      {
        value: "close",
        get label() {
          return screen.t("close")
        }
      }
    ]
  }
  if (proposal?.state === "open") {
    return [
      {
        value: "approve",
        get label() {
          return screen.t("approvePlan")
        }
      },
      {
        value: "reject",
        get label() {
          return screen.t("rejectPlan")
        }
      },
      {
        value: "withdraw",
        get label() {
          return screen.t("withdrawPlan")
        }
      },
      {
        value: "edit",
        get label() {
          return screen.t("editPlan")
        }
      },
      ...(generation === undefined
        ? []
        : [{
          value: "dismiss-generation" as const,
          get label() {
            return screen.t("dismissGeneration")
          }
        }
        ]),
      {
        value: "start-generation",
        get label() {
          return screen.t("startNewPlan")
        }
      },
      {
        value: "close",
        get label() {
          return screen.t("close")
        }
      }
    ]
  }
  if (proposal?.state === "approved" && proposal.execution === undefined) {
    return [
      {
        value: "execute",
        get label() {
          return screen.t("executePlan")
        }
      },
      ...(generation === undefined
        ? []
        : [{
          value: "dismiss-generation" as const,
          get label() {
            return screen.t("dismissGeneration")
          }
        }
        ]),
      {
        value: "start-generation",
        get label() {
          return screen.t("startNewPlan")
        }
      },
      {
        value: "close",
        get label() {
          return screen.t("close")
        }
      }
    ]
  }
  if (generation !== undefined) {
    return [
      {
        value: "dismiss-generation",
        get label() {
          return screen.t("dismissGeneration")
        }
      },
      {
        value: "start-generation",
        get label() {
          return screen.t("startNewPlan")
        }
      },
      {
        value: "close",
        get label() {
          return screen.t("close")
        }
      }
    ]
  }
  if (proposal !== undefined) {
    return [
      {
        value: "start-generation",
        get label() {
          return screen.t("startNewPlan")
        }
      },
      {
        value: "close",
        get label() {
          return screen.t("close")
        }
      }
    ]
  }
  return [{
    value: "close",
    get label() {
      return screen.t("close")
    }
  }
  ]
}

export function decisionLabel(decision: "approve" | "reject" | "withdraw",
  screen: ScreenLocalization = createScreenLocalization()
): string {
  return decision === "approve"
    ? screen.t("approve")
    : decision === "reject"
      ? screen.t("reject")
      : screen.t("withdraw")
}

export function decisionPastTense(
  decision: "approve" | "reject" | "withdraw",
  screen: ScreenLocalization = createScreenLocalization()
): string {
  return decision === "approve"
    ? screen.t("approved")
    : decision === "reject"
      ? screen.t("rejected")
      : screen.t("withdrawn")
}
