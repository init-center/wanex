import dialogStyles from "../primitives/styles.module.css";
import { renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type {
  ReactNode,
  RefObject,
} from "react"
import type { ScheduleDefinitionSummary } from "@wanex/assistant"
import { SettingsSubdialog, Title, Description } from "./subdialog.js"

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
