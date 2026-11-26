import { validateScheduleExpression, latestOccurrenceAtOrBefore, nextOccurrenceAfter } from "@wanex/assistant/schedule/occurrence"
import { isCalendarWeekTrigger } from "@wanex/assistant/schedule"
import type {
  ScheduleDefinition,
  ScheduleDefinitionSpec,
  ScheduleTrigger,
} from "@wanex/assistant/schedule"

export const DEFAULT_SCHEDULE_MISFIRE_GRACE_MS = 60_000

export type LocalScheduleDueOccurrence =
  | {
      readonly kind: "dispatch"
      readonly occurrenceAt: number
      readonly timing: "on_time" | "misfire"
    }
  | {
      readonly kind: "skip"
      readonly occurrenceAt: number
      readonly reason: "misfire"
    }

export interface LocalScheduleRecurrencePlan {
  readonly due?: LocalScheduleDueOccurrence
  readonly nextAt?: number
}

export function validateLocalScheduleDefinitionSpec(
  definition: ScheduleDefinitionSpec
): void {
  validateLocalScheduleTrigger(definition.trigger)
}

export function validateLocalScheduleTrigger(trigger: ScheduleTrigger): void {
  if (trigger.kind === "calendarWeek" && !isCalendarWeekTrigger(trigger)) throw new Error("Invalid calendar week schedule")
  if (trigger.kind === "cron") validateScheduleExpression(trigger)
}

export function planLocalScheduleRecurrence(request: {
  readonly definition: ScheduleDefinition
  readonly now: number
  readonly misfireGraceMs?: number
}): LocalScheduleRecurrencePlan {
  const now = nonNegativeSafeInteger(request.now, "Schedule planning time")
  const misfireGraceMs = nonNegativeSafeInteger(
    request.misfireGraceMs ?? DEFAULT_SCHEDULE_MISFIRE_GRACE_MS,
    "Schedule misfire grace"
  )
  if (!request.definition.enabled) return {}

  const latest = latestOccurrenceAtOrBefore(request.definition.trigger, now)
  const eligibleLatest =
    latest !== null && occurrenceIsActive(request.definition, latest)
      ? latest
      : null
  const next = nextOccurrenceAfter(
    request.definition.trigger,
    now,
    request.definition.endsAt,
  )
  const due =
    eligibleLatest === null
      ? undefined
      : dueOccurrence(request.definition, eligibleLatest, now, misfireGraceMs)
  return {
    ...(due === undefined ? {} : { due }),
    ...(next === null ? {} : { nextAt: next }),
  }
}

function occurrenceIsActive(
  definition: ScheduleDefinition,
  occurrenceAt: number
): boolean {
  if (definition.endsAt !== undefined && occurrenceAt > definition.endsAt) {
    return false
  }
  return definition.trigger.kind === "once" || occurrenceAt >= definition.updatedAt
}

function dueOccurrence(
  definition: ScheduleDefinition,
  occurrenceAt: number,
  now: number,
  misfireGraceMs: number
): LocalScheduleDueOccurrence {
  const misfired = now - occurrenceAt > misfireGraceMs
  if (!misfired) {
    return { kind: "dispatch", occurrenceAt, timing: "on_time" }
  }
  return definition.misfirePolicy === "fire_once"
    ? { kind: "dispatch", occurrenceAt, timing: "misfire" }
    : { kind: "skip", occurrenceAt, reason: "misfire" }
}

function nonNegativeSafeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer`)
  }
  return value
}
