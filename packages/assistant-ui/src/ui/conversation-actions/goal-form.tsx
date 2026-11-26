import { Popover } from "@base-ui/react/popover";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { GoalStopPolicy } from "@wanex/assistant";
import { useAppTranslation } from "../../i18n/provider.js";
import { CalendarClock, ChevronLeft, ChevronRight, Target, X } from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { usePortalContainer } from "../primitives/portal.js";
import { Select } from "../primitives/select.js";
import { weekdayName } from "../settings/schedule-format.js";
import styles from "./goal-form.module.css";

export interface GoalConfigDraft {
  readonly successCriteria: string;
  readonly boundaries: string;
  readonly constraints: string;
  readonly maxAttempts: string;
  readonly maxConsecutiveBlockedAttempts: string;
  readonly deadlineAt: string;
}

export function emptyGoalConfigDraft(): GoalConfigDraft {
  return {
    successCriteria: "",
    boundaries: "",
    constraints: "",
    maxAttempts: "",
    maxConsecutiveBlockedAttempts: "",
    deadlineAt: "",
  };
}

export function parseGoalConfigDraft(raw: string | undefined): GoalConfigDraft {
  if (!raw) return emptyGoalConfigDraft();
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof GoalConfigDraft, unknown>>;
    return {
      successCriteria: typeof parsed.successCriteria === "string" ? parsed.successCriteria : "",
      boundaries: typeof parsed.boundaries === "string" ? parsed.boundaries : "",
      constraints: typeof parsed.constraints === "string" ? parsed.constraints : "",
      maxAttempts: typeof parsed.maxAttempts === "string" ? parsed.maxAttempts : "",
      maxConsecutiveBlockedAttempts:
        typeof parsed.maxConsecutiveBlockedAttempts === "string"
          ? parsed.maxConsecutiveBlockedAttempts
          : "",
      deadlineAt: typeof parsed.deadlineAt === "string" ? parsed.deadlineAt : "",
    };
  } catch {
    return emptyGoalConfigDraft();
  }
}

export function serializeGoalConfigDraft(draft: GoalConfigDraft): string {
  return JSON.stringify(draft);
}

function splitLines(value: string): readonly string[] {
  return value
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function parsePositiveInt(value: string, min: number, max: number): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return undefined;
  return parsed;
}

function parseDeadline(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const normalized = trimmed.replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})$/u, "$1T$2");
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.trunc(parsed);
}

const DEADLINE_HOURS = Array.from({ length: 24 }, (_, hour) => {
  const text = String(hour).padStart(2, "0");
  return { value: text, label: text };
});
const DEADLINE_MINUTES = Array.from({ length: 60 }, (_, minute) => {
  const text = String(minute).padStart(2, "0");
  return { value: text, label: text };
});

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

function formatIsoDate(date: Date): string {
  return `${date.getFullYear()}-${padTwo(date.getMonth() + 1)}-${padTwo(date.getDate())}`;
}

function splitDeadlineDraft(value: string): { readonly date: string; readonly hour: string; readonly minute: string } {
  const match = value.trim().match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}):(\d{2}))?/u);
  if (!match) return { date: "", hour: "23", minute: "59" };
  return {
    date: match[1] ?? "",
    hour: match[2] ?? "23",
    minute: match[3] ?? "59",
  };
}

