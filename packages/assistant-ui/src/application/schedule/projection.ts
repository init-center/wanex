import type {
  ScheduleDefinitionSummary,
  ScheduleStatus,
  ScheduleTrigger,
} from "@wanex/assistant"
import type {
  ScheduleActionOutput,
  ScheduleSettingsViewModel,
  Snapshot,
} from "../model.js"
import type { DispatchedAction } from "../actions/dispatch.js"

export function projectScheduleSettings(
  result: Snapshot["scheduleList"],
): ScheduleSettingsViewModel {
  if (!result.ok) {
    return {
      state: "failed",
      schedules: [],
      message: result.error.message,
    }
  }
  return {
    state: result.value.availability.state === "ready"
      ? "ready"
      : "unavailable",
    schedules: result.value.schedules,
    ...(result.value.nextCursor === undefined
      ? {}
      : { nextCursor: result.value.nextCursor }),
    availability: result.value.availability,
    ...(result.value.availability.state === "unavailable"
      ? { message: "Schedules are not configured for this host." }
      : {}),
  }
}

export function formatScheduleTrigger(trigger: ScheduleTrigger): string {
  switch (trigger.kind) {
    case "once":
      return `Once · ${formatDateTime(trigger.at)}`
    case "interval":
      return `Every ${formatDuration(trigger.intervalMs)} · starts ${formatDateTime(trigger.anchorAt)}`
    case "calendarWeek":
      return `Every ${trigger.everyWeeks} weeks · ${trigger.time} · ${trigger.timeZone}`
    case "cron":
      return `Cron · ${trigger.expression} · ${trigger.timeZone}`
  }
}

export function formatScheduleNextRun(status: ScheduleStatus): string {
  if (status.state === "disabled") return "Disabled"
  if (status.state === "running") return "Running now"
  if (status.state === "retrying") {
    return status.retryAt === undefined
      ? "Retrying"
      : `Retry at ${formatDateTime(status.retryAt)}`
  }
  if (status.state === "completed") return "Completed"
  return status.nextAt === undefined
    ? "Scheduled"
    : `Next · ${formatDateTime(status.nextAt)}`
}

export function formatScheduleOutcome(
  schedule: ScheduleDefinitionSummary,
): string {
  const outcome = schedule.status.lastOutcome
  if (outcome === undefined) return "No runs yet"
  if (outcome.kind === "submitted") {
    return `Last run · ${formatDateTime(outcome.settledAt)}`
  }
  return `Skipped · ${formatSkipReason(outcome.reason)}`
}

export function formatDateTime(value: number): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return "Unknown time"
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date)
}

export function formatDuration(intervalMs: number): string {
  if (intervalMs < 60_000) {
    const seconds = Math.round(intervalMs / 1_000)
    return `${seconds} second${seconds === 1 ? "" : "s"}`
  }
  const minutes = Math.round(intervalMs / 60_000)
  if (minutes > 0 && minutes % (60 * 24) === 0) {
    return `${minutes / (60 * 24)} day${minutes === 60 * 24 ? "" : "s"}`
  }
  if (minutes > 0 && minutes % 60 === 0) {
    return `${minutes / 60} hour${minutes === 60 ? "" : "s"}`
  }
  return `${minutes} minute${minutes === 1 ? "" : "s"}`
}

export function projectScheduleActionOutput(
  dispatched: DispatchedAction,
): ScheduleActionOutput | undefined {
  if (!dispatched.envelope.ok) return undefined
  switch (dispatched.action) {
    case "read-schedule":
      return { kind: "web.schedule-action", action: dispatched.action, result: dispatched.envelope.value }
    case "list-schedule-runs":
      return { kind: "web.schedule-action", action: dispatched.action, result: dispatched.envelope.value }
    case "run-schedule-now":
      return { kind: "web.schedule-action", action: dispatched.action, result: dispatched.envelope.value }
    case "skip-schedule-next":
      return { kind: "web.schedule-action", action: dispatched.action, result: dispatched.envelope.value }
    case "load-more-schedules":
      return { kind: "web.schedule-action", action: dispatched.action, result: dispatched.envelope.value }
    case "create-schedule":
    case "replace-schedule":
    case "set-schedule-enabled":
    case "remove-schedule":
      return { kind: "web.schedule-action", action: dispatched.action, result: dispatched.envelope.value }
    default:
      return undefined
  }
}

function formatSkipReason(reason: string | undefined): string {
  switch (reason) {
    case "previous_job_active":
      return "previous run active"
    case "misfire":
      return "missed window"
    case "superseded":
      return "superseded"
    case "manual_skip":
      return "manually skipped"
    default:
      return "policy"
  }
}
