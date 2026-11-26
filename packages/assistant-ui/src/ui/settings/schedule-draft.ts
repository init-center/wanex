import type { ScheduleDefinition, ScheduleDefinitionInput, ScheduleSessionPolicy, ScheduleTrigger } from "@wanex/assistant";
import { validateScheduleExpression } from "@wanex/assistant/schedule/occurrence";
import { SettingsDisplayError } from "./messages.js";
import { cronSchedule } from "./schedule-format.js";

export type ScheduleFrequency = "daily" | "weekdays" | "weekly" | "monthly" | "once" | "interval" | "calendarWeek" | "expression"
type IntervalUnit = "seconds" | "minutes" | "hours" | "days"
export type SessionMode = ScheduleSessionPolicy["kind"]
type ModelMode = "active" | "pinned"

export interface ScheduleFormState {
  readonly scheduleId?: string
  readonly revision?: number
  readonly createIdempotencyKey?: string
  readonly title: string
  readonly prompt: string
  readonly frequency: ScheduleFrequency
  readonly time: string
  readonly weekDays: readonly number[]
  readonly everyWeeks: string
  readonly startDate: string
  readonly monthDay: number | "last"
  readonly savedAnchor?: number
  readonly savedEndsAt?: number
  readonly endDate: string
  readonly onceAt: string
  readonly intervalAnchorAt: string
  readonly intervalValue: string
  readonly intervalUnit: IntervalUnit
  readonly cronExpression: string
  readonly timeZone: string
  readonly sessionMode: SessionMode
  readonly reuseSessionId: string
  readonly modelMode: ModelMode
  readonly pinnedEndpointId: string
  readonly assistantId: string
  readonly pushChannelId: string
  readonly misfirePolicy: "fire_once" | "skip"
  readonly enabled: boolean
}

export function createForm(request: {
  readonly currentSessionId: string | undefined
  readonly activeEndpointId: string | undefined
}): ScheduleFormState {
  const now = Date.now() + 5 * 60_000
  return {
    createIdempotencyKey: createRequestId(),
    title: "",
    prompt: "",
    frequency: "daily",
    time: "09:00",
    weekDays: [1],
    everyWeeks: "2",
    startDate: timestampToInput(Date.now()).slice(0, 10),
    monthDay: 1,
    endDate: "",
    onceAt: timestampToInput(now).slice(0, 16),
    intervalAnchorAt: timestampToInput(now).slice(0, 16),
    intervalValue: "1",
    intervalUnit: "hours",
    cronExpression: "",
    timeZone: localTimeZone(),
    sessionMode: "isolated",
    reuseSessionId: request.currentSessionId ?? "",
    modelMode: "active",
    pinnedEndpointId: request.activeEndpointId ?? "",
    assistantId: "",
    pushChannelId: "",
    misfirePolicy: "skip",
    enabled: true,
  }
}

export function formFromDefinition(
  definition: ScheduleDefinition,
  pushChannelId = "",
): ScheduleFormState {
  const trigger = definition.trigger
  const preset = trigger.kind === "cron" ? cronSchedule(trigger.expression) : undefined;
  const interval = trigger.kind === "interval" ? intervalFields(trigger.intervalMs) : undefined
  return {
    scheduleId: definition.scheduleId,
    ...(trigger.kind === "once" ? { savedAnchor: trigger.at } : trigger.kind === "interval" ? { savedAnchor: trigger.anchorAt } : {}),
    ...(definition.endsAt === undefined ? {} : { savedEndsAt: definition.endsAt }),
    revision: definition.revision,
    title: definition.title ?? "",
    prompt: definition.prompt,
    frequency: trigger.kind === "cron" ? preset?.frequency ?? "expression" : trigger.kind,
    time: trigger.kind === "calendarWeek" ? trigger.time : preset?.time ?? "09:00",
    weekDays: trigger.kind === "calendarWeek" ? trigger.weekDays : preset?.weekDays ?? [1],
    everyWeeks: trigger.kind === "calendarWeek" ? String(trigger.everyWeeks) : "2",
    startDate: trigger.kind === "calendarWeek" ? trigger.startDate : timestampToInput(Date.now()).slice(0, 10),
    monthDay: preset?.monthDay ?? 1,
    endDate: definition.endsAt === undefined ? "" : timestampToInput(definition.endsAt).slice(0, 10),
    onceAt: trigger.kind === "once" ? timestampToInput(trigger.at) : timestampToInput(Date.now() + 300_000).slice(0, 16),
    intervalAnchorAt: trigger.kind === "interval" ? timestampToInput(trigger.anchorAt) : timestampToInput(Date.now() + 300_000).slice(0, 16),
    intervalValue: interval?.value ?? "1",
    intervalUnit: interval?.unit ?? "hours",
    cronExpression: trigger.kind === "cron" ? trigger.expression : "",
    timeZone: "timeZone" in trigger ? trigger.timeZone : localTimeZone(),
    sessionMode: definition.sessionPolicy.kind,
    reuseSessionId: definition.sessionPolicy.kind === "reuse" ? definition.sessionPolicy.sessionId : "",
    modelMode: definition.modelPolicy.kind,
    pinnedEndpointId: definition.modelPolicy.kind === "pinned" ? definition.modelPolicy.endpointId : "",
    assistantId: definition.assistantId ?? "",
    pushChannelId,
    misfirePolicy: definition.misfirePolicy,
    enabled: definition.enabled,
  }
}

