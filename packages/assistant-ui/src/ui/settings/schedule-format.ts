import type { TFunction } from "i18next";
import type {
  ScheduleDefinitionSummary,
  ScheduleRunRecord,
  ScheduleStatus,
  ScheduleTrigger,
} from "@wanex/assistant";

export function cronSchedule(expression: string): {
  readonly frequency: "daily" | "weekdays" | "weekly" | "monthly";
  readonly time: string;
  readonly weekDays?: number[];
  readonly monthDay?: number | "last";
} | undefined {
  const match = /^(\d{1,2}) (\d{1,2}) (\*|L|[1-9]|[12]\d|3[01]) \* (\*|1-5|[0-6](?:,[0-6])*)$/.exec(expression);
  if (!match || Number(match[1]) > 59 || Number(match[2]) > 23) return;
  const time = `${match[2]!.padStart(2, "0")}:${match[1]!.padStart(2, "0")}`;
  if (match[3] !== "*") {
    return match[4] === "*"
      ? { time, frequency: "monthly", monthDay: match[3] === "L" ? "last" : Number(match[3]) }
      : undefined;
  }
  if (match[4] === "*") return { time, frequency: "daily" };
  if (match[4] === "1-5") return { time, frequency: "weekdays" };
  return { time, frequency: "weekly", weekDays: match[4]!.split(",").map(Number) };
}

export function weekdayName(day: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(Date.UTC(2023, 0, 1 + day));
}

export function formatTimeZoneOffset(timeZone: string, now = Date.now()): string {
  try {
    const parts = new Intl.DateTimeFormat("en", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(now);
    const offset = parts.find((part) => part.type === "timeZoneName")?.value ?? "UTC";
    return offset === "GMT" ? "UTC+00:00" : offset.replace(/^GMT/u, "UTC");
  } catch {
    return "UTC";
  }
}

export function formatTimeZoneOption(timeZone: string): string {
  return `${formatTimeZoneOffset(timeZone)} · ${timeZone}`;
}

export function formatScheduleDateTime(value: number, t: TFunction<"settings">, locale: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date)
    : t("unknownTime");
}

