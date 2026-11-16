import { useRef, type ReactNode } from "react";
import type { ScheduleDefinitionSummary } from "@wanex/assistant";
import { useAppTranslation } from "../../i18n/provider.js";
import { CalendarClock, Ellipsis, Pencil, Trash2 } from "../icons/index.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { Switch } from "../primitives/switch.js";
import styles from "./schedules.module.css";
import { scheduleNextRun, scheduleOutcome, scheduleTrigger } from "./schedule-format.js";

export function ScheduleRow({ schedule, busy, canSetEnabled, canEdit, canRemove, setEnabled, edit, remove }: {
  readonly schedule: ScheduleDefinitionSummary;
  readonly busy: boolean;
  readonly canSetEnabled: boolean;
  readonly canEdit: boolean;
  readonly canRemove: boolean;
  readonly setEnabled: (enabled: boolean) => void;
  readonly edit: (trigger: HTMLButtonElement) => void;
  readonly remove: (trigger: HTMLButtonElement) => void;
}): ReactNode {
  const { t, i18n } = useAppTranslation("settings");
  const controls = useAppTranslation("controls").t;
  const trigger = useRef<HTMLButtonElement>(null);
  const name = schedule.title ?? t("untitledSchedule");
  const actions = controls("sessionActions", { name });
  return <li className={styles.row} data-ui-list-item={schedule.scheduleId} data-ui-schedule={schedule.scheduleId}>
    <span className={styles.mark}><CalendarClock size={18} aria-hidden="true" /></span>
    <div className={styles.summary}>
        <strong>{name}</strong>
      <span data-ui-schedule-state={schedule.status.state}>{scheduleTrigger(schedule.trigger, t, i18n.language)} · {scheduleNextRun(schedule.status, t, i18n.language)}</span>
      {schedule.status.lastOutcome ? <small>{scheduleOutcome(schedule, t, i18n.language)}</small> : null}
    </div>
    <div className={styles.controls}>
      {canSetEnabled ? <Switch checked={schedule.enabled} disabled={busy}
        onChange={event => setEnabled(event.currentTarget.checked)}
        aria-label={t(schedule.enabled ? "disableName" : "enableName", { name })}
        title={t(schedule.enabled ? "disableSchedule" : "enableSchedule")}
        data-ui-schedule-toggle={schedule.scheduleId} /> : null}
      {canEdit || canRemove ? <Menu><MenuTrigger><button ref={trigger} type="button" disabled={busy}
        className={styles.menu} data-ui-icon-button data-ui-schedule-menu={schedule.scheduleId} aria-label={actions}>
        <Ellipsis size={16} />
      </button></MenuTrigger><MenuContent label={actions} side="bottom" align="end">
        {canEdit ? <MenuItem title={t("editName", { name })} icon={<Pencil size={15} />} disabled={busy}
          data-ui-schedule-edit={schedule.scheduleId} onSelect={() => { if (trigger.current) edit(trigger.current); }} /> : null}
        {canRemove ? <MenuItem title={t("removeName", { name })} icon={<Trash2 size={15} />} tone="danger" disabled={busy}
          data-ui-schedule-remove={schedule.scheduleId} onSelect={() => { if (trigger.current) remove(trigger.current); }} /> : null}
      </MenuContent></Menu> : null}
    </div>
  </li>;
}
