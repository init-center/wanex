import { terminalState } from "../i18n/line.js"
import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type { ExecutionReferenceReadResult } from "@wanex/assistant/surface"
import type { TuiRenderedExecutionActivity } from "../model.js"

export function renderTuiExecutionActivity(
  result: ExecutionReferenceReadResult,
  localization: LineLocalization = createLineLocalization()
): TuiRenderedExecutionActivity {
  const lines: string[] = [
    localization.t("execution_executionActivity", { ns: "terminalLine" }),
    localization.t("execution_reference", { ns: "terminalLine", kind: result.reference.kind, id: result.reference.id }),
    localization.t("execution_status", { ns: "terminalLine", kind: terminalState(result.kind, localization) })
  ]
  if (result.kind !== "found") {
    lines.push(
      localization.t("execution_message", { ns: "terminalLine", value: result.kind === localization.t("semantic_missing", { ns: "terminalLine" }) ? localization.t("execution_executionReferenceWasNotFound", { ns: "terminalLine" }) : localization.t("execution_executionReferenceIsNotSupported", { ns: "terminalLine" }) })
    )
    return {
      kind: "tui.execution-activity",
      state: result.kind,
      referenceId: result.reference.id,
      lines,
      text: lines.join("\n")
    }
  }
  const activity = result.activity
  const state = presentationState(activity.state)
  lines.push(localization.t("execution_state", { ns: "terminalLine", state: terminalState(state, localization) }))
  lines.push(localization.t("execution_schedulerState", { ns: "terminalLine", state: terminalState(activity.state, localization) }))
  lines.push(localization.t("execution_jobKind", { ns: "terminalLine", jobKind: activity.jobKind }))
  lines.push(localization.t("execution_attempt", { ns: "terminalLine", attempt: activity.attempt, maxAttempts: activity.maxAttempts }))
  if (activity.failureCategory !== undefined) {
    lines.push(localization.t("execution_failureCategory", { ns: "terminalLine", failureCategory: activity.failureCategory }))
  }
  return {
    kind: "tui.execution-activity",
    state,
    referenceId: result.reference.id,
    schedulerState: activity.state,
    jobKind: activity.jobKind,
    attempt: activity.attempt,
    maxAttempts: activity.maxAttempts,
    lines,
    text: lines.join("\n")
  }
}

function presentationState(
  state: Extract<ExecutionReferenceReadResult, { readonly kind: "found" }>[
    "activity"
  ]["state"]
): TuiRenderedExecutionActivity["state"] {
  switch (state) {
    case "pending":
    case "ready":
      return "submitted"
    case "running":
      return "running"
    case "waiting":
      return "waiting"
    case "retry_scheduled":
      return "retrying"
    case "succeeded":
      return "succeeded"
    case "failed":
      return "failed"
    case "cancelled":
      return "cancelled"
  }
}