function GoalDeadlineField({
  value,
  disabled,
  label,
  onChange,
}: {
  readonly value: string;
  readonly disabled: boolean;
  readonly label: string;
  readonly onChange: (value: string) => void;
}): ReactNode {
  const { t, i18n } = useAppTranslation("settings");
  const shell = usePortalContainer();
  const [month, setMonth] = useState<Date | null>(null);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const parts = splitDeadlineDraft(value);
  const today = formatIsoDate(new Date());
  const days = month ? new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() : 0;
  const start = month ? (month.getDay() + 6) % 7 : 0;
  const portalContainer = anchor?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? shell;

  function openMonth(): Date {
    const selected = parts.date ? new Date(`${parts.date}T12:00`) : new Date();
    const base = Number.isFinite(selected.getTime()) ? selected : new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  }

  function applyParts(nextDate: string, nextHour: string, nextMinute: string): void {
    const datePart = nextDate || today;
    onChange(`${datePart}T${nextHour}:${nextMinute}`);
  }

  function focusDate(target: Date): void {
    const iso = formatIsoDate(target);
    if (
      month === null ||
      target.getFullYear() !== month.getFullYear() ||
      target.getMonth() !== month.getMonth()
    ) {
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
    if (delta === undefined) return;
    event.preventDefault();
    focusDate(new Date(month.getFullYear(), month.getMonth(), dayNumber + delta));
  }

  return (
    <CSPProvider disableStyleElements>
      <div className={styles["field"]}>
        <label htmlFor="goal-deadline-input" className={styles["field-label"]}>
          {label}
        </label>
        <Popover.Root
          open={month !== null && !disabled}
          onOpenChange={(next, details) => {
            if (!next && details.event instanceof Event) {
              const target = details.event.target as HTMLElement | null;
              if (target?.closest("[data-ui-select-popup]")) {
                details.cancel();
                return;
              }
            }
            setMonth(next ? openMonth() : null);
          }}
        >
          <div ref={setAnchor} className={styles["deadline-field"]} data-ui-field-container>
            <input
              ref={inputRef}
              id="goal-deadline-input"
              type="text"
              name="goal-deadline"
              data-ui-goal-field="deadlineAt"
              className={styles["deadline-input"]}
              inputMode="numeric"
              placeholder="YYYY-MM-DD HH:mm"
              disabled={disabled}
              value={value}
              onChange={(event) => onChange(event.currentTarget.value)}
            />
            {value.length > 0 && !disabled ? (
              <button
                type="button"
                className={styles["deadline-action"]}
                aria-label={t("clearEndDate")}
                onClick={() => {
                  onChange("");
                  setMonth(null);
                  inputRef.current?.focus();
                }}
              >
                <X size={13} aria-hidden="true" />
              </button>
            ) : null}
            <Popover.Trigger
              render={
                <button
                  type="button"
                  className={styles["deadline-action"]}
                  aria-label={t("selectDate")}
                  disabled={disabled}
                />
              }
            >
              <CalendarClock size={15} aria-hidden="true" />
            </Popover.Trigger>
          </div>
          <Popover.Portal container={portalContainer}>
            <Popover.Positioner
              anchor={anchor}
              align="end"
              sideOffset={6}
              collisionPadding={12}
              className={styles["deadline-positioner"]}
            >
              <Popover.Popup
                className={styles["deadline-popover"]}
                role="group"
                aria-label={label}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.stopPropagation();
                    event.preventDefault();
                    setMonth(null);
                    inputRef.current?.focus();
                  }
                }}
              >
                {month ? (
                  <>
                    <header className={styles["calendar-header"]}>
                      <button
                        type="button"
                        aria-label={t("prevMonth")}
                        onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
                      >
                        <ChevronLeft size={15} />
                      </button>
                      <span aria-live="polite">
                        {new Intl.DateTimeFormat(i18n.language, { year: "numeric", month: "long" }).format(month)}
                      </span>
                      <button
                        type="button"
                        aria-label={t("nextMonth")}
                        onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
                      >
                        <ChevronRight size={15} />
                      </button>
                    </header>
                    <div ref={gridRef} className={styles["calendar-grid"]}>
                      {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                        <small key={day}>{weekdayName(day, i18n.language)}</small>
                      ))}
                      {Array.from({ length: start }, (_, index) => (
                        <span key={`blank-${index}`} />
                      ))}
                      {Array.from({ length: days }, (_, index) => {
                        const dayNumber = index + 1;
                        const iso = `${month.getFullYear()}-${padTwo(month.getMonth() + 1)}-${padTwo(dayNumber)}`;
                        return (
                          <button
                            type="button"
                            key={iso}
                            aria-label={iso}
                            aria-pressed={parts.date === iso}
                            aria-current={iso === today ? "date" : undefined}
                            onKeyDown={(event) => handleDayKeyDown(event, dayNumber)}
                            onClick={() => applyParts(iso, parts.hour, parts.minute)}
                          >
                            {dayNumber}
                          </button>
                        );
                      })}
                    </div>
                    <div className={styles["deadline-time-row"]}>
                      <Select
                        variant="numeric"
                        name="goalDeadlineHour"
                        label={t("selectHour")}
                        disabled={disabled}
                        value={parts.hour}
                        options={DEADLINE_HOURS}
                        onValueChange={(nextHour) => applyParts(parts.date, nextHour, parts.minute)}
                      />
                      <span className={styles["deadline-colon"]} aria-hidden="true">
                        :
                      </span>
                      <Select
                        variant="numeric"
                        name="goalDeadlineMinute"
                        label={t("selectMinute")}
                        disabled={disabled}
                        value={parts.minute}
                        options={DEADLINE_MINUTES}
                        onValueChange={(nextMinute) => applyParts(parts.date, parts.hour, nextMinute)}
                      />
                      <button
                        type="button"
                        className={styles["deadline-today"]}
                        onClick={() => applyParts(today, parts.hour, parts.minute)}
                      >
                        {t("today")}
                      </button>
                    </div>
                  </>
                ) : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </CSPProvider>
  );
}

