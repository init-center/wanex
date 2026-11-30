import { Popover } from "@base-ui/react/popover";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { useEffect, useMemo, useRef, useState } from "react";
import { nextOccurrenceAfter } from "@wanex/assistant/schedule/occurrence";
import { useAppTranslation } from "../../i18n/provider.js";
import { Select } from "../primitives/select.js";
import { usePortalContainer } from "../primitives/portal.js";
import { Check, ChevronDown, Clock3, Search } from "../icons/index.js";
import { renderSettingsMessage, SettingsDisplayError } from "./messages.js";
import { endsAtFromForm, triggerFromForm, type ScheduleFormState, type ScheduleFrequency } from "./schedule-draft.js";
import { ScheduleDate } from "./schedule-date.js";
import { formatTimeZoneOffset, formatTimeZoneOption, weekdayName } from "./schedule-format.js";
import fields from "./capabilities.module.css";
import styles from "./schedules.module.css";

const frequencies: readonly Exclude<ScheduleFrequency, "expression">[] = ["once", "daily", "weekdays", "weekly", "monthly", "interval", "calendarWeek"];
const digits = (length: number) => Array.from({ length }, (_, i) => {
  const value = String(i).padStart(2, "0");
  return { value, label: value };
});
const hours = digits(24), minutes = digits(60);
const weekdays = [1, 2, 3, 4, 5, 6, 0];
const quickTimes = ["09:00", "12:00", "18:00", "21:00"] as const;
const cronPresetSpecs = [
  { key: "cronPresetEvery15m", expression: "*/15 * * * *" },
  { key: "cronPresetDaily9", expression: "0 9 * * *" },
  { key: "cronPresetWeekdays9", expression: "0 9 * * 1-5" },
  { key: "cronPresetMonthEnd", expression: "0 18 L * *" },
] as const;

export function normalizeTimeInput(raw: string, previous: string): string {
  const stripped = raw.replace(/[^\d:]/gu, "");
  if (stripped.length === 0) return "";
  if (stripped.length < previous.length) return stripped.slice(0, 5);

  if (stripped.includes(":")) {
    const colon = stripped.indexOf(":");
    const h = stripped.slice(0, colon).replace(/\D/gu, "").slice(0, 2);
    const m = stripped.slice(colon + 1).replace(/\D/gu, "").slice(0, 2);
    if (h.length === 2 && Number(h) > 23) return previous;
    if (m.length >= 1 && Number(m[0]) > 5) return previous;
    return `${h}:${m}`;
  }

  const onlyDigits = stripped.slice(0, 4);
  if (onlyDigits.length === 1) return onlyDigits;
  if (onlyDigits.length === 2) {
    if (Number(onlyDigits) > 23) return previous;
    return onlyDigits;
  }
  const h = onlyDigits.slice(0, 2);
  const m = onlyDigits.slice(2, 4);
  if (Number(h) > 23) return previous;
  if (m.length >= 1 && Number(m[0]) > 5) return previous;
  return `${h}:${m}`;
}

