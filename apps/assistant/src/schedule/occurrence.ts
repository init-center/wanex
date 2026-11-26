import { Cron } from "croner"
import { isCalendarWeekTrigger } from "./calendar-week.js"
import type { ScheduleCalendarWeekTrigger, ScheduleTrigger } from "./model.js"

const CRON_MODE = "5-or-6-parts" as const
const MAX_DATE_MS = 8_640_000_000_000_000

export function latestOccurrenceAtOrBefore(
  trigger: ScheduleTrigger,
  at: number
): number | null {
  const reference = nonNegativeSafeInteger(at, "Schedule occurrence reference")
  if (trigger.kind === "once") return trigger.at <= reference ? trigger.at : null
  if (trigger.kind === "interval") {
    if (reference < trigger.anchorAt) return null
    const steps = Math.floor(
      (reference - trigger.anchorAt) / trigger.intervalMs
    )
    return safeOccurrence(trigger.anchorAt, steps, trigger.intervalMs)
  }

  if (trigger.kind === "calendarWeek") return calendarWeekOccurrence(trigger, reference, false)
  const cron = createCron(trigger)
  const nextSecondBoundary =
    Math.floor(reference / 1_000) * 1_000 + 1_000
  if (nextSecondBoundary > MAX_DATE_MS) return null
  return cron.previousRuns(1, new Date(nextSecondBoundary))[0]?.getTime() ?? null
}

export function nextOccurrenceAfter(
  trigger: ScheduleTrigger,
  after: number,
  endsAt?: number
): number | null {
  const reference = nonNegativeSafeInteger(after, "Schedule occurrence reference")
  const limit = endsAt === undefined ? undefined : nonNegativeSafeInteger(endsAt, "Schedule end time")
  const bounded = (value: number | null): number | null =>
    value === null || (limit !== undefined && value > limit) ? null : value
  if (trigger.kind === "once") return bounded(trigger.at > reference ? trigger.at : null)
  if (trigger.kind === "interval") {
    if (reference < trigger.anchorAt) return bounded(trigger.anchorAt)
    const steps = Math.floor(
      (reference - trigger.anchorAt) / trigger.intervalMs
    ) + 1
    return bounded(safeOccurrence(trigger.anchorAt, steps, trigger.intervalMs))
  }
  if (reference > MAX_DATE_MS) return null
  if (trigger.kind === "calendarWeek") return bounded(calendarWeekOccurrence(trigger, reference, true))
  return bounded(createCron(trigger).nextRun(new Date(reference))?.getTime() ?? null)
}

export function validateScheduleExpression(trigger: Extract<ScheduleTrigger, { kind: "cron" }>): void {
  createCron(trigger).nextRun(new Date(0))
}

function createCron(trigger: Extract<ScheduleTrigger, { kind: "cron" }>): Cron {
  return new Cron(trigger.expression, {
    timezone: trigger.timeZone,
    paused: true,
    mode: CRON_MODE,
  })
}

function safeOccurrence(
  anchorAt: number,
  steps: number,
  intervalMs: number
): number | null {
  const value = anchorAt + steps * intervalMs
  return Number.isSafeInteger(value) ? value : null
}

function nonNegativeSafeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer`)
  }
  return value
}

// Week zero starts on the Monday containing startDate in the rule's time zone.
// Croner resolves wall times (including DST) just as it does for ordinary weekly rules.
function calendarWeekOccurrence(rule: ScheduleCalendarWeekTrigger, reference: number, forward: boolean): number | null {
  if (!isCalendarWeekTrigger(rule)) throw new Error("Invalid calendar week schedule");
  const dayMs = 86_400_000;
  const weekMs = 7 * dayMs;
  const start = Date.parse(rule.startDate);
  const monday = start - ((new Date(start).getUTCDay() + 6) % 7) * dayMs;
  const [hour, minute] = rule.time.split(":").map(Number);
  const cron = createCron({ kind: "cron", timeZone: rule.timeZone, expression: `${minute} ${hour} * * ${rule.weekDays.join(",")}` });
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: rule.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  // One UTC day of padding includes midnight on either side of the date line.
  let cursor = forward ? Math.max(reference, start - dayMs) : Math.floor(reference / 1000) * 1000 + 1000;
  while (cursor >= start - dayMs && cursor <= MAX_DATE_MS) {
    const occurrence = forward ? cron.nextRun(new Date(cursor)) : cron.previousRuns(1, new Date(cursor))[0];
    if (!occurrence) return null;
    const civil = Date.parse(date.format(occurrence));
    if (civil < start && !forward) return null;
    const week = Math.floor((civil - monday) / weekMs);
    const remainder = week % rule.everyWeeks;
    if (civil >= start && remainder === 0) return occurrence.getTime();
    cursor = occurrence.getTime();
    if (remainder > 0) {
      cursor = forward
        ? Math.max(cursor, monday + (week + rule.everyWeeks - remainder) * weekMs - dayMs)
        : Math.min(cursor, monday + (week - remainder + 1) * weekMs + dayMs);
    }
  }
  return null;
}