export function buildStartGoalOptions(draft: GoalConfigDraft): {
  readonly boundaries?: readonly string[];
  readonly constraints?: readonly string[];
  readonly successCriteria?: readonly string[];
  readonly stopPolicy?: GoalStopPolicy;
} {
  const boundaries = splitLines(draft.boundaries);
  const constraints = splitLines(draft.constraints);
  const successCriteria = splitLines(draft.successCriteria);
  const maxAttempts = parsePositiveInt(draft.maxAttempts, 1, 50);
  const maxConsecutiveBlockedAttempts = parsePositiveInt(
    draft.maxConsecutiveBlockedAttempts,
    1,
    20,
  );
  const deadlineAt = parseDeadline(draft.deadlineAt);
  const stopPolicy: GoalStopPolicy | undefined =
    maxAttempts !== undefined ||
    maxConsecutiveBlockedAttempts !== undefined ||
    deadlineAt !== undefined
      ? {
          ...(maxAttempts === undefined ? {} : { maxAttempts }),
          ...(maxConsecutiveBlockedAttempts === undefined
            ? {}
            : { maxConsecutiveBlockedAttempts }),
          ...(deadlineAt === undefined ? {} : { deadlineAt }),
        }
      : undefined;
  return {
    ...(boundaries.length > 0 ? { boundaries } : {}),
    ...(constraints.length > 0 ? { constraints } : {}),
    ...(successCriteria.length > 0 ? { successCriteria } : {}),
    ...(stopPolicy === undefined ? {} : { stopPolicy }),
  };
}

export function countGoalConfigOptions(draft: GoalConfigDraft): number {
  const options = buildStartGoalOptions(draft);
  let count = 0;
  if (options.successCriteria?.length) count += options.successCriteria.length;
  if (options.boundaries?.length) count += options.boundaries.length;
  if (options.constraints?.length) count += options.constraints.length;
  if (options.stopPolicy?.maxAttempts !== undefined) count += 1;
  if (options.stopPolicy?.maxConsecutiveBlockedAttempts !== undefined) count += 1;
  if (options.stopPolicy?.deadlineAt !== undefined) count += 1;
  return count;
}