export function duplicateFormFromDefinition(
  definition: ScheduleDefinition,
  copyTitle: string,
  pushChannelId = "",
): ScheduleFormState {
  const { scheduleId: _scheduleId, revision: _revision, ...rest } = formFromDefinition(
    definition,
    pushChannelId,
  );
  return {
    ...rest,
    createIdempotencyKey: createRequestId(),
    title: copyTitle,
    enabled: true,
  };
}

export function endsAtFromForm(form: ScheduleFormState): number | undefined {
  if (form.frequency === "once") return undefined;
  const trimmed = form.endDate.trim();
  if (trimmed.length === 0) return undefined;
  if (form.savedEndsAt !== undefined && timestampToInput(form.savedEndsAt).slice(0, 10) === trimmed) {
    return form.savedEndsAt;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) throw new SettingsDisplayError({ key: "validDate" });
  const parsed = Date.parse(`${trimmed}T23:59:59.999`);
  if (!Number.isFinite(parsed) || timestampToInput(parsed).slice(0, 10) !== trimmed) {
    throw new SettingsDisplayError({ key: "validDate" });
  }
  return parsed;
}

export function triggerFromForm(form: ScheduleFormState): ScheduleTrigger {
  if (form.frequency === "once") return { kind: "once", at: inputToTimestamp(form.onceAt, form.savedAnchor) };
  if (form.frequency === "interval") return { kind: "interval", anchorAt: inputToTimestamp(form.intervalAnchorAt, form.savedAnchor), intervalMs: intervalMilliseconds(form.intervalValue, form.intervalUnit) };
  if (form.frequency !== "expression" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(form.time)) throw new SettingsDisplayError({ key: "validTime" });
  if (form.frequency === "calendarWeek") {
    if (!form.weekDays.length) throw new SettingsDisplayError({ key: "pickWeekday" });
    const everyWeeks = Number(form.everyWeeks);
    if (!Number.isSafeInteger(everyWeeks) || everyWeeks < 1 || everyWeeks > 520) throw new SettingsDisplayError({ key: "weekRange" });
    const date = Date.parse(form.startDate);
    if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== form.startDate) throw new SettingsDisplayError({ key: "validDate" });
    return { kind: "calendarWeek", everyWeeks, startDate: form.startDate, weekDays: form.weekDays, time: form.time, timeZone: form.timeZone };
  }
  let expression = form.cronExpression.trim();
  if (form.frequency !== "expression") {
    const [hour, minute] = form.time.split(":").map(Number);
    if (form.frequency === "weekly" && !form.weekDays.length) throw new SettingsDisplayError({ key: "pickWeekday" });
    const days = form.frequency === "weekly" ? form.weekDays.join(",") : form.frequency === "weekdays" ? "1-5" : "*";
    const dayOfMonth = form.frequency === "monthly" ? (form.monthDay === "last" ? "L" : form.monthDay) : "*";
    // Keep the saved spelling when the visual fields still describe the same rule.
    const previous = cronSchedule(expression);
    const same = previous?.frequency === form.frequency && previous.time === form.time &&
      (form.frequency !== "weekly" || previous.weekDays?.join(",") === days) &&
      (form.frequency !== "monthly" || previous.monthDay === form.monthDay);
    if (!same) expression = `${minute} ${hour} ${dayOfMonth} * ${days}`;
  }
  return { kind: "cron", expression, timeZone: form.timeZone.trim() };
}

