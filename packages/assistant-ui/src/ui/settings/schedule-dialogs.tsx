import dialogStyles from "../primitives/styles.module.css";
import { renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { ReactNode, RefObject } from "react";
import type { ScheduleDefinitionSummary, ScheduleRunRecord } from "@wanex/assistant";
import { MessageSquare } from "../icons/index.js";
import { SettingsSubdialog, Title, Description } from "./subdialog.js";
import { formatScheduleDateTime, scheduleRunStateLabel } from "./schedule-format.js";
import styles from "./schedules.module.css";

export function ScheduleRemoveDialog({
  schedule,
  busy,
  isBusy,
  error,
  initialFocus,
  returnFocus,
  fallbackFocus,
  confirm,
  cancel,
}: {
  readonly schedule: ScheduleDefinitionSummary
  readonly busy: boolean
  readonly isBusy: () => boolean
  readonly error: SettingsFeedback | undefined
  readonly initialFocus: RefObject<HTMLButtonElement | null>
  readonly returnFocus: RefObject<HTMLButtonElement | null>
  readonly fallbackFocus: RefObject<HTMLButtonElement | null>
  readonly confirm: () => Promise<void>
  readonly cancel: () => void
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const title = schedule.title ?? t("thisSchedule")
  return (
    <SettingsSubdialog busy={busy} isBusy={isBusy} initialFocus={initialFocus} returnFocus={returnFocus} fallbackFocus={fallbackFocus} cancel={cancel}>
      <section
        className={dialogStyles.dialog}
        data-ui-schedule-remove-dialog
      >
        <header className={dialogStyles.dialogHeader}>
          <Title className={dialogStyles.dialogTitle} render={<h3>{t("removeNameQuestion", { name: title })}</h3>} />
        </header>
        <div className={dialogStyles.dialogBody}>
        <Description className={dialogStyles.dialogDescription} render={<p>
          {t("removeScheduleDescription")}
        </p>} />
        </div>
        {error === undefined ? null : (
          <p className={dialogStyles.dialogError} role="alert" data-ui-schedule-remove-error>
            {renderSettingsMessage(t, error)}
          </p>
        )}
        <footer className={dialogStyles.dialogActions}>
          <button ref={initialFocus} className={dialogStyles.button} data-variant="quiet" type="button" disabled={busy} onClick={cancel}>
            {t("keepSchedule")}
          </button>
          <button
            type="button"
            className={dialogStyles.button}
            data-variant="danger"
            disabled={busy}
            onClick={() => void confirm()}
            data-ui-schedule-remove-confirm
          >
            {t("removeSchedule")}
          </button>
        </footer>
      </section>
    </SettingsSubdialog>
  )
}

export function ScheduleHistoryDialog({
  schedule,
  runs,
  busy,
  isBusy,
  initialFocus,
  returnFocus,
  fallbackFocus,
  openSession,
  close,
}: {
  readonly schedule: ScheduleDefinitionSummary;
  readonly runs: readonly ScheduleRunRecord[];
  readonly busy: boolean;
  readonly isBusy: () => boolean;
  readonly initialFocus: RefObject<HTMLButtonElement | null>;
  readonly returnFocus: RefObject<HTMLButtonElement | null>;
  readonly fallbackFocus: RefObject<HTMLButtonElement | null>;
  readonly openSession?: (sessionId: string) => void;
  readonly close: () => void;
}): ReactNode {
  const { t, i18n } = useAppTranslation("settings");
  const title = schedule.title ?? t("untitledSchedule");
  return (
    <SettingsSubdialog
      busy={busy}
      isBusy={isBusy}
      initialFocus={initialFocus}
      returnFocus={returnFocus}
      fallbackFocus={fallbackFocus}
      cancel={close}
    >
      <section className={dialogStyles.dialog} data-ui-schedule-history-dialog>
        <header className={dialogStyles.dialogHeader}>
          <Title
            className={dialogStyles.dialogTitle}
            render={<h3>{t("scheduleHistory")} · {title}</h3>}
          />
        </header>
        <div className={dialogStyles.dialogBody}>
          {runs.length === 0 ? (
            <Description
              className={dialogStyles.dialogDescription}
              render={<p>{t("scheduleHistoryEmpty")}</p>}
            />
          ) : (
            <ul className={styles.historyList} data-ui-schedule-history-list>
              {runs.map((run) => {
                const tone =
                  run.executionState === "failed" || run.executionState === "recovery_required"
                    ? "failed"
                    : run.executionState === "waiting" || run.state === "skipped"
                      ? "warn"
                      : run.executionState === "running" || run.state === "pending"
                        ? "running"
                        : "ok";
                return (
                  <li
                    key={`${run.definitionRevision}:${run.occurrenceAt}:${run.turnId ?? run.state}`}
                    className={styles.historyItem}
                  >
                    <div className={styles.historyMeta}>
                      <strong>{formatScheduleDateTime(run.occurrenceAt, t, i18n.language)}</strong>
                      <span data-ui-history-tone={tone}>
                        {t(run.triggerKind === "manual" ? "scheduleTriggerManual" : "scheduleTriggerScheduled")} · {scheduleRunStateLabel(run, t)}
                      </span>
                      {run.outputPreview ? (
                        <p className={styles.historyPreview} data-ui-schedule-run-preview>
                          {run.outputPreview}
                        </p>
                      ) : null}
                      {run.errorMessage ? <small>{run.errorMessage}</small> : null}
                    </div>
                    {run.sessionId !== undefined && openSession !== undefined ? (
                      <button
                        type="button"
                        className={dialogStyles.button}
                        data-variant="quiet"
                        onClick={() => {
                          close();
                          openSession(run.sessionId!);
                        }}
                      >
                        <MessageSquare size={14} /> {t("openConversation")}
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <footer className={dialogStyles.dialogActions}>
          <button
            ref={initialFocus}
            className={dialogStyles.button}
            data-variant="quiet"
            type="button"
            disabled={busy}
            onClick={close}
          >
            {t("close")}
          </button>
        </footer>
      </section>
    </SettingsSubdialog>
  );
}