export function GoalConfigDialog({
  mode,
  initialObjective = "",
  initialDraft,
  busy = false,
  error,
  onSaveOptions,
  onStartGoal,
  onClose,
}: {
  readonly mode: "options" | "start";
  readonly initialObjective?: string;
  readonly initialDraft: GoalConfigDraft;
  readonly busy?: boolean;
  readonly error?: string;
  readonly onSaveOptions?: (draft: GoalConfigDraft) => void;
  readonly onStartGoal?: (objective: string, draft: GoalConfigDraft) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  const [objective, setObjective] = useState(initialObjective);
  const [draft, setDraft] = useState<GoalConfigDraft>(initialDraft);

  function update<K extends keyof GoalConfigDraft>(key: K, value: GoalConfigDraft[K]): void {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busy) return;
    if (mode === "start") {
      const normalizedObjective = objective.trim();
      if (!normalizedObjective) return;
      onStartGoal?.(normalizedObjective, draft);
    } else {
      onSaveOptions?.(draft);
      onClose();
    }
  }

  const canSubmit = !busy && (mode === "options" || objective.trim().length > 0);

  return (
    <EditorDialog
      title={t("goalConfigTitle")}
      closeLabel={t("cancel")}
      busy={busy}
      onClose={onClose}
    >
      <form className={styles["form"]} data-ui-goal-config-form onSubmit={handleSubmit} aria-busy={busy}>
        {error ? <p className={styles["error"]} role="alert">{error}</p> : null}
        {mode === "start" ? (
          <label className={styles["field"]}>
            <span>{t("objective")}</span>
            <textarea
              name="goal-objective"
              data-ui-goal-field="objective"
              rows={2}
              required
              disabled={busy}
              placeholder={t("goalObjectivePlaceholder")}
              value={objective}
              onChange={(event) => setObjective(event.currentTarget.value)}
            />
          </label>
        ) : null}
        <label className={styles["field"]}>
          <span>{t("successCriteriaLines")}</span>
          <textarea
            name="goal-success-criteria"
            data-ui-goal-field="successCriteria"
            rows={3}
            disabled={busy}
            value={draft.successCriteria}
            onChange={(event) => update("successCriteria", event.currentTarget.value)}
          />
        </label>
        <div className={styles["grid-two"]}>
          <label className={styles["field"]}>
            <span>{t("boundaries")}</span>
            <textarea
              name="goal-boundaries"
              data-ui-goal-field="boundaries"
              rows={3}
              disabled={busy}
              value={draft.boundaries}
              onChange={(event) => update("boundaries", event.currentTarget.value)}
            />
          </label>
          <label className={styles["field"]}>
            <span>{t("constraints")}</span>
            <textarea
              name="goal-constraints"
              data-ui-goal-field="constraints"
              rows={3}
              disabled={busy}
              value={draft.constraints}
              onChange={(event) => update("constraints", event.currentTarget.value)}
            />
          </label>
        </div>
        <fieldset className={styles["policy"]}>
          <legend>{t("goalStopPolicy")}</legend>
          <div className={styles["policy-grid"]}>
            <label className={styles["field"]}>
              <span>{t("maximumAttempts")}</span>
              <input
                type="number"
                name="goal-max-attempts"
                data-ui-goal-field="maxAttempts"
                min={1}
                max={50}
                step={1}
                disabled={busy}
                placeholder="1–50"
                value={draft.maxAttempts}
                onChange={(event) => update("maxAttempts", event.currentTarget.value)}
              />
            </label>
            <label className={styles["field"]}>
              <span>{t("blockedLimit")}</span>
              <input
                type="number"
                name="goal-max-blocked"
                data-ui-goal-field="maxConsecutiveBlockedAttempts"
                min={1}
                max={20}
                step={1}
                disabled={busy}
                placeholder="1–20"
                value={draft.maxConsecutiveBlockedAttempts}
                onChange={(event) => update("maxConsecutiveBlockedAttempts", event.currentTarget.value)}
              />
            </label>
            <GoalDeadlineField
              label={t("goalDeadline")}
              disabled={busy}
              value={draft.deadlineAt}
              onChange={(next) => update("deadlineAt", next)}
            />
          </div>
        </fieldset>
        <footer className={styles["actions"]}>
          <button type="button" className={styles["cancel"]} disabled={busy} onClick={onClose}>
            {t("cancel")}
          </button>
          <button
            type="submit"
            className={styles["submit"]}
            data-ui-action={mode === "start" ? "submit-goal-config" : "save-goal-options"}
            disabled={!canSubmit}
          >
            {mode === "start" ? <Target size={14} aria-hidden="true" /> : null}
            {t(mode === "start" ? "startGoal" : "saveGoalOptions")}
          </button>
        </footer>
      </form>
    </EditorDialog>
  );
}
