import { useRef, type ReactNode } from "react";
import type { ScheduleDefinitionSummary } from "@wanex/assistant";
import type { ChannelAccountView } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ChannelMark } from "./channel-mark.js";
import {
  CalendarClock,
  CircleMinus,
  Copy,
  Ellipsis,
  History,
  MessageSquare,
  Pencil,
  Play,
  Trash2,
} from "../icons/index.js";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../primitives/menu.js";
import { Switch } from "../primitives/switch.js";
import styles from "./schedules.module.css";
import {
  formatScheduleDateTime,
  scheduleNextRun,
  scheduleOutcome,
  scheduleOutcomeTone,
  scheduleTrigger,
} from "./schedule-format.js";

export function ScheduleRow({
  schedule,
  assistantName,
  pushChannel,
  busy,
  canSetEnabled,
  canEdit,
  canRemove,
  canCreate,
  canRunNow,
  canSkipNext = false,
  canListRuns,
  setEnabled,
  edit,
  remove,
  runNow,
  skipNext,
  openHistory,
  duplicate,
  openSession,
}: {
  readonly schedule: ScheduleDefinitionSummary;
  readonly assistantName?: string;
  readonly pushChannel?: ChannelAccountView;
  readonly busy: boolean;
  readonly canSetEnabled: boolean;
  readonly canEdit: boolean;
  readonly canRemove: boolean;
  readonly canCreate: boolean;
  readonly canRunNow: boolean;
  readonly canSkipNext?: boolean;
  readonly canListRuns: boolean;
  readonly setEnabled: (enabled: boolean) => void;
  readonly edit: (trigger: HTMLButtonElement) => void;
  readonly remove: (trigger: HTMLButtonElement) => void;
  readonly runNow: () => void;
  readonly skipNext?: () => void;
  readonly openHistory: (trigger: HTMLButtonElement) => void;
  readonly duplicate: (trigger: HTMLButtonElement) => void;
  readonly openSession?: (sessionId: string) => void;
}): ReactNode {
  const { t, i18n } = useAppTranslation("settings");
  const trigger = useRef<HTMLButtonElement>(null);
  const name = schedule.title ?? t("untitledSchedule");
  const actions = t("scheduleActions", { name });
  const lastSessionId = schedule.status.lastOutcome?.sessionId;
  const outcomeTone = scheduleOutcomeTone(schedule);
  const showSkipNext =
    canSkipNext &&
    skipNext !== undefined &&
    schedule.enabled &&
    schedule.status.state === "scheduled" &&
    schedule.status.nextAt !== undefined;
  const hasOperationalItems =
    canRunNow ||
    showSkipNext ||
    (lastSessionId !== undefined && openSession !== undefined) ||
    canListRuns ||
    canCreate;
  const hasMenu = hasOperationalItems || canEdit || canRemove;
  const nextTooltip =
    schedule.status.nextAt !== undefined
      ? formatScheduleDateTime(schedule.status.nextAt, t, i18n.language)
      : schedule.status.retryAt !== undefined
        ? formatScheduleDateTime(schedule.status.retryAt, t, i18n.language)
        : undefined;
  const outcomeTimestamp =
    schedule.status.lastOutcome?.finishedAt ?? schedule.status.lastOutcome?.settledAt;
  const outcomeTooltip =
    outcomeTimestamp !== undefined
      ? formatScheduleDateTime(outcomeTimestamp, t, i18n.language)
      : undefined;

  return <li
    className={styles.row}
    data-ui-list-item={schedule.scheduleId}
    data-ui-schedule={schedule.scheduleId}
    data-ui-schedule-disabled={!schedule.enabled || schedule.status.state === "completed" ? "true" : undefined}
  >
    <span className={styles.mark}><CalendarClock size={18} aria-hidden="true" /></span>
    <div className={styles.summary}>
      <div className={styles.titleRow}>
        <strong title={name}>{name}</strong>
        {pushChannel ? (
          <span
            className={styles.pushBadge}
            data-ui-schedule-push-badge={pushChannel.channelId}
            title={t("schedulePushChannelBadge", { name: pushChannel.label })}
          >
            <ChannelMark platform={pushChannel.platform} size={12} />
            {pushChannel.label}
          </span>
        ) : null}
      </div>
      <span data-ui-schedule-state={schedule.status.state} title={nextTooltip}>
        {assistantName ? `${assistantName} · ` : ""}{scheduleTrigger(schedule.trigger, t, i18n.language, schedule.endsAt, true)} · {scheduleNextRun(schedule.status, t, i18n.language)}
      </span>
      {schedule.status.lastOutcome ? (
        <small data-ui-schedule-outcome={outcomeTone} title={outcomeTooltip}>
          {scheduleOutcome(schedule, t, i18n.language)}
        </small>
      ) : null}
    </div>
    <div className={styles.controls}>
      {canSetEnabled ? <Switch checked={schedule.enabled} disabled={busy}
        onChange={event => setEnabled(event.currentTarget.checked)}
        aria-label={t(schedule.enabled ? "disableName" : "enableName", { name })}
        title={t(schedule.enabled ? "disableSchedule" : "enableSchedule")}
        data-ui-schedule-toggle={schedule.scheduleId} /> : null}
      {hasMenu ? <Menu><MenuTrigger><button ref={trigger} type="button" disabled={busy}
        className={styles.menu} data-ui-icon-button data-ui-schedule-menu={schedule.scheduleId} aria-label={actions}>
        <Ellipsis size={16} />
      </button></MenuTrigger><MenuContent label={actions} side="bottom" align="end">
        {canRunNow ? <MenuItem title={t("runScheduleNow")} icon={<Play size={15} />} disabled={busy}
          data-ui-schedule-run-now={schedule.scheduleId} onSelect={runNow} /> : null}
        {showSkipNext ? <MenuItem title={t("skipNextRun")} icon={<CircleMinus size={15} />} disabled={busy}
          data-ui-schedule-skip-next={schedule.scheduleId} onSelect={skipNext!} /> : null}
        {lastSessionId !== undefined && openSession !== undefined ? (
          <MenuItem title={t("openConversation")} icon={<MessageSquare size={15} />} disabled={busy}
            data-ui-schedule-open-session={schedule.scheduleId} onSelect={() => openSession(lastSessionId)} />
        ) : null}
        {canListRuns ? <MenuItem title={t("scheduleHistory")} icon={<History size={15} />} disabled={busy}
          data-ui-schedule-history={schedule.scheduleId} onSelect={() => { if (trigger.current) openHistory(trigger.current); }} /> : null}
        {canCreate ? <MenuItem title={t("duplicateSchedule")} icon={<Copy size={15} />} disabled={busy}
          data-ui-schedule-duplicate={schedule.scheduleId} onSelect={() => { if (trigger.current) duplicate(trigger.current); }} /> : null}
        {hasOperationalItems && (canEdit || canRemove) ? <MenuSeparator /> : null}
        {canEdit ? <MenuItem title={t("edit")} aria-label={t("editName", { name })} icon={<Pencil size={15} />} disabled={busy}
          data-ui-schedule-edit={schedule.scheduleId} onSelect={() => { if (trigger.current) edit(trigger.current); }} /> : null}
        {canEdit && canRemove ? <MenuSeparator /> : null}
        {canRemove ? <MenuItem title={t("remove")} aria-label={t("removeName", { name })} icon={<Trash2 size={15} />} tone="danger" disabled={busy}
          data-ui-schedule-remove={schedule.scheduleId} onSelect={() => { if (trigger.current) remove(trigger.current); }} /> : null}
      </MenuContent></Menu> : null}
    </div>
  </li>;
}
