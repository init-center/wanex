import { createLineLocalization, type LineLocalization } from "../../i18n/line.js"
import type { StartGoalRequest } from "@wanex/assistant/surface"
import type { TuiLineCommand } from "./model.js"

export function parseGoalStartCommand(rest: string,
  localization: LineLocalization = createLineLocalization()): TuiLineCommand {
  if (rest.length === 0) {
    return {
      kind: "error",
      message: localization.t("goal_goalStartRequiresAJSONGoalRequest", { ns: "terminalLine" })
    }
  }
  if (rest.length > 128_000) {
    return { kind: "error", message: localization.t("goal_goalStartInputIsTooLarge", { ns: "terminalLine" }) }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rest) as unknown
  } catch {
    return { kind: "error", message: localization.t("goal_goalStartInputMustBeValidJSON", { ns: "terminalLine" }) }
  }
  const input = normalizeGoalStartInput(parsed, localization)
  return typeof input === "string"
    ? { kind: "error", message: input }
    : { kind: "command", name: "goal-start", input }
}

function normalizeGoalStartInput(value: unknown,
  localization: LineLocalization = createLineLocalization()): StartGoalRequest | string {
  if (!isRecord(value)) return localization.t("goal_goalStartInputMustBeAJSONObject", { ns: "terminalLine" })
  const objective = requiredGoalText(value.objective, "objective", 32_768, localization)
  if (!objective.ok) return objective.message
  const criteria = goalTextList(value.successCriteria, "successCriteria", true, localization)
  if (typeof criteria === "string") return criteria
  const boundaries = goalTextList(value.boundaries, "boundaries", false, localization)
  if (typeof boundaries === "string") return boundaries
  const constraints = goalTextList(value.constraints, "constraints", false, localization)
  if (typeof constraints === "string") return constraints
  const sessionId = optionalGoalIdentity(value.sessionId, "sessionId", localization)
  if (!sessionId.ok) return sessionId.message
  const stopPolicy = normalizeGoalStopPolicy(value.stopPolicy, localization)
  if (typeof stopPolicy === "string") return stopPolicy
  return {
    objective: objective.value,
    successCriteria: criteria,
    boundaries,
    constraints,
    ...(sessionId.value === undefined ? {} : { sessionId: sessionId.value }),
    ...(stopPolicy === undefined ? {} : { stopPolicy })
  }
}

function normalizeGoalStopPolicy(
  value: unknown,
  localization: LineLocalization = createLineLocalization()
): StartGoalRequest["stopPolicy"] | string {
  if (value === undefined) return undefined
  if (!isRecord(value)) return localization.t("goal_stopPolicyMustBeAnObject", { ns: "terminalLine" })
  const maxAttempts = optionalBoundedGoalInteger(value.maxAttempts, "maxAttempts", localization)
  if (typeof maxAttempts === "string") return maxAttempts
  const maxBlocked = optionalBoundedGoalInteger(
    value.maxConsecutiveBlockedAttempts,
    "maxConsecutiveBlockedAttempts", localization
  )
  if (typeof maxBlocked === "string") return maxBlocked
  if (
    maxAttempts !== undefined &&
    maxBlocked !== undefined &&
    maxBlocked > maxAttempts
  ) {
    return localization.t("goal_maxConsecutiveBlockedAttemptsMustNotExceedMaxAttempts", { ns: "terminalLine" })
  }
  const deadlineAt = optionalPositiveGoalInteger(value.deadlineAt, "deadlineAt", localization)
  if (typeof deadlineAt === "string") return deadlineAt
  const budget = normalizeGoalBudget(value.budget, localization)
  if (typeof budget === "string") return budget
  return {
    ...(maxAttempts === undefined ? {} : { maxAttempts }),
    ...(maxBlocked === undefined
      ? {}
      : { maxConsecutiveBlockedAttempts: maxBlocked }),
    ...(deadlineAt === undefined ? {} : { deadlineAt }),
    ...(budget === undefined ? {} : { budget })
  }
}

function normalizeGoalBudget(
  value: unknown,
  localization: LineLocalization = createLineLocalization()
): NonNullable<StartGoalRequest["stopPolicy"]>["budget"] | string | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) return localization.t("goal_budgetMustBeAnObject", { ns: "terminalLine" })
  const fields = ["tokens", "costMicros", "wallTimeMs", "toolCalls"] as const
  const budget: Record<string, number> = {}
  for (const field of fields) {
    const amount = optionalPositiveGoalInteger(value[field], `budget.${field}`, localization)
    if (typeof amount === "string") return amount
    if (amount !== undefined) budget[field] = amount
  }
  return budget
}

function requiredGoalText(
  value: unknown,
  field: string,
  maxLength: number,
  localization: LineLocalization = createLineLocalization()
):
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly message: string } {
  if (typeof value !== "string") {
    return { ok: false, message: localization.t("goal_mustBeAString", { ns: "terminalLine", field: field }) }
  }
  const normalized = value.trim()
  if (normalized.length === 0) {
    return { ok: false, message: localization.t("goal_mustNotBeEmpty", { ns: "terminalLine", field: field }) }
  }
  if (normalized.length > maxLength) {
    return { ok: false, message: localization.t("goal_isTooLong", { ns: "terminalLine", field: field }) }
  }
  return { ok: true, value: normalized }
}

function goalTextList(
  value: unknown,
  field: string,
  required: boolean,
  localization: LineLocalization = createLineLocalization()
): readonly string[] | string {
  if (value === undefined && !required) return []
  if (!Array.isArray(value)) return localization.t("goal_mustBeAnArrayOfStrings", { ns: "terminalLine", field: field })
  if (value.length > 64) return localization.t("goal_exceeds64Items", { ns: "terminalLine", field: field })
  const values: string[] = []
  for (const item of value) {
    const normalized = requiredGoalText(item, field, 4_096, localization)
    if (!normalized.ok) return normalized.message
    values.push(normalized.value)
  }
  if (required && values.length === 0) return localization.t("goal_mustNotBeEmpty", { ns: "terminalLine", field: field })
  return values
}

function optionalGoalIdentity(
  value: unknown,
  field: string,
  localization: LineLocalization = createLineLocalization()
):
  | { readonly ok: true; readonly value: string | undefined }
  | { readonly ok: false; readonly message: string } {
  if (value === undefined) return { ok: true, value: undefined }
  if (typeof value !== "string") {
    return { ok: false, message: localization.t("goal_mustBeAString", { ns: "terminalLine", field: field }) }
  }
  const normalized = value.trim()
  if (normalized.length === 0 || normalized.length > 512) {
    return {
      ok: false,
      message: localization.t("goal_mustContain1512Characters", { ns: "terminalLine", field: field })
    }
  }
  return { ok: true, value: normalized }
}

function optionalBoundedGoalInteger(
  value: unknown,
  field: string,
  localization: LineLocalization = createLineLocalization()
): number | string | undefined {
  const parsed = optionalPositiveGoalInteger(value, field, localization)
  if (typeof parsed === "number" && parsed > 100) {
    return localization.t("goal_mustNotExceed100", { ns: "terminalLine", field: field })
  }
  return parsed
}

function optionalPositiveGoalInteger(
  value: unknown,
  field: string,
  localization: LineLocalization = createLineLocalization()
): number | string | undefined {
  if (value === undefined) return undefined
  return Number.isSafeInteger(value) && (value as number) > 0
    ? value as number
    : localization.t("goal_mustBeAPositiveInteger", { ns: "terminalLine", field: field })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
