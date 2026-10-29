import settingsStyles from "./styles.module.css";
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
        className={settingsStyles["schedule-remove-dialog"]}
        data-ui-schedule-remove-dialog
      >
        <Title asChild><h3>{t("removeNameQuestion", { name: title })}</h3></Title>
        <Description asChild><p>
          {t("removeScheduleDescription")}
        </p></Description>
        {error === undefined ? null : (
          <p className={settingsStyles["settings-error"]} role="alert" data-ui-schedule-remove-error>
            {renderSettingsMessage(t, error)}
          </p>
        )}
        <footer>
          <button ref={initialFocus} type="button" disabled={busy} onClick={cancel}>
            {t("keepSchedule")}
          </button>
          <button
            type="button"
            className={settingsStyles["danger-action"]}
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
