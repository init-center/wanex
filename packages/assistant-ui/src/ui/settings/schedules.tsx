import settingsStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { settingsMessage, SettingsDisplayError, renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  CalendarClock,
  Check,
  Pencil,
  Plus,
  Power,
  Trash2,
  X,
} from "../icons/index.js"
import { Select } from "../primitives/select.js"
import {
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import type {
  ActionResult,
  ScheduleSettingsViewModel,
  Snapshot,
} from "../../application/model.js"
import { scheduleNextRun, scheduleOutcome, scheduleTrigger } from "./schedule-format.js"
import type {
  ScheduleDefinitionInput,
  ScheduleMutationResult,
  ScheduleDefinition,
  ScheduleDefinitionSummary,
  ScheduleSessionPolicy,
  ScheduleTrigger,
} from "@wanex/assistant"
import type { DispatchActionResult } from "../shared/action.js"
import { cx } from "../cx.js";
import { ScheduleRemoveDialog } from "./schedule-dialogs.js"
import { useSettingsOperation } from "./use-operation.js"

type TriggerKind = ScheduleTrigger["kind"]
type IntervalUnit = "seconds" | "minutes" | "hours" | "days"
type SessionMode = ScheduleSessionPolicy["kind"]
type ModelMode = "active" | "pinned"

interface ScheduleFormState {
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

export function SchedulesSection({
  scheduleSettings,
  snapshot,
  dispatch,
}: {
  readonly scheduleSettings: ScheduleSettingsViewModel
  readonly snapshot: Snapshot
  readonly dispatch: DispatchActionResult
}): ReactNode {
  const { t, i18n } = useAppTranslation("settings");
  const [form, setForm] = useState<ScheduleFormState>()
  const [error, setError] = useState<SettingsFeedback>()
  const [status, setStatus] = useState<SettingsFeedback>()
  const [removeTarget, setRemoveTarget] = useState<ScheduleDefinitionSummary>()
  const removeTrigger = useRef<HTMLButtonElement | null>(null)
  const removeFocus = useRef<HTMLButtonElement | null>(null)
  const addButton = useRef<HTMLButtonElement | null>(null)
  const { busy, isBusy, run } = useSettingsOperation(clearFeedback, setError)
  const endpoints = useMemo(
    () => snapshot.view.settings.profile.endpoints.filter(
      (endpoint) => endpoint.model.operations.includes("conversation"),
    ),
    [snapshot.view.settings.profile.endpoints],
  )
  const currentSessionId = snapshot.conversation.sessionId

  function beginCreate(): void {
    if (isBusy()) return
    clearFeedback()
    setForm(createForm({
      currentSessionId,
      activeEndpointId: snapshot.view.settings.profile.activeModelEndpointId,
    }))
  }

  async function beginEdit(scheduleId: string): Promise<void> {
    await run(() => dispatch({
      type: "read-schedule",
      input: { scheduleId },
    }), (result) => {
      const value = scheduleOutput(result, "read-schedule")
      if (value?.kind === "assistant.schedule.found") {
        setForm(formFromDefinition(value.definition))
        return
      }
      setError(result?.ok === false ? result.message : scheduleReadMessage(value))
    })
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (form === undefined) return
    await run(async () => {
      const definition = definitionFromForm(form)
      return form.scheduleId === undefined
        ? await dispatch({
          type: "create-schedule",
          input: {
            definition,
            idempotencyKey: requiredCreateIdempotencyKey(form),
          },
        })
        : await dispatch({
          type: "replace-schedule",
          input: {
            scheduleId: form.scheduleId,
            expectedRevision: requiredRevision(form),
            definition: {
              ...definition,
              enabled: form.enabled,
            },
          },
        })
    }, (result) => {
      if (result?.ok !== true) {
        setError(result?.message ?? settingsMessage("scheduleSaveFailed"))
        return
      }
      setForm(undefined)
      setStatus(form.scheduleId === undefined ? settingsMessage("scheduleCreated") : settingsMessage("scheduleUpdated"))
    })
  }

  async function setEnabled(
    scheduleId: string,
    revision: number,
    enabled: boolean,
  ): Promise<void> {
    await run(() => dispatch({
      type: "set-schedule-enabled",
      input: { scheduleId, expectedRevision: revision, enabled },
    }), (result) => {
      if (result?.ok === true) {
        setStatus(enabled ? settingsMessage("scheduleEnabled") : settingsMessage("scheduleDisabled"))
      } else {
        setError(result?.message ?? settingsMessage("scheduleStateFailed"))
      }
    })
  }

  async function remove(
    scheduleId: string,
    revision: number,
  ): Promise<void> {
    await run(() => dispatch({
      type: "remove-schedule",
      input: { scheduleId, expectedRevision: revision },
    }), (result) => {
      if (result?.ok === true) {
        if (form?.scheduleId === scheduleId) setForm(undefined)
        setRemoveTarget(undefined)
        setStatus(settingsMessage("scheduleRemoved"))
      } else {
        setError(result?.message ?? settingsMessage("scheduleRemoveFailed"))
      }
    })
  }

  function beginRemove(
    schedule: ScheduleDefinitionSummary,
    trigger: HTMLButtonElement,
  ): void {
    if (isBusy()) return
    removeTrigger.current = trigger
    setRemoveTarget(schedule)
    clearFeedback()
  }

  function cancelRemove(): void {
    if (isBusy()) return
    setRemoveTarget(undefined)
  }

  function clearFeedback(): void {
    setError(undefined)
    setStatus(undefined)
  }

  return (
    <section className={settingsStyles["schedule-section"]} data-ui-schedule-settings>
      <div className={cx(settingsStyles["settings-heading"], settingsStyles["schedule-heading"])}>
        <div><CalendarClock size={15} /><strong>{t("schedules")}</strong></div>
        {scheduleSettings.state === "ready" &&
          scheduleSettings.availability?.capabilities.canCreate ? (
          <button
            ref={addButton}
            type="button"
            className={settingsStyles["schedule-add"]}
            disabled={busy || form !== undefined}
            onClick={beginCreate}
            data-ui-schedule-create
          >
            <Plus size={14} /> {t("addSchedule")}
          </button>
        ) : null}
      </div>

      {scheduleSettings.state === "failed" ? (
        <p className={settingsStyles["settings-error"]} role="alert" data-ui-schedule-error>
          {scheduleSettings.message ?? t("schedulesLoadFailed")}
        </p>
      ) : scheduleSettings.state === "unavailable" ? (
        <p className={sharedStyles["muted"]} data-ui-schedule-unavailable>
          {scheduleSettings.availability?.reason === "not_configured" ? t("schedulesNotConfigured") : scheduleSettings.message ?? t("schedulesUnavailable")}
        </p>
      ) : scheduleSettings.schedules.length === 0 && form === undefined ? (
        <p className={cx(sharedStyles["muted"], settingsStyles["schedule-empty"])} data-ui-schedule-empty>
          {t("schedulesEmpty")}
        </p>
      ) : null}

      {scheduleSettings.state === "ready" && scheduleSettings.schedules.length > 0 ? (
        <ul className={settingsStyles["schedule-list"]} aria-label={t("schedules")} data-ui-schedule-list>
          {scheduleSettings.schedules.map((schedule) => (
            <li key={schedule.scheduleId} className={settingsStyles["schedule-row"]} data-ui-schedule={schedule.scheduleId}>
              <div className={settingsStyles["schedule-summary"]}>
                <div className={settingsStyles["schedule-title-line"]}>
                  <strong>{schedule.title ?? t("untitledSchedule")}</strong>
                  <span className={settingsStyles["schedule-state"]} data-ui-schedule-state={schedule.status.state}>{t(`scheduleStates.${schedule.status.state}`)}</span>
                </div>
                <span>{scheduleTrigger(schedule.trigger, t, i18n.language)}</span>
                <small>{scheduleNextRun(schedule.status, t, i18n.language)} · {scheduleOutcome(schedule, t, i18n.language)}</small>
              </div>
              <div className={settingsStyles["schedule-controls"]}>
                {scheduleSettings.availability?.capabilities.canSetEnabled ? (
                  <button
                    type="button"
                    className={sharedStyles["icon-button"]} data-ui-icon-button
                    disabled={busy}
                    onClick={() => void setEnabled(schedule.scheduleId, schedule.revision, !schedule.enabled)}
                    aria-label={t(schedule.enabled ? "disableName" : "enableName", { name: schedule.title ?? t("schedule") })}
                    title={schedule.enabled ? t("disableSchedule") : t("enableSchedule")}
                    data-ui-schedule-toggle={schedule.scheduleId}
                  >
                    <Power size={14} />
                  </button>
                ) : null}
                {scheduleSettings.availability?.capabilities.canEdit ? (
                  <button
                    type="button"
                    className={sharedStyles["icon-button"]} data-ui-icon-button
                    disabled={busy}
                    onClick={() => void beginEdit(schedule.scheduleId)}
                    aria-label={t("editName", { name: schedule.title ?? t("schedule") })}
                    title={t("editSchedule")}
                    data-ui-schedule-edit={schedule.scheduleId}
                  >
                    <Pencil size={14} />
                  </button>
                ) : null}
                {scheduleSettings.availability?.capabilities.canRemove ? (
                  <button
                    type="button"
                    className={cx(sharedStyles["icon-button"], settingsStyles["danger-icon"])} data-ui-icon-button
                    disabled={busy}
                    onClick={(event) => beginRemove(schedule, event.currentTarget)}
                    aria-label={t("removeName", { name: schedule.title ?? t("schedule") })}
                    title={t("removeSchedule")}
                    data-ui-schedule-remove={schedule.scheduleId}
                  >
                    <Trash2 size={14} />
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {form === undefined ? null : (
        <ScheduleForm
          form={form}
          endpoints={endpoints}
          currentSessionId={currentSessionId}
          busy={busy}
          save={save}
          setForm={setForm}
          cancel={() => {
            setForm(undefined)
            clearFeedback()
          }}
        />
      )}

      {error === undefined || removeTarget !== undefined ? null : <p className={settingsStyles["settings-error"]} role="alert" data-ui-schedule-feedback>{renderSettingsMessage(t, error)}</p>}
      {status === undefined ? null : <p className={settingsStyles["success"]} role="status" data-ui-schedule-status>{renderSettingsMessage(t, status)}</p>}
      {removeTarget === undefined ? null : (
        <ScheduleRemoveDialog
          schedule={removeTarget}
          busy={busy}
          isBusy={isBusy}
          error={error}
          initialFocus={removeFocus}
          returnFocus={removeTrigger}
          fallbackFocus={addButton}
          confirm={() => remove(removeTarget.scheduleId, removeTarget.revision)}
          cancel={cancelRemove}
        />
      )}
    </section>
  )
}

function ScheduleForm({
  form,
  endpoints,
  currentSessionId,
  busy,
  save,
  setForm,
  cancel,
}: {
  readonly form: ScheduleFormState
  readonly endpoints: Snapshot["view"]["settings"]["profile"]["endpoints"]
  readonly currentSessionId: string | undefined
  readonly busy: boolean
  readonly save: (event: FormEvent<HTMLFormElement>) => Promise<void>
  readonly setForm: (form: ScheduleFormState) => void
  readonly cancel: () => void
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const update = <K extends keyof ScheduleFormState>(
    key: K,
    value: ScheduleFormState[K],
  ): void => setForm({ ...form, [key]: value })
  return (
    <form className={settingsStyles["schedule-form"]} data-ui-schedule-form onSubmit={(event) => void save(event)}>
      <div className={settingsStyles["schedule-form-heading"]}>
        <strong>{form.scheduleId === undefined ? t("newSchedule") : t("editSchedule")}</strong>
        <button type="button" className={sharedStyles["icon-button"]} data-ui-icon-button onClick={cancel} aria-label={t("closeScheduleForm")} title={t("closeScheduleForm")}>
          <X size={15} />
        </button>
      </div>
      <label>
        <span>{t("name")}</span>
        <input data-ui-field name="title" value={form.title} maxLength={200} onChange={(event) => update("title", event.target.value)} placeholder={t("optional")} />
      </label>
      <label className={settingsStyles["schedule-form-wide"]}>
        <span>{t("prompt")}</span>
        <textarea data-ui-field name="prompt" value={form.prompt} required maxLength={65_536} rows={3} onChange={(event) => update("prompt", event.target.value)} placeholder={t("promptHint")} />
      </label>
      <label>
        <span>{t("trigger")}</span>
        <Select name="triggerKind" label={t("trigger")} value={form.triggerKind}
          onValueChange={(value) => update("triggerKind", value as TriggerKind)}
          options={[{ value: "once", label: t("once") }, { value: "interval", label: t("interval") }, { value: "cron", label: t("cron") }]} />
      </label>
      {form.triggerKind === "once" ? (
        <label><span>{t("runAt")}</span><input data-ui-field name="onceAt" type="datetime-local" required value={form.onceAt} onChange={(event) => update("onceAt", event.target.value)} /></label>
      ) : form.triggerKind === "interval" ? (
        <>
          <label><span>{t("startAt")}</span><input data-ui-field name="intervalAnchorAt" type="datetime-local" required value={form.intervalAnchorAt} onChange={(event) => update("intervalAnchorAt", event.target.value)} /></label>
          <label><span>{t("repeat")}</span><span className={settingsStyles["schedule-inline-field"]}><input data-ui-field name="intervalValue" type="number" min={1} required value={form.intervalValue} onChange={(event) => update("intervalValue", event.target.value)} /><Select name="intervalUnit" label={t("repeatUnit")} value={form.intervalUnit} onValueChange={(value) => update("intervalUnit", value as IntervalUnit)} options={(["seconds", "minutes", "hours", "days"] as const).map((value) => ({ value, label: t(`units.${value}`) }))} /></span></label>
        </>
      ) : (
        <>
          <label><span>{t("cronExpression")}</span><input data-ui-field name="cronExpression" required maxLength={256} value={form.cronExpression} onChange={(event) => update("cronExpression", event.target.value)} placeholder="0 9 * * 1-5" /></label>
          <label><span>{t("timeZone")}</span><input data-ui-field name="timeZone" required maxLength={128} value={form.timeZone} onChange={(event) => update("timeZone", event.target.value)} /></label>
        </>
      )}
      <label>
        <span>{t("session")}</span>
        <Select name="sessionMode" label={t("session")} value={form.sessionMode} onValueChange={(value) => {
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
      <div />
      <label>
        <span>{t("model")}</span>
        <Select name="modelMode" label={t("model")} value={form.modelMode === "active" ? "active" : `pinned:${form.pinnedEndpointId}`} onValueChange={(value) => {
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
        <Select name="misfirePolicy" label={t("ifMissed")} value={form.misfirePolicy}
          onValueChange={(value) => update("misfirePolicy", value as ScheduleFormState["misfirePolicy"])}
          options={[{ value: "fire_once", label: t("runAfterReconnect") }, { value: "skip", label: t("skipMissed") }]} />
      </label>
      <label className={cx(settingsStyles["checkbox"], settingsStyles["schedule-form-wide"])}><input name="enabled" type="checkbox" checked={form.enabled} onChange={(event) => update("enabled", event.target.checked)} /><span>{t("enabled")}</span></label>
      <div className={cx(sharedStyles["inline-actions"], settingsStyles["schedule-form-wide"])} data-ui-inline-actions>
        <button type="submit" disabled={busy}><Check size={14} /> {form.scheduleId === undefined ? t("createSchedule") : t("saveChanges")}</button>
        <button type="button" disabled={busy} onClick={cancel}>{t("cancel")}</button>
      </div>
    </form>
  )
}

function createForm(request: {
  readonly currentSessionId: string | undefined
  readonly activeEndpointId: string | undefined
}): ScheduleFormState {
  const now = Date.now() + 5 * 60_000
  return {
    createIdempotencyKey: createRequestId(),
    title: "",
    prompt: "",
    triggerKind: "interval",
    onceAt: timestampToInput(now),
    intervalAnchorAt: timestampToInput(now),
    intervalValue: "1",
    intervalUnit: "hours",
    cronExpression: "0 9 * * 1-5",
    timeZone: localTimeZone(),
    sessionMode: "isolated",
    reuseSessionId: request.currentSessionId ?? "",
    modelMode: "active",
    pinnedEndpointId: request.activeEndpointId ?? "",
    misfirePolicy: "skip",
    enabled: true,
  }
}

function formFromDefinition(definition: ScheduleDefinition): ScheduleFormState {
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

function definitionFromForm(form: ScheduleFormState): ScheduleDefinitionInput {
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

function requiredRevision(form: ScheduleFormState): number {
  if (form.revision === undefined) throw new SettingsDisplayError({ key: "missingRevision" })
  return form.revision
}

function requiredCreateIdempotencyKey(form: ScheduleFormState): string {
  if (form.createIdempotencyKey === undefined) {
    throw new SettingsDisplayError({ key: "missingCreateIdentity" })
  }
  return form.createIdempotencyKey
}

function scheduleOutput(
  result: ActionResult | undefined,
  action: ActionResult["action"],
): ScheduleMutationResult | Extract<NonNullable<ActionResult["output"]>, { readonly kind: "web.schedule-action" }>["result"] | undefined {
  return result?.output?.kind === "web.schedule-action" && result.output.action === action
    ? result.output.result
    : undefined
}

function scheduleReadMessage(value: ReturnType<typeof scheduleOutput>): SettingsFeedback {
  if (value?.kind === "assistant.schedule.missing") return settingsMessage("scheduleMissing")
  if (value?.kind === "assistant.schedule.unavailable") return settingsMessage("schedulesUnavailable")
  return settingsMessage("scheduleLoadFailed")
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