export function definitionFromForm(form: ScheduleFormState): ScheduleDefinitionInput {
  const trigger = triggerFromForm(form);
  const endsAt = endsAtFromForm(form);
  if (trigger.kind === "once" && form.enabled && trigger.at <= Date.now() && (form.savedAnchor !== trigger.at || !form.scheduleId)) throw new SettingsDisplayError({ key: "pastScheduleTime" });
  if (trigger.kind === "cron") {
    try { validateScheduleExpression(trigger); }
    catch { throw new SettingsDisplayError({ key: "invalidScheduleRule" }); }
  }
  const sessionPolicy: ScheduleSessionPolicy =
    form.sessionMode === "reuse"
      ? { kind: "reuse", sessionId: form.reuseSessionId }
      : form.sessionMode === "new_each_run"
        ? { kind: "new_each_run" }
        : { kind: "isolated" };
  return {
    ...(form.title.trim().length === 0 ? {} : { title: form.title.trim() }),
    prompt: form.prompt.trim(),
    enabled: form.enabled,
    trigger,
    ...(endsAt === undefined ? {} : { endsAt }),
    sessionPolicy,
    modelPolicy: form.modelMode === "pinned"
      ? { kind: "pinned", endpointId: form.pinnedEndpointId }
      : { kind: "active" },
    ...(form.assistantId.trim().length === 0 ? {} : { assistantId: form.assistantId.trim() }),
    misfirePolicy: form.misfirePolicy,
  }
}

function intervalFields(intervalMs: number): { readonly value: string; readonly unit: IntervalUnit } {
  if (intervalMs % 86_400_000 === 0) return { value: String(intervalMs / 86_400_000), unit: "days" }
  if (intervalMs % 3_600_000 === 0) return { value: String(intervalMs / 3_600_000), unit: "hours" }
  if (intervalMs % 60_000 === 0) return { value: String(intervalMs / 60_000), unit: "minutes" }
  return { value: String(intervalMs / 1_000), unit: "seconds" }
}

function intervalMilliseconds(value: string, unit: IntervalUnit): number {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount <= 0) throw new SettingsDisplayError({ key: "positiveInterval" })
  const multiplier: Record<IntervalUnit, number> = {
    seconds: 1_000,
    minutes: 60_000,
    hours: 3_600_000,
    days: 86_400_000,
  }
  const milliseconds = amount * multiplier[unit]
  if (milliseconds < 1_000) throw new SettingsDisplayError({ key: "minimumInterval" });
  if (!Number.isSafeInteger(milliseconds)) throw new SettingsDisplayError({ key: "intervalTooLarge" })
  return milliseconds
}

export function requiredRevision(form: ScheduleFormState): number {
  if (form.revision === undefined) throw new SettingsDisplayError({ key: "missingRevision" })
  return form.revision
}

export function requiredCreateIdempotencyKey(form: ScheduleFormState): string {
  if (form.createIdempotencyKey === undefined) {
    throw new SettingsDisplayError({ key: "missingCreateIdentity" })
  }
  return form.createIdempotencyKey
}

function timestampToInput(value: number): string {
  const date = new Date(value)
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, -1)
}

function inputToTimestamp(value: string, savedAnchor?: number): number {
  if (savedAnchor !== undefined && timestampToInput(savedAnchor) === value) return savedAnchor;
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{3})?)?$/.test(value)) throw new SettingsDisplayError({ key: "validDate" });
  const timestamp = new Date(value).getTime()
  if (!Number.isFinite(timestamp) || !timestampToInput(timestamp).startsWith(value)) throw new SettingsDisplayError({ key: "validDate" })
  return timestamp
}

function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
}

export function createScheduleRequestId(): string {
  return createRequestId();
}

function createRequestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID
  if (randomUuid === undefined) throw new SettingsDisplayError({ key: "requiresCrypto" })
  return randomUuid.call(globalThis.crypto)
}
