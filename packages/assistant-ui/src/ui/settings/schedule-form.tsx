import { type FormEvent, type ReactNode } from "react";
import type { AssistantProfile } from "@wanex/assistant/assistants";
import type { ChannelAccountView } from "../../client/contracts.js";
import type { ScheduleFormState, SessionMode } from "./schedule-draft.js";
import { ScheduleTiming } from "./schedule-timing.js";
import { ScheduleDate } from "./schedule-date.js";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { Select } from "../primitives/select.js";
import buttons from "../primitives/styles.module.css";
import fields from "./capabilities.module.css";
import styles from "./schedules.module.css";
import { renderSettingsMessage, type SettingsFeedback } from "./messages.js";

export function ScheduleForm({
  form,
  endpoints,
  assistants = [],
  pushChannels = [],
  recentSessions,
  currentSessionId,
  busy,
  save,
  setForm,
  cancel,
  error,
  review,
  resolution,
}: {
  readonly form: ScheduleFormState
  readonly endpoints: Snapshot["view"]["settings"]["profile"]["endpoints"]
  readonly assistants?: readonly AssistantProfile[]
  readonly pushChannels?: readonly ChannelAccountView[]
  readonly recentSessions: Snapshot["view"]["recentSessions"]
  readonly currentSessionId: string | undefined
  readonly busy: boolean
  readonly save: (event: FormEvent<HTMLFormElement>) => Promise<void>
  readonly setForm: (form: ScheduleFormState) => void
  readonly cancel: () => void
  readonly error: SettingsFeedback | undefined
  readonly review?: ReactNode
  readonly resolution?: ReactNode
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const update = <K extends keyof ScheduleFormState>(
    key: K,
    value: ScheduleFormState[K],
  ): void => setForm({ ...form, [key]: value })

  const activeAssistants = assistants.filter((assistant) => !assistant.archived);
  const showAssistantField = activeAssistants.length > 0 || form.assistantId.length > 0;
  const assistantOptions = [
    { value: "", label: t("noAssistant") },
    ...(form.assistantId.length > 0 &&
    !activeAssistants.some((assistant) => assistant.id === form.assistantId)
      ? [{ value: form.assistantId, label: t("unavailableAssistant") }]
      : []),
    ...activeAssistants.map((assistant) => ({
      value: assistant.id,
      label: assistant.name,
    })),
  ];

  const canReuse =
    currentSessionId !== undefined ||
    form.reuseSessionId.length > 0 ||
    recentSessions.length > 0;
  const fallbackReuseId = currentSessionId ?? recentSessions[0]?.sessionId ?? "";
  const sessionOptions = [
    ...recentSessions.map((session) => ({
      value: session.sessionId,
      label: session.label,
    })),
    ...(form.reuseSessionId.length > 0 &&
    !recentSessions.some((session) => session.sessionId === form.reuseSessionId)
      ? [{ value: form.reuseSessionId, label: form.reuseSessionId }]
      : []),
  ];

  const eligibleChannels = pushChannels.filter(
    (channel) => channel.supportsProactivePush || channel.platform === "wechat",
  );
  const showPushChannelField = eligibleChannels.length > 0 || form.pushChannelId.length > 0;
  const pushChannelOptions = [
    { value: "", label: t("schedulePushNone") },
    ...(form.pushChannelId.length > 0 &&
    !eligibleChannels.some((channel) => channel.channelId === form.pushChannelId)
      ? [{ value: form.pushChannelId, label: t("schedulePushUnavailable") }]
      : []),
    ...eligibleChannels.map((channel) => ({
      value: channel.channelId,
      label: channel.label,
    })),
  ];

  return (
    <form className={styles.form} data-ui-schedule-form onSubmit={(event) => void save(event)}>
      <fieldset className={styles.fields} disabled={busy}>
      <label>
        <span>{t("name")}</span>
        <input className={fields.field} data-ui-field name="title" value={form.title} maxLength={200} onChange={(event) => update("title", event.target.value)} placeholder={t("scheduleNamePlaceholder")} />
      </label>
      <label>
        <span>{t("schedulePrompt")}</span>
        <textarea className={fields.field} data-ui-field name="prompt" value={form.prompt} required maxLength={65_536} onChange={(event) => update("prompt", event.target.value)} placeholder={t("schedulePromptHint")} />
      </label>
      <ScheduleTiming form={form} setForm={setForm} busy={busy} />
      {showPushChannelField ? (
        <label data-ui-schedule-push-field>
          <span>{t("schedulePushChannel")}</span>
          <Select
            disabled={busy}
            name="pushChannelId"
            label={t("schedulePushChannel")}
            value={form.pushChannelId}
            onValueChange={(value) => update("pushChannelId", value)}
            options={pushChannelOptions}
          />
        </label>
      ) : null}
      <Disclosure className={`${fields.disclosure} ${styles.optionsDisclosure}`}>
        <DisclosureTrigger>{t("runOptions")}</DisclosureTrigger>
        <div className={styles.advanced}>
      <label>
        <span>{t("session")}</span>
        <Select disabled={busy} name="sessionMode" label={t("session")} value={form.sessionMode} onValueChange={(value) => {
          const mode = value as SessionMode
          setForm({
            ...form,
            sessionMode: mode,
            ...(mode === "reuse" && form.reuseSessionId.length === 0 && fallbackReuseId.length > 0
              ? { reuseSessionId: fallbackReuseId }
              : {}),
          })
        }} options={[
          { value: "isolated", label: t("dedicatedSession") },
          { value: "new_each_run", label: t("newEachRunSession") },
          ...(canReuse
            ? [{ value: "reuse", label: t("existingConversation") }]
            : []),
        ]} />
      </label>
      {form.sessionMode === "reuse" && sessionOptions.length > 0 ? (
        <label>
          <span>{t("targetConversation")}</span>
          <Select
            disabled={busy}
            name="reuseSessionId"
            label={t("targetConversation")}
            value={form.reuseSessionId || sessionOptions[0]!.value}
            onValueChange={(value) => update("reuseSessionId", value)}
            options={sessionOptions}
          />
        </label>
      ) : null}
      {showAssistantField ? (
        <label>
          <span>{t("scheduleAssistant")}</span>
          <Select
            disabled={busy}
            name="assistantId"
            label={t("scheduleAssistant")}
            value={form.assistantId}
            onValueChange={(value) => update("assistantId", value)}
            options={assistantOptions}
          />
        </label>
      ) : null}
      <label>
        <span>{t("model")}</span>
        <Select disabled={busy} name="modelMode" label={t("model")} value={form.modelMode === "active" ? "active" : `pinned:${form.pinnedEndpointId}`} onValueChange={(value) => {
          if (value === "active") setForm({ ...form, modelMode: "active" })
          else setForm({ ...form, modelMode: "pinned", pinnedEndpointId: value.slice("pinned:".length) })
        }} options={[
          { value: "active", label: t("activeModel") },
          ...(form.modelMode === "pinned" && !endpoints.some(
            (endpoint) => endpoint.id === form.pinnedEndpointId,
          ) ? [{ value: `pinned:${form.pinnedEndpointId}`, label: t("unavailableModel") }] : []),
          ...endpoints.map((endpoint) => ({ value: `pinned:${endpoint.id}`, label: endpoint.model.id })),
        ]} />
      </label>
      <label>
        <span>{t("ifMissed")}</span>
        <Select disabled={busy} name="misfirePolicy" label={t("ifMissed")} value={form.misfirePolicy}
          onValueChange={(value) => update("misfirePolicy", value as ScheduleFormState["misfirePolicy"])}
          options={[{ value: "fire_once", label: t("runAfterReconnect") }, { value: "skip", label: t("skipMissed") }]} />
      </label>
      {form.frequency !== "once" ? (
        <div className={styles.fullSpan}>
          <ScheduleDate
            name="endDate"
            label={t("endDate")}
            value={form.endDate}
            required={false}
            clearLabel={t("clearEndDate")}
            onChange={(endDate) => update("endDate", endDate)}
          />
        </div>
      ) : null}
        </div>
      </Disclosure>
      </fieldset>
      {review}
      <footer className={styles.footer} data-ui-inline-actions>
        {error === undefined ? null : <p className={styles.error} role="alert">{renderSettingsMessage(t, error)}</p>}
        <button className={buttons.button} data-variant="quiet" type="button" disabled={busy} onClick={cancel}>{t("cancel")}</button>
        {resolution ?? <button key="save" className={buttons.button} data-variant="primary" type="submit" disabled={busy || !form.prompt.trim()}>{form.scheduleId === undefined ? t("scheduleCreateAction") : t("saveChanges")}</button>}
      </footer>
    </form>
  )
}
