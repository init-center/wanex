import { terminalState } from "../i18n/line.js"
import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type {
  GoalReadModel,
  ReadGoalResult
} from "@wanex/assistant/surface"
import { singleLine } from "../line-session/text.js"

export function renderTuiGoal(
  result: ReadGoalResult | GoalReadModel,
  localization: LineLocalization = createLineLocalization()
): string {
  if (result.kind === "assistant.goal.no-session") {
    return localization.t("goal_gOALStateNoSession", { ns: "terminalLine", message: localization.resolvedLanguage === "zh-CN" ? localization.t("noSession", { ns: "terminalLine" }) : result.message })
  }
  if (result.kind === "assistant.goal.missing") {
    return localization.t("goal_gOALStateMissing", { ns: "terminalLine", value: result.sessionId === undefined ? "" : localization.t("goal_session", { ns: "terminalLine", sessionId: result.sessionId }) })
  }
  const goal = result.kind === "assistant.goal.found" ? result.goal : result
  const attempts = goal.attempts.flatMap((attempt) => [
    localization.t("goal_attemptTriggerJob", { ns: "terminalLine", attemptNumber: attempt.attemptNumber, trigger: terminalState(attempt.trigger, localization), jobId: attempt.jobId }),
    ...(attempt.review === undefined
      ? []
      : [
          localization.t("goal_review", { ns: "terminalLine", disposition: terminalState(attempt.review.disposition, localization), value: attempt.review.reason === undefined ? "" : ` | ${singleLine(attempt.review.reason)}` })
        ]),
    ...attempt.verifications.map(
      (verification) =>
        localization.t("goal_verification", { ns: "terminalLine", result: terminalState(verification.result, localization), value: verification.reason === undefined ? "" : ` | ${singleLine(verification.reason)}` })
    )
  ])
  return [
    localization.t("goal_gOAL", { ns: "terminalLine" }),
    localization.t("goal_stateRevisionSession", { ns: "terminalLine", state: terminalState(goal.state, localization), revision: goal.revision, sessionId: goal.sessionId }),
    localization.t("goal_goal", { ns: "terminalLine", goalId: goal.goalId }),
    localization.t("goal_objective", { ns: "terminalLine", objective: singleLine(goal.objective) }),
    localization.t("goal_attemptsBlockedLimit", { ns: "terminalLine", attemptCount: goal.attemptCount, maxAttempts: goal.stopPolicy.maxAttempts, maxConsecutiveBlockedAttempts: goal.stopPolicy.maxConsecutiveBlockedAttempts }),
    ...goal.successCriteria.map(
      (criterion, index) =>
        localization.t("goal_criterion", { ns: "terminalLine", value: index + 1, description: singleLine(criterion.description) })
    ),
    ...attempts,
    localization.t("goal_controlsPauseResumeCancel", { ns: "terminalLine", value: goal.canPause ? localization.t("semantic_yes", { ns: "terminalLine" }) : localization.t("semantic_no", { ns: "terminalLine" }), value2: goal.canResume ? localization.t("semantic_yes", { ns: "terminalLine" }) : localization.t("semantic_no", { ns: "terminalLine" }), value3: goal.canCancel ? localization.t("semantic_yes", { ns: "terminalLine" }) : localization.t("semantic_no", { ns: "terminalLine" }) })
  ].join("\n")
}