export function finalizeTimeInput(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const match = /^(\d{1,2})(?::(\d{0,2}))?$/u.exec(trimmed);
  if (!match) return undefined;
  const h = Number(match[1]);
  const m = match[2] === undefined || match[2] === "" ? 0 : Number(match[2].padStart(2, "0"));
  if (!Number.isInteger(h) || h < 0 || h > 23 || !Number.isInteger(m) || m < 0 || m > 59) {
    return undefined;
  }
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

let cachedZones: readonly { readonly value: string; readonly label: string; readonly search: string }[] | undefined;

function allTimeZones(): readonly { readonly value: string; readonly label: string; readonly search: string }[] {
  if (cachedZones !== undefined) return cachedZones;
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const raw = new Set<string>([
    ...(local ? [local] : []),
    "UTC",
    ...Intl.supportedValuesOf("timeZone"),
  ]);
  cachedZones = [...raw].map((value) => {
    const label = formatTimeZoneOption(value);
    return { value, label, search: `${value} ${label}`.toLocaleLowerCase() };
  });
  return cachedZones;
}

function TimeZonePicker({
  value,
  disabled,
  onChange,
}: {
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (zone: string) => void;
}) {
  const { t } = useAppTranslation("settings");
  const shell = usePortalContainer();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [triggerEl, setTriggerEl] = useState<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const portalContainer = triggerEl?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? shell;

  const options = useMemo(() => {
    const base = allTimeZones();
    const withCurrent = base.some((item) => item.value === value)
      ? base
      : [{ value, label: formatTimeZoneOption(value), search: value.toLocaleLowerCase() }, ...base];
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return withCurrent;
    return withCurrent.filter((item) => item.search.includes(normalized));
  }, [value, query]);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open]);

  return (
    <CSPProvider disableStyleElements>
      <Popover.Root
        open={open && !disabled}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <Popover.Trigger
          render={
            <button
              ref={setTriggerEl}
              type="button"
              className={styles.zoneTrigger}
              disabled={disabled}
              aria-label={t("changeZone")}
              aria-haspopup="listbox"
              data-ui-select="timeZone"
            />
          }
        >
          <span>{formatTimeZoneOption(value)}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Portal container={portalContainer}>
          <Popover.Positioner align="start" sideOffset={6} collisionPadding={12} className={styles.popoverPositioner}>
            <Popover.Popup
              className={styles.zonePopup}
              data-ui-select-popup
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setOpen(false);
                  triggerEl?.focus();
                }
              }}
            >
              <div className={styles.zoneSearch} data-ui-field-container>
                <Search size={14} aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label={t("searchTimeZone")}
                  placeholder={t("searchTimeZone")}
                />
              </div>
              <div className={styles.zoneList} role="listbox" aria-label={t("timeZone")}>
                {options.map((option) => {
                  const selected = option.value === value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={styles.zoneOption}
                      data-ui-select-option={option.value}
                      onClick={() => {
                        onChange(option.value);
                        setOpen(false);
                        triggerEl?.focus();
                      }}
                    >
                      <span>{option.label}</span>
                      {selected ? <Check size={14} aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </CSPProvider>
  );
}

function SchedulePreview({ form, onTomorrow }: { form: ScheduleFormState; onTomorrow: () => void }) {
  const { t, i18n } = useAppTranslation("settings");
  const [tick, refresh] = useState(0);
  let next: number | null = null;
  let message: string;
  const dates: string[] = [];
  let past = false;
  try {
    const trigger = triggerFromForm(form);
    const endsAt = endsAtFromForm(form);
    next = nextOccurrenceAfter(trigger, Date.now(), endsAt);
    if (next === null) {
      past = trigger.kind === "once";
      const base = t(past ? "pastScheduleTime" : "noNextTime");
      message = form.enabled ? base : t("disabledPreviewPrefix", { preview: base });
    } else {
      const zone = "timeZone" in trigger ? trigger.timeZone : Intl.DateTimeFormat().resolvedOptions().timeZone;
      const formatter = new Intl.DateTimeFormat(i18n.language, {
        year: "numeric",
        month: "short",
        day: "numeric",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        ...(next % 60_000 ? { second: "2-digit" } as const : {}),
        hourCycle: "h23",
        timeZone: zone,
        timeZoneName: "short",
      });
      if (form.frequency === "expression" || form.frequency === "calendarWeek") {
        const base = t("nextDates");
        message = form.enabled ? base : t("disabledPreviewPrefix", { preview: base });
        let occurrence: number | null = next;
        while (occurrence !== null && dates.length < 3) {
          dates.push(formatter.format(occurrence));
          if (dates.length === 3) break;
          occurrence = nextOccurrenceAfter(trigger, occurrence, endsAt);
        }
      } else {
        const base = t("previewNext", { time: formatter.format(next) });
        message = form.enabled ? base : t("disabledPreviewPrefix", { preview: base });
      }
    }
  } catch (error) {
    message = error instanceof SettingsDisplayError ? renderSettingsMessage(t, error.display) : t("invalidScheduleRule");
  }
  useEffect(() => {
    if (next === null) return;
    const timer = setTimeout(() => refresh(tick => tick + 1), Math.max(1, Math.min(next - Date.now() + 10, 2_147_483_647)));
    return () => clearTimeout(timer);
  }, [next, tick]);
  return <div className={styles.preview} data-ui-schedule-preview role="status"><Clock3 size={14}/><div>{message}
    {dates.length > 0 && <ol>{dates.map((time, index) => <li key={index}>{time}</li>)}</ol>}
    {past && <button type="button" className={styles.textAction} onClick={onTomorrow}>{t("moveTomorrow")}</button>}
  </div></div>;
}

export function ScheduleTiming({ form, setForm, busy }: {
  form: ScheduleFormState; setForm: (form: ScheduleFormState) => void; busy: boolean;
}) {
  const { t, i18n } = useAppTranslation("settings");
  const shell = usePortalContainer();
  const patch = (changes: Partial<ScheduleFormState>) => setForm({ ...form, ...changes });
  const dateField = form.frequency === "interval" ? "intervalAnchorAt" : form.frequency === "once" ? "onceAt" : undefined;
  const [date, clock] = dateField ? form[dateField].split("T") : ["", form.time];
  const currentClock = (clock ?? "").slice(0, 5);
  const [hour, minute] = (clock ?? "09:00").slice(0, 5).split(":");
  const setTime = (time: string) => patch(dateField ? { [dateField]: date + "T" + time } : { time });
  const custom = form.frequency === "calendarWeek" || form.frequency === "expression";
  const isInterval = form.frequency === "interval";
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [showClock, setShowClock] = useState(false);
  const [timeAnchor, setTimeAnchor] = useState<HTMLDivElement | null>(null);
  const timeInputRef = useRef<HTMLInputElement>(null);
  const clockPortalContainer = timeAnchor?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? shell;

  const monthDayOptions = useMemo(() => [
    ...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })),
    { value: "last", label: t("monthlyLastDay") },
  ], [t]);

  const timeControl = (labelKey: "time24" | "startTime24") => (
    <CSPProvider disableStyleElements>
      <div className={styles.field}>
        <span>{t(labelKey)}</span>
        <Popover.Root
          open={showClock && !busy}
          onOpenChange={(next, details) => {
            if (!next && details.event instanceof Event) {
              const target = details.event.target as HTMLElement | null;
              if (target?.closest('[data-ui-select-popup]')) {
                details.cancel();
                return;
              }
            }
            setShowClock(next);
          }}
        >
          <div ref={setTimeAnchor} className={styles.dateField} data-ui-field-container>
            <input
              ref={timeInputRef}
              className={styles.compoundInput}
              name="scheduleTime"
              aria-label={t("time24")}
              inputMode="numeric"
              required
              placeholder="HH:MM"
              maxLength={5}
              value={currentClock}
              onChange={event => {
                const next = normalizeTimeInput(event.target.value, currentClock);
                if (next !== currentClock) setTime(next);
              }}
              onBlur={() => {
                const normalized = finalizeTimeInput(currentClock);
                if (normalized !== undefined && normalized !== currentClock) setTime(normalized);
              }}
            />
            <Popover.Trigger
              render={
                <button
                  type="button"
                  className={styles.compoundAction}
                  aria-label={t("chooseTime")}
                  disabled={busy}
                />
              }
            >
              <Clock3 size={16}/>
            </Popover.Trigger>
          </div>
          <Popover.Portal container={clockPortalContainer}>
            <Popover.Positioner anchor={timeAnchor} align="end" sideOffset={6} collisionPadding={12} className={styles.popoverPositioner}>
              <Popover.Popup
                className={styles.clockPopover}
                role="group"
                aria-label={t("chooseTime")}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setShowClock(false);
                    timeInputRef.current?.focus();
                  }
                }}
              >
                <div className={styles.clockSelects}>
                  <div className={styles.clockPart}>
                    <span>{t("selectHour")}</span>
                    <Select
                      variant="numeric"
                      name="scheduleHour"
                      label={t("selectHour")}
                      disabled={busy}
                      value={hour && /^\d{2}$/u.test(hour) ? hour : "09"}
                      options={hours}
                      onValueChange={value => setTime(value + ":" + (minute && /^\d{2}$/u.test(minute) ? minute : "00"))}
                    />
                  </div>
                  <span className={styles.clockColon} aria-hidden="true">:</span>
                  <div className={styles.clockPart}>
                    <span>{t("selectMinute")}</span>
                    <Select
                      variant="numeric"
                      name="scheduleMinute"
                      label={t("selectMinute")}
                      disabled={busy}
                      value={minute && /^\d{2}$/u.test(minute) ? minute : "00"}
                      options={minutes}
                      onValueChange={value => {
                        setTime((hour && /^\d{2}$/u.test(hour) ? hour : "09") + ":" + value);
                        setShowClock(false);
                        timeInputRef.current?.focus();
                      }}
                    />
                  </div>
                </div>
                <div className={styles.clockQuick}>
                  {quickTimes.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={currentClock === preset}
                      onClick={() => {
                        setTime(preset);
                        setShowClock(false);
                        timeInputRef.current?.focus();
                      }}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </CSPProvider>
  );

  return <section className={styles.timing} aria-label={t("schedule")}>
    <div className={isInterval || form.frequency === "expression" ? styles.field : styles.frequencyTime}>
      <div className={styles.field}><span>{t("frequency")}</span>
        <Select name="frequency" label={t("frequency")} disabled={busy} value={custom ? "calendarWeek" : form.frequency}
          options={frequencies.map(value => ({ value, label: t(value === "calendarWeek" ? "customRepeat" : value) }))}
          onValueChange={value => { setShowClock(false); patch({ frequency: value as ScheduleFrequency }); }}/>
      </div>
      {!isInterval && form.frequency !== "expression" && timeControl("time24")}
    </div>
    {isInterval && <div className={styles.field}><span>{t("repeat")}</span>
      <div className={styles.inline}>
        <input className={fields.field} data-ui-field aria-label={t("repeat")} name="intervalValue" type="number" step="any" min="0" required value={form.intervalValue} onChange={event => patch({ intervalValue: event.target.value })}/>
        <Select name="intervalUnit" label={t("repeatUnit")} disabled={busy} value={form.intervalUnit} onValueChange={value => patch({ intervalUnit: value as ScheduleFormState["intervalUnit"] })}
          options={(["seconds", "minutes", "hours", "days"] as const).map(value => ({ value, label: t(`units.${value}`) }))}/>
      </div>
    </div>}
    {isInterval && <div className={styles.frequencyTime}>
      <ScheduleDate key="intervalAnchorAt" name="intervalAnchorAt" label={t("startDate")} value={date ?? ""} onChange={value => patch({ intervalAnchorAt: value + "T" + clock })}/>
      {timeControl("startTime24")}
    </div>}
    {form.frequency === "calendarWeek" && <div className={styles.inline}>
      <label>{t("weekInterval")}<input className={fields.field} data-ui-field type="number" name="everyWeeks" min="1" max="520" required value={form.everyWeeks} onChange={event => patch({ everyWeeks: event.target.value })}/></label>
      <ScheduleDate name="weekStart" label={t("startDate")} value={form.startDate} onChange={startDate => patch({ startDate })}/>
    </div>}
    {(form.frequency === "weekly" || form.frequency === "calendarWeek") && <div className={styles.days} role="group" aria-label={t("weekly")}>
      {weekdays.map(day => <button type="button" key={day} aria-pressed={form.weekDays.includes(day)} onClick={() => patch({
        weekDays: weekdays.filter(d => d === day ? !form.weekDays.includes(d) : form.weekDays.includes(d)),
      })}>{weekdayName(day, i18n.language)}</button>)}
    </div>}
    {form.frequency === "monthly" && <div className={styles.field}><span>{t("dayOfMonth")}</span>
      <Select
        name="monthDay"
        label={t("dayOfMonth")}
        disabled={busy}
        value={String(form.monthDay)}
        options={monthDayOptions}
        onValueChange={day => patch({ monthDay: day === "last" ? "last" : Number(day) })}
      />
      {typeof form.monthDay === "number" && form.monthDay >= 29 ? (
        <p className={styles.hint}>{t("shortMonthHint", { day: form.monthDay })}</p>
      ) : null}
    </div>}
    {form.frequency === "once" && <ScheduleDate key="onceAt" name="onceAt" label={t("runDate")} value={date ?? ""} onChange={value => patch({ onceAt: value + "T" + clock })}/>}
    {form.frequency === "expression" && (
      <div className={styles.field}>
        <label>
          <span>{t("cronExpression")}</span>
          <input className={fields.field} data-ui-field name="cronExpression" required placeholder="0 9 * * 1-5" maxLength={256} spellCheck={false}
            value={form.cronExpression} onChange={event => patch({ cronExpression: event.target.value })}/>
        </label>
        <p className={styles.hint}>{t("cronHelp")}</p>
        <div className={styles.cronPresets} role="group" aria-label={t("cronPresets")}>
          {cronPresetSpecs.map((preset) => (
            <button
              key={preset.expression}
              type="button"
              disabled={busy}
              onClick={() => patch({ cronExpression: preset.expression })}
            >
              {t(preset.key)}
            </button>
          ))}
        </div>
      </div>
    )}
    {custom && <button type="button" className={styles.textAction} data-ui-rule-mode onClick={() => patch({
      frequency: form.frequency === "expression" ? "calendarWeek" : "expression",
    })}>{t(form.frequency === "expression" ? "editCalendar" : "editCron")}</button>}
    <div className={styles.zone}>
      {dateField ? (
        <span>{t("localZone")} · {formatTimeZoneOffset(localZone)} ({localZone})</span>
      ) : (
        <>
          <span>{t("timeZone")}</span>
          <TimeZonePicker value={form.timeZone} disabled={busy} onChange={(timeZone) => patch({ timeZone })} />
        </>
      )}
    </div>
    <SchedulePreview form={form} onTomorrow={() => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const nextDate = [tomorrow.getFullYear(), String(tomorrow.getMonth() + 1).padStart(2, "0"), String(tomorrow.getDate()).padStart(2, "0")].join("-");
      patch({ onceAt: nextDate + "T" + clock });
    }}/>
  </section>;
}
