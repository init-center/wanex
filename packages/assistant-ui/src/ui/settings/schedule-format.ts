import type { TFunction } from "i18next";
import type { ScheduleDefinitionSummary, ScheduleStatus, ScheduleTrigger } from "@wanex/assistant";

function dateTime(value: number, t: TFunction<"settings">, locale: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date)
    : t("unknownTime");
}

export function scheduleTrigger(trigger: ScheduleTrigger, t: TFunction<"settings">, locale: string): string {
  if (trigger.kind === "once") return t("onceAt", { time: dateTime(trigger.at, t, locale) });
  if (trigger.kind === "cron") return t("cronAt", { expression: trigger.expression, zone: trigger.timeZone });
  const minutes = Math.round(trigger.intervalMs / 60_000);
  const duration = trigger.intervalMs < 60_000 ? t("duration.seconds", { count: Math.round(trigger.intervalMs / 1_000) })
    : minutes > 0 && minutes % 1_440 === 0 ? t("duration.days", { count: minutes / 1_440 })
    : minutes > 0 && minutes % 60 === 0 ? t("duration.hours", { count: minutes / 60 })
    : t("duration.minutes", { count: minutes });
  return t("every", { duration, time: dateTime(trigger.anchorAt, t, locale) });
}

export function scheduleNextRun(status: ScheduleStatus, t: TFunction<"settings">, locale: string): string {
  if (status.state === "disabled") return t("scheduleStates.disabled");
  if (status.state === "running") return t("runningNow");
  if (status.state === "retrying") return status.retryAt === undefined ? t("scheduleStates.retrying") : t("retryAt", { time: dateTime(status.retryAt, t, locale) });
  if (status.state === "completed") return t("scheduleStates.completed");
  return status.nextAt === undefined ? t("scheduled") : t("nextAt", { time: dateTime(status.nextAt, t, locale) });
}

export function scheduleOutcome(schedule: ScheduleDefinitionSummary, t: TFunction<"settings">, locale: string): string {
  const outcome = schedule.status.lastOutcome;
  if (outcome === undefined) return t("noRuns");
  if (outcome.kind === "submitted") return t("lastRun", { time: dateTime(outcome.settledAt, t, locale) });
  const reason = outcome.reason === "previous_job_active" ? t("skipReasons.previous_job_active")
    : outcome.reason === "misfire" ? t("skipReasons.misfire")
    : outcome.reason === "superseded" ? t("skipReasons.superseded") : t("skipReasons.policy");
  return t("skipped", { reason });
}
