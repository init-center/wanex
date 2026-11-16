import { useState, type FormEvent, type ReactNode } from "react";
import type { ScheduleDefinition, ScheduleDefinitionInput, ScheduleSessionPolicy, ScheduleTrigger } from "@wanex/assistant";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { Segmented } from "../primitives/segmented.js";
import { Select } from "../primitives/select.js";
import { Switch } from "../primitives/switch.js";
import buttons from "../primitives/styles.module.css";
import fields from "./capabilities.module.css";
import styles from "./schedules.module.css";
import { SettingsDisplayError, renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { cronSchedule } from "./schedule-format.js";

type TriggerKind = ScheduleTrigger["kind"]
type IntervalUnit = "seconds" | "minutes" | "hours" | "days"
type SessionMode = ScheduleSessionPolicy["kind"]
type ModelMode = "active" | "pinned"

export interface ScheduleFormState {
  readonly scheduleId?: string
  readonly revision?: number
  readonly createIdempotencyKey?: string
  readonly title: string
  readonly prompt: string
  readonly triggerKind: TriggerKind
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
  readonly misfirePolicy: "fire_once" | "skip"
  readonly enabled: boolean
}

export function ScheduleForm({
  form,
  endpoints,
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
  const [custom, setCustom] = useState(cronPreset(form) === undefined);
  const update = <K extends keyof ScheduleFormState>(
    key: K,
    value: ScheduleFormState[K],
  ): void => setForm({ ...form, [key]: value })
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
      <div className={styles.field}>
        <span>{t("frequency")}</span>
        <Segmented disabled={busy} label={t("frequency")} value={custom ? "custom" : cronPreset(form) ?? "custom"} options={(["daily", "weekdays", "weekly", "custom"] as const).map(value => ({ value, label: t(value) }))}
          onChange={value => {
            if (value === "custom") { setCustom(true); return; }
            setCustom(false);
            const match = /^(\d+) (\d+) \* \* (?:\*|1-5|1)$/.exec(form.cronExpression);
            setForm({ ...form, triggerKind: "cron", cronExpression: `${match?.[1] ?? "0"} ${match?.[2] ?? "9"} * * ${value === "daily" ? "*" : value === "weekdays" ? "1-5" : "1"}` });
          }}/>
      </div>
      {!custom && cronPreset(form) ? <label className={styles.time}><span>{t("time")}</span><input className={fields.field} data-ui-field type="time" required value={cronTime(form)} onChange={event => {
        const [hour, minute] = event.target.value.split(":");
        const parts = form.cronExpression.split(" ");
        setForm({ ...form, cronExpression: `${Number(minute)} ${Number(hour)} * * ${parts[4]}` });
      }}/></label> : null}
      <Disclosure className={fields.disclosure} defaultOpen={custom} key={custom ? "custom" : "simple"}>
        <DisclosureTrigger>{t("advancedOptions")}</DisclosureTrigger>
        <div className={styles.advanced}>
      <label>
        <span>{t("trigger")}</span>
        <Select disabled={busy} name="triggerKind" label={t("trigger")} value={form.triggerKind}
          onValueChange={(value) => update("triggerKind", value as TriggerKind)}
          options={[{ value: "once", label: t("once") }, { value: "interval", label: t("interval") }, { value: "cron", label: t("cron") }]} />
      </label>
      {form.triggerKind === "once" ? (
        <label><span>{t("runAt")}</span><input className={fields.field} data-ui-field name="onceAt" type="datetime-local" required value={form.onceAt} onChange={(event) => update("onceAt", event.target.value)} /></label>
      ) : form.triggerKind === "interval" ? (
        <>
          <label><span>{t("startAt")}</span><input className={fields.field} data-ui-field name="intervalAnchorAt" type="datetime-local" required value={form.intervalAnchorAt} onChange={(event) => update("intervalAnchorAt", event.target.value)} /></label>
          <label><span>{t("repeat")}</span><span className={styles.inline}><input className={fields.field} data-ui-field name="intervalValue" type="number" min={1} required value={form.intervalValue} onChange={(event) => update("intervalValue", event.target.value)} /><Select disabled={busy} name="intervalUnit" label={t("repeatUnit")} value={form.intervalUnit} onValueChange={(value) => update("intervalUnit", value as IntervalUnit)} options={(["seconds", "minutes", "hours", "days"] as const).map((value) => ({ value, label: t(`units.${value}`) }))} /></span></label>
        </>
      ) : (
        <>
          <label><span>{t("cronExpression")}</span><input className={fields.field} data-ui-field name="cronExpression" required maxLength={256} value={form.cronExpression} onChange={(event) => update("cronExpression", event.target.value)} placeholder="0 9 * * 1-5" /></label>
          <label><span>{t("timeZone")}</span><input className={fields.field} data-ui-field name="timeZone" required maxLength={128} value={form.timeZone} onChange={(event) => update("timeZone", event.target.value)} /></label>
        </>
      )}
      <label>
        <span>{t("session")}</span>
        <Select disabled={busy} name="sessionMode" label={t("session")} value={form.sessionMode} onValueChange={(value) => {
          const mode = value as SessionMode
          setForm({
            ...form,
            sessionMode: mode,
            ...(mode === "reuse" && form.reuseSessionId.length === 0 && currentSessionId !== undefined
              ? { reuseSessionId: currentSessionId }
              : {}),
          })
        }} options={[
          { value: "isolated", label: t("newSession") },
          ...(currentSessionId !== undefined || form.reuseSessionId.length > 0
            ? [{ value: "reuse", label: t(form.scheduleId === undefined ? "currentConversation" : "linkedConversation") }]
            : []),
        ]} />
      </label>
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
      <label className={styles.toggle}><span>{t("enabled")}</span><Switch name="enabled" disabled={busy} checked={form.enabled} onChange={event => update("enabled", event.target.checked)}/></label>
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

export function createForm(request: {
  readonly currentSessionId: string | undefined
  readonly activeEndpointId: string | undefined
}): ScheduleFormState {
  const now = Date.now() + 5 * 60_000
  return {
    createIdempotencyKey: createRequestId(),
    title: "",
    prompt: "",
    triggerKind: "cron",
    onceAt: timestampToInput(now),
    intervalAnchorAt: timestampToInput(now),
    intervalValue: "1",
    intervalUnit: "hours",
    cronExpression: "0 9 * * *",
    timeZone: localTimeZone(),
    sessionMode: "isolated",
    reuseSessionId: request.currentSessionId ?? "",
    modelMode: "active",
    pinnedEndpointId: request.activeEndpointId ?? "",
    misfirePolicy: "skip",
    enabled: true,
  }
}

export function formFromDefinition(definition: ScheduleDefinition): ScheduleFormState {
  const trigger = definition.trigger
  const interval = trigger.kind === "interval" ? intervalFields(trigger.intervalMs) : undefined
  return {
    scheduleId: definition.scheduleId,
    revision: definition.revision,
    title: definition.title ?? "",
    prompt: definition.prompt,
    triggerKind: trigger.kind,
    onceAt: trigger.kind === "once" ? timestampToInput(trigger.at) : timestampToInput(Date.now() + 300_000),
    intervalAnchorAt: trigger.kind === "interval" ? timestampToInput(trigger.anchorAt) : timestampToInput(Date.now() + 300_000),
    intervalValue: interval?.value ?? "1",
    intervalUnit: interval?.unit ?? "hours",
    cronExpression: trigger.kind === "cron" ? trigger.expression : "0 9 * * 1-5",
    timeZone: trigger.kind === "cron" ? trigger.timeZone : localTimeZone(),
    sessionMode: definition.sessionPolicy.kind,
    reuseSessionId: definition.sessionPolicy.kind === "reuse" ? definition.sessionPolicy.sessionId : "",
    modelMode: definition.modelPolicy.kind,
    pinnedEndpointId: definition.modelPolicy.kind === "pinned" ? definition.modelPolicy.endpointId : "",
    misfirePolicy: definition.misfirePolicy,
    enabled: definition.enabled,
  }
}

export function definitionFromForm(form: ScheduleFormState): ScheduleDefinitionInput {
  const trigger = form.triggerKind === "once"
    ? { kind: "once" as const, at: inputToTimestamp(form.onceAt) }
    : form.triggerKind === "interval"
      ? { kind: "interval" as const, anchorAt: inputToTimestamp(form.intervalAnchorAt), intervalMs: intervalMilliseconds(form.intervalValue, form.intervalUnit) }
      : { kind: "cron" as const, expression: form.cronExpression.trim(), timeZone: form.timeZone.trim() }
  return {
    ...(form.title.trim().length === 0 ? {} : { title: form.title.trim() }),
    prompt: form.prompt.trim(),
    enabled: form.enabled,
    trigger,
    sessionPolicy: form.sessionMode === "reuse"
      ? { kind: "reuse", sessionId: form.reuseSessionId }
      : { kind: "isolated" },
    modelPolicy: form.modelMode === "pinned"
      ? { kind: "pinned", endpointId: form.pinnedEndpointId }
      : { kind: "active" },
    misfirePolicy: form.misfirePolicy,
  }
}

function intervalFields(intervalMs: number): { readonly value: string; readonly unit: IntervalUnit } {
  if (intervalMs % 86_400_000 === 0) return { value: String(intervalMs / 86_400_000), unit: "days" }
  if (intervalMs % 3_600_000 === 0) return { value: String(intervalMs / 3_600_000), unit: "hours" }
  if (intervalMs % 60_000 === 0) return { value: String(intervalMs / 60_000), unit: "minutes" }
  return { value: String(Math.max(1, Math.round(intervalMs / 1_000))), unit: "seconds" }
}

function intervalMilliseconds(value: string, unit: IntervalUnit): number {
  const amount = Number(value)
  if (!Number.isSafeInteger(amount) || amount < 1) throw new SettingsDisplayError({ key: "positiveInterval" })
  const multiplier: Record<IntervalUnit, number> = {
    seconds: 1_000,
    minutes: 60_000,
    hours: 3_600_000,
    days: 86_400_000,
  }
  const milliseconds = amount * multiplier[unit]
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
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function inputToTimestamp(value: string): number {
  const timestamp = new Date(value).getTime()
  if (!Number.isFinite(timestamp)) throw new SettingsDisplayError({ key: "validDate" })
  return timestamp
}

function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
}

function createRequestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID
  if (randomUuid === undefined) throw new SettingsDisplayError({ key: "requiresCrypto" })
  return randomUuid.call(globalThis.crypto)
}

function cronPreset(form: ScheduleFormState): "daily" | "weekdays" | "weekly" | undefined {
  return form.triggerKind === "cron" ? cronSchedule(form.cronExpression)?.frequency : undefined;
}
function cronTime(form: ScheduleFormState): string {
  const [minute, hour] = form.cronExpression.split(" ");
  return `${hour!.padStart(2, "0")}:${minute!.padStart(2, "0")}`;
}