function formatCompactDateTime(value: number, t: TFunction<"settings">, locale: string, now = Date.now()): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return t("unknownTime");
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale, {
    ...(sameYear ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function formatDateOnly(value: number, t: TFunction<"settings">, locale: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date)
    : t("unknownTime");
}

export function relativeTimeHint(value: number, locale: string, now = Date.now()): string | undefined {
  if (!Number.isFinite(value)) return undefined;
  const diffMs = value - now;
  const absMs = Math.abs(diffMs);
  if (absMs > 24 * 3_600_000) return undefined;
  try {
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
    if (absMs < 60_000) return rtf.format(Math.round(diffMs / 1_000), "second");
    if (absMs < 3_600_000) return rtf.format(Math.round(diffMs / 60_000), "minute");
    return rtf.format(Math.round(diffMs / 3_600_000), "hour");
  } catch {
    return undefined;
  }
}

export function scheduleTrigger(
  trigger: ScheduleTrigger,
  t: TFunction<"settings">,
  locale: string,
  endsAt?: number,
  omitLocalZone = false,
): string {
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const hideZone = omitLocalZone && "timeZone" in trigger && trigger.timeZone === localZone;
  let base: string;
  if (trigger.kind === "once") {
    base = t("onceAt", { time: formatCompactDateTime(trigger.at, t, locale) });
  } else if (trigger.kind === "calendarWeek") {
    const days = trigger.weekDays.map(day => weekdayName(day, locale)).join(locale.startsWith("zh") ? "、" : ", ");
    base = hideZone
      ? t("weeklyCadence", { weeks: trigger.everyWeeks, days, time: trigger.time, zone: "" }).replace(/\s*·\s*$/u, "")
      : t("weeklyCadence", { weeks: trigger.everyWeeks, days, time: trigger.time, zone: trigger.timeZone });
  } else if (trigger.kind === "cron") {
    const preset = cronSchedule(trigger.expression);
    if (preset) {
      const frequency = preset.weekDays
        ? preset.weekDays.map(day => weekdayName(day, locale)).join(locale.startsWith("zh") ? "、" : ", ")
        : preset.monthDay === "last"
          ? t("monthlyOnLast")
          : preset.monthDay
            ? t("monthlyOn", { day: preset.monthDay })
            : t(preset.frequency);
      base = hideZone
        ? `${frequency} ${preset.time}`
        : t("schedulePresetAt", { frequency, time: preset.time, zone: trigger.timeZone });
    } else {
      base = hideZone
        ? `Cron · ${trigger.expression}`
        : t("cronAt", { expression: trigger.expression, zone: trigger.timeZone });
    }
  } else {
    const minutes = Math.round(trigger.intervalMs / 60_000);
    const duration = trigger.intervalMs < 60_000
      ? t("duration.seconds", { count: Math.round(trigger.intervalMs / 1_000) })
      : minutes > 0 && minutes % 1_440 === 0
        ? t("duration.days", { count: minutes / 1_440 })
        : minutes > 0 && minutes % 60 === 0
          ? t("duration.hours", { count: minutes / 60 })
          : t("duration.minutes", { count: minutes });
    base = t("every", { duration, time: formatCompactDateTime(trigger.anchorAt, t, locale) });
  }
  return endsAt === undefined
    ? base
    : `${base} · ${t("endsOn", { date: formatDateOnly(endsAt, t, locale) })}`;
}

export function scheduleNextRun(status: ScheduleStatus, t: TFunction<"settings">, locale: string): string {
  if (status.state === "disabled") return t("scheduleStates.disabled");
  if (status.state === "running") {
    if (status.lastOutcome?.executionState === "waiting") {
      return t("scheduleExecutionStates.waiting");
    }
    return t("runningNow");
  }
  if (status.state === "retrying") {
    return status.retryAt === undefined
      ? t("scheduleStates.retrying")
      : t("retryAt", { time: formatCompactDateTime(status.retryAt, t, locale) });
  }
  if (status.state === "completed") return t("scheduleStates.completed");
  if (status.nextAt === undefined) return t("scheduled");
  const relative = relativeTimeHint(status.nextAt, locale);
  return t("nextAt", { time: relative ?? formatCompactDateTime(status.nextAt, t, locale) });
}

export function scheduleOutcomeTone(
  schedule: ScheduleDefinitionSummary,
): "failed" | "waiting" | "succeeded" | "skipped" | undefined {
  const outcome = schedule.status.lastOutcome;
  if (outcome === undefined) return undefined;
  if (outcome.kind === "skipped") return "skipped";
  switch (outcome.executionState) {
    case "failed":
    case "recovery_required":
      return "failed";
    case "waiting":
    case "interrupted":
    case "cancelled":
      return "waiting";
    case "succeeded":
      return "succeeded";
    default:
      return undefined;
  }
}

export function scheduleOutcome(schedule: ScheduleDefinitionSummary, t: TFunction<"settings">, locale: string): string {
  const outcome = schedule.status.lastOutcome;
  if (outcome === undefined) return t("noRuns");
  if (outcome.kind === "submitted") {
    const timestamp = outcome.finishedAt ?? outcome.settledAt;
    const time = relativeTimeHint(timestamp, locale) ?? formatCompactDateTime(timestamp, t, locale);
    switch (outcome.executionState) {
      case "succeeded":
        return t("lastRunSucceeded", { time });
      case "failed":
        return outcome.errorMessage
          ? t("lastRunFailedWithReason", { reason: outcome.errorMessage })
          : t("lastRunFailed", { time });
      case "waiting":
        return t("lastRunWaiting", { time });
      case "cancelled":
        return t("lastRunCancelled", { time });
      case "interrupted":
        return t("lastRunInterrupted", { time });
      case "recovery_required":
        return t("lastRunRecovery", { time });
      default:
        return t("lastRun", { time });
    }
  }
  const reason = outcome.reason === "previous_job_active" ? t("skipReasons.previous_job_active")
    : outcome.reason === "misfire" ? t("skipReasons.misfire")
    : outcome.reason === "superseded" ? t("skipReasons.superseded")
    : outcome.reason === "manual_skip" ? t("skipReasons.manual_skip") : t("skipReasons.policy");
  return t("skipped", { reason });
}

export function scheduleRunStateLabel(run: ScheduleRunRecord, t: TFunction<"settings">): string {
  if (run.state === "pending") return t("scheduleStates.running");
  if (run.state === "skipped") {
    const reason = run.reason === "previous_job_active" ? t("skipReasons.previous_job_active")
      : run.reason === "misfire" ? t("skipReasons.misfire")
      : run.reason === "superseded" ? t("skipReasons.superseded")
      : run.reason === "manual_skip" ? t("skipReasons.manual_skip") : t("skipReasons.policy");
    return t("skipped", { reason });
  }
  if (run.executionState !== undefined) {
    return t(`scheduleExecutionStates.${run.executionState}`);
  }
  return t("scheduleExecutionStates.succeeded");
}
