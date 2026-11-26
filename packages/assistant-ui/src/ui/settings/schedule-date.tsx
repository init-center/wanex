import { Popover } from "@base-ui/react/popover";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { useRef, useState, type KeyboardEvent } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { CalendarClock, ChevronLeft, ChevronRight, X } from "../icons/index.js";
import { usePortalContainer } from "../primitives/portal.js";
import { weekdayName } from "./schedule-format.js";
import styles from "./schedules.module.css";

const pad = (value: number) => String(value).padStart(2, "0");

function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function normalizeDateInput(raw: string, previous: string): string {
  const cleaned = raw.replace(/[^\d-]/gu, "");
  if (cleaned.length < previous.length) return cleaned.slice(0, 10);
  if (cleaned.includes("-")) {
    const parts = cleaned.split("-").slice(0, 3);
    const year = (parts[0] ?? "").slice(0, 4);
    const month = (parts[1] ?? "").slice(0, 2);
    const day = (parts[2] ?? "").slice(0, 2);
    return [year, ...(parts.length > 1 ? [month] : []), ...(parts.length > 2 ? [day] : [])].join("-");
  }
  const digits = cleaned.slice(0, 8);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
}

export function ScheduleDate({
  value,
  onChange,
  name,
  label,
  required = true,
  clearLabel,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly name: string;
  readonly label: string;
  readonly required?: boolean;
  readonly clearLabel?: string;
}) {
  const { t, i18n } = useAppTranslation("settings");
  const shell = usePortalContainer();
  const [month, setMonth] = useState<Date | null>(null);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const today = formatLocalDate(new Date());
  const days = month ? new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() : 0;
  const start = month ? (month.getDay() + 6) % 7 : 0;
  const portalContainer = anchor?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? shell;

  function openMonth(): Date {
    const selected = new Date(value + "T12:00");
    const base = Number.isFinite(selected.getTime()) ? selected : new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  }

  function focusDate(target: Date): void {
    const iso = formatLocalDate(target);
    const sameMonth =
      month !== null &&
      target.getFullYear() === month.getFullYear() &&
      target.getMonth() === month.getMonth();
    if (!sameMonth) {
      setMonth(new Date(target.getFullYear(), target.getMonth(), 1));
    }
    requestAnimationFrame(() => {
      gridRef.current?.querySelector<HTMLButtonElement>(`button[aria-label="${iso}"]`)?.focus();
    });
  }

  function handleDayKeyDown(event: KeyboardEvent<HTMLButtonElement>, dayNumber: number): void {
    if (!month) return;
    let delta: number | undefined;
    if (event.key === "ArrowLeft") delta = -1;
    else if (event.key === "ArrowRight") delta = 1;
    else if (event.key === "ArrowUp") delta = -7;
    else if (event.key === "ArrowDown") delta = 7;
    else if (event.key === "Home") {
      event.preventDefault();
      focusDate(new Date(month.getFullYear(), month.getMonth(), 1));
      return;
    } else if (event.key === "End") {
      event.preventDefault();
      focusDate(new Date(month.getFullYear(), month.getMonth() + 1, 0));
      return;
    } else if (event.key === "PageUp") {
      event.preventDefault();
      focusDate(new Date(month.getFullYear(), month.getMonth() - 1, Math.min(dayNumber, 28)));
      return;
    } else if (event.key === "PageDown") {
      event.preventDefault();
      focusDate(new Date(month.getFullYear(), month.getMonth() + 1, Math.min(dayNumber, 28)));
      return;
    }
    if (delta === undefined) return;
    event.preventDefault();
    focusDate(new Date(month.getFullYear(), month.getMonth(), dayNumber + delta));
  }

  return <CSPProvider disableStyleElements>
    <div className={styles.field}>
      <label htmlFor={name}>{label}</label>
      <Popover.Root
        open={month !== null}
        onOpenChange={(next) => setMonth(next ? openMonth() : null)}
      >
        <div ref={setAnchor} className={styles.dateField} data-ui-field-container>
          <input
            id={name}
            name={name}
            className={styles.compoundInput}
            inputMode="numeric"
            maxLength={10}
            required={required}
            placeholder="YYYY-MM-DD"
            value={value}
            onChange={event => onChange(normalizeDateInput(event.target.value, value))}
          />
          {!required && value.length > 0 && clearLabel ? (
            <button
              type="button"
              className={styles.compoundAction}
              aria-label={clearLabel}
              onClick={() => {
                onChange("");
                setMonth(null);
                document.getElementById(name)?.focus();
              }}
            >
              <X size={14} />
            </button>
          ) : null}
          <Popover.Trigger
            render={<button type="button" className={styles.compoundAction} aria-label={t("selectDate")} />}
          >
            <CalendarClock size={16}/>
          </Popover.Trigger>
        </div>
        <Popover.Portal container={portalContainer}>
          <Popover.Positioner anchor={anchor} align="start" sideOffset={6} collisionPadding={12} className={styles.popoverPositioner}>
            <Popover.Popup
              className={styles.calendar}
              role="group"
              aria-label={t("selectDate")}
              onKeyDown={event => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  event.preventDefault();
                  setMonth(null);
                  document.getElementById(name)?.focus();
                }
              }}
            >
              {month && <>
                <header>
                  <button type="button" aria-label={t("prevMonth")} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={16}/></button>
                  <span aria-live="polite">{new Intl.DateTimeFormat(i18n.language, { year: "numeric", month: "long" }).format(month)}</span>
                  <button type="button" aria-label={t("nextMonth")} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={16}/></button>
                </header>
                <div ref={gridRef}>{[1, 2, 3, 4, 5, 6, 0].map(day => <small key={day}>{weekdayName(day, i18n.language)}</small>)}
                  {Array.from({ length: start }, (_, i) => <span key={'blank' + i}/>)}
                  {Array.from({ length: days }, (_, i) => {
                    const dayNumber = i + 1;
                    const date = `${month.getFullYear()}-${pad(month.getMonth() + 1)}-${pad(dayNumber)}`;
                    return <button
                      type="button"
                      aria-label={date}
                      aria-pressed={value === date}
                      aria-current={date === today ? "date" : undefined}
                      key={date}
                      onKeyDown={event => handleDayKeyDown(event, dayNumber)}
                      onClick={() => {
                        onChange(date); setMonth(null); document.getElementById(name)?.focus();
                      }}
                    >{dayNumber}</button>;
                  })}
                </div>
                <footer className={styles.calendarFooter}>
                  <button
                    type="button"
                    className={styles.textAction}
                    onClick={() => {
                      onChange(today);
                      setMonth(null);
                      document.getElementById(name)?.focus();
                    }}
                  >
                    {t("today")}
                  </button>
                </footer>
              </>}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  </CSPProvider>;
}
