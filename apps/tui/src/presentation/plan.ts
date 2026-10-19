import { terminalState } from "../i18n/line.js"
import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type {
  PlanGenerationReadModel,
  ReadPlanProposalResult
} from "@wanex/assistant/surface"
import { singleLine } from "../line-session/text.js"

export function renderTuiPlanGeneration(
  generation: PlanGenerationReadModel,
  localization: LineLocalization = createLineLocalization()
): string {
  return [
    localization.t("plan_pLANGENERATION", { ns: "terminalLine" }),
    localization.t("plan_stateSession", { ns: "terminalLine", state: terminalState(generation.state, localization), sessionId: generation.sessionId }),
    localization.t("plan_operation", { ns: "terminalLine", operationId: generation.operationId }),
    ...(generation.proposalId === undefined
      ? []
      : [localization.t("plan_proposal", { ns: "terminalLine", proposalId: generation.proposalId })]),
    ...(generation.error === undefined
      ? []
      : [localization.t("plan_error", { ns: "terminalLine", message: singleLine(generation.error.message) })])
  ].join("\n")
}

export function renderTuiPlanProposal(
  result: ReadPlanProposalResult,
  localization: LineLocalization = createLineLocalization()
): string {
  if (result.kind === "assistant.plan-proposal.no-selection") {
    return localization.t("plan_pLANStateNoSelection", { ns: "terminalLine" })
  }
  if (result.kind === "assistant.plan-proposal.missing") {
    return localization.t("plan_pLANStateMissingProposal", { ns: "terminalLine", proposalId: result.proposalId })
  }
  const proposal = result.proposal
  return [
    localization.t("plan_pLAN", { ns: "terminalLine" }),
    localization.t("plan_stateRevision", { ns: "terminalLine", state: terminalState(proposal.state, localization), revision: proposal.revision }),
    localization.t("plan_proposalSession", { ns: "terminalLine", proposalId: proposal.proposalId, sessionId: proposal.source.sessionId }),
    localization.t("plan_title", { ns: "terminalLine", title: singleLine(proposal.title) }),
    localization.t("plan_summary", { ns: "terminalLine", summary: singleLine(proposal.summary) }),
    ...proposal.steps.map(
      (step, index) =>
        `${index + 1}. [${step.id}] ${singleLine(step.title)}${step.detail === undefined ? "" : ` | ${singleLine(step.detail)}`}`
    ),
    ...(proposal.execution === undefined
      ? []
      : [localization.t("plan_execution", { ns: "terminalLine", jobId: proposal.execution.jobId, jobState: terminalState(proposal.execution.jobState, localization) })])
  ].join("\n")
}
