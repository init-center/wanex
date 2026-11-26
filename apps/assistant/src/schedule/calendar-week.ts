import type { ScheduleCalendarWeekTrigger } from "./model.js";

export function isCalendarWeekTrigger(value: unknown): value is ScheduleCalendarWeekTrigger {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).length !== 6 || v.kind !== "calendarWeek" ||
      typeof v.everyWeeks !== "number" || !Number.isSafeInteger(v.everyWeeks) || v.everyWeeks < 1 || v.everyWeeks > 520 ||
      !Array.isArray(v.weekDays) || !v.weekDays.length || v.weekDays.length > 7 ||
      !v.weekDays.every(day => Number.isInteger(day) && day >= 0 && day <= 6) || new Set(v.weekDays).size !== v.weekDays.length ||
      typeof v.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time) ||
      typeof v.startDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.startDate) ||
      typeof v.timeZone !== "string" || !v.timeZone || v.timeZone.length > 128) return false;
  const start = Date.parse(v.startDate);
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== v.startDate) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: v.timeZone });
    return true;
  } catch { return false; }
}
