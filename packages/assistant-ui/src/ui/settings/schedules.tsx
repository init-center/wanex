import { useListLayoutMotion } from "../primitives/use-list-layout-motion.js";
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ScheduleDefinition, ScheduleDefinitionSummary, ScheduleMutationResult } from "@wanex/assistant";
import type { ActionResult, ScheduleSettingsViewModel, Snapshot } from "../../application/model.js";
import type { DispatchActionResult } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { CalendarClock, Plus } from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { SettingsConfirmation } from "./confirmation.js";
import { SettingsHeading } from "./heading.js";
import { ScheduleRow } from "./schedule-row.js";
import { ScheduleRemoveDialog } from "./schedule-dialogs.js";
import { useSettingsOperation } from "./use-operation.js";
import { ScheduleForm, createForm, formFromDefinition, definitionFromForm, requiredRevision, requiredCreateIdempotencyKey, type ScheduleFormState } from "./schedule-form.js";
import { settingsMessage, renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import styles from "./schedules.module.css";
import buttons from "../primitives/styles.module.css";
import { scheduleTrigger } from "./schedule-format.js";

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
  const listMotion = useListLayoutMotion("schedules");
  const [form, setForm] = useState<ScheduleFormState>()
  const formBaseline = useRef<ScheduleFormState | undefined>(undefined);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [review, setReview] = useState<ScheduleDefinition>();
  const reviewPanel = useRef<HTMLDivElement>(null);
  const editorReturn = useRef<HTMLElement | null>(null);
  const discardReturn = useRef<HTMLElement | null>(null);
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
  const listBusy = busy && form === undefined;
  const canCreate = scheduleSettings.state === "ready" && scheduleSettings.availability?.capabilities.canCreate === true;
  const empty = scheduleSettings.state === "ready" && scheduleSettings.schedules.length === 0;
  const reviewedSessionId = review?.sessionPolicy.kind === "reuse" ? review.sessionPolicy.sessionId : undefined;
  const reviewedEndpointId = review?.modelPolicy.kind === "pinned" ? review.modelPolicy.endpointId : undefined;
  useLayoutEffect(() => { if (review) reviewPanel.current?.focus({ preventScroll: false }); }, [review]);

  function beginCreate(): void {
    if (isBusy()) return
    clearFeedback()
    editorReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConflict(false); setReview(undefined);
    const draft = createForm({ currentSessionId, activeEndpointId: snapshot.view.settings.profile.activeModelEndpointId });
    formBaseline.current = draft;
    setForm(draft)
  }

  async function beginEdit(scheduleId: string, trigger: HTMLButtonElement): Promise<void> {
    if (isBusy()) return;
    editorReturn.current = trigger;
    await run(() => dispatch({
      type: "read-schedule",
      input: { scheduleId },
    }), (result) => {
      const value = scheduleOutput(result, "read-schedule")
      if (result?.ok && value?.kind === "assistant.schedule.found" && value.definition.scheduleId === scheduleId) {
        const draft = formFromDefinition(value.definition);
        formBaseline.current = draft;
        setForm(draft)
        setConflict(false); setReview(undefined);
        return
      }
      setError(result?.ok === false ? result.message : scheduleReadMessage(value))
    })
  }

  function closeEditor(): void {
    if (isBusy()) return;
    if (form && JSON.stringify(form) !== JSON.stringify(formBaseline.current)) { discardReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setConfirmDiscard(true); return; }
    setForm(undefined); clearFeedback();
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (form === undefined || conflict) return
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
      if (scheduleOutput(result, "replace-schedule")?.kind === "assistant.schedule.conflict") { setConflict(true); setReview(undefined); }
      if (result?.ok !== true) {
        setError(result?.message ?? settingsMessage("scheduleSaveFailed"))
        return
      }
      setForm(undefined)
      setStatus(form.scheduleId === undefined ? settingsMessage("scheduleCreated") : settingsMessage("scheduleUpdated"))
    })
  }

  async function reviewConflict(): Promise<void> {
    const scheduleId = form?.scheduleId;
    if (!scheduleId || !conflict) return;
    await run(() => dispatch({ type: "read-schedule", input: { scheduleId } }), result => {
      const value = scheduleOutput(result, "read-schedule");
      if (result?.ok && value?.kind === "assistant.schedule.found" && value.definition.scheduleId === scheduleId) setReview(value.definition);
      else setError(result?.ok === false ? result.message : scheduleReadMessage(value));
    });
  }

  function acceptReviewedRevision(): void {
    if (isBusy() || !review || !form || review.scheduleId !== form.scheduleId) return;
    setForm({ ...form, revision: review.revision });
    setConflict(false); setReview(undefined); clearFeedback();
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
    <section className={styles.page} data-ui-schedule-settings>
      <SettingsHeading className={styles.heading} title={t("schedules")} description={t("schedulesHint")}>
        {canCreate && !empty ? (
          <button
            ref={addButton}
            type="button"
            className={buttons.button}
            data-variant="primary"
            disabled={listBusy}
            onClick={beginCreate}
            data-ui-schedule-create
          >
            <Plus size={14} /> {t("addSchedule")}
          </button>
        ) : null}
      </SettingsHeading>

      {scheduleSettings.state === "failed" ? (
        <p className={styles.error} role="alert" data-ui-schedule-error>
          {scheduleSettings.message ?? t("schedulesLoadFailed")}
        </p>
      ) : scheduleSettings.state === "unavailable" ? (
        <p className={styles.status} data-ui-schedule-unavailable>
          {scheduleSettings.availability?.reason === "not_configured" ? t("schedulesNotConfigured") : scheduleSettings.message ?? t("schedulesUnavailable")}
        </p>
      ) : empty ? (
        <div className={styles.empty} data-ui-schedule-empty>
          <span className={styles.emptyMark}><CalendarClock size={20}/></span>
          <div><strong>{t("scheduleEmptyTitle")}</strong><p>{t("scheduleEmptyHint")}</p></div>
          {canCreate ? <button ref={addButton} type="button" className={buttons.button} data-variant="primary" disabled={listBusy} onClick={beginCreate} data-ui-schedule-create><Plus size={14}/>{t("addSchedule")}</button> : null}
        </div>
      ) : null}

      {scheduleSettings.state === "ready" && scheduleSettings.schedules.length > 0 ? (
        <ul ref={listMotion} className={styles.list} aria-label={t("schedules")} data-ui-schedule-list>
          {scheduleSettings.schedules.map((schedule) => (
            <ScheduleRow key={schedule.scheduleId} schedule={schedule} busy={listBusy}
              canSetEnabled={scheduleSettings.availability?.capabilities.canSetEnabled === true}
              canEdit={scheduleSettings.availability?.capabilities.canEdit === true}
              canRemove={scheduleSettings.availability?.capabilities.canRemove === true}
              setEnabled={enabled => void setEnabled(schedule.scheduleId, schedule.revision, enabled)}
              edit={trigger => void beginEdit(schedule.scheduleId, trigger)}
              remove={trigger => beginRemove(schedule, trigger)} />
          ))}
        </ul>
      ) : null}

      {form === undefined ? null : (
        <EditorDialog title={t(form.scheduleId === undefined ? "newSchedule" : "editSchedule")} closeLabel={t("close")} busy={busy} returnFocus={editorReturn} onClose={closeEditor}>
        <ScheduleForm
          key={form.scheduleId ?? form.createIdempotencyKey}
          form={form}
          endpoints={endpoints}
          currentSessionId={currentSessionId}
          busy={busy}
          save={save}
          setForm={setForm}
          cancel={closeEditor}
          error={error}
          review={review ? <div className={styles.review} ref={reviewPanel} tabIndex={-1} data-ui-schedule-review><h3>{t("scheduleSavedConfiguration")}</h3><p>{review.title ?? t("untitledSchedule")}</p><p>{review.prompt}</p><p>{scheduleTrigger(review.trigger, t, i18n.language)}</p>
            <dl><div><dt>{t("session")}</dt><dd>{reviewedSessionId === undefined ? t("newSession") : snapshot.view.recentSessions.find(session => session.sessionId === reviewedSessionId)?.label ?? reviewedSessionId}</dd></div>
              <div><dt>{t("model")}</dt><dd>{reviewedEndpointId === undefined ? t("activeModel") : endpoints.find(endpoint => endpoint.id === reviewedEndpointId)?.model.id ?? t("unavailableModel")}</dd></div>
              <div><dt>{t("ifMissed")}</dt><dd>{t(review.misfirePolicy === "skip" ? "skipMissed" : "runAfterReconnect")}</dd></div>
              <div><dt>{t("enabled")}</dt><dd>{t(review.enabled ? "enabled" : "scheduleStates.disabled")}</dd></div></dl>
          </div> : null}
          resolution={conflict ? <button key="resolve" type="button" className={buttons.button} data-variant="primary" disabled={busy} onClick={event => { event.preventDefault(); if (review) acceptReviewedRevision(); else void reviewConflict(); }} data-ui-schedule-resolve>{t(review ? "scheduleUseRevision" : "scheduleReviewCurrent")}</button> : undefined}
        />
        {confirmDiscard ? <SettingsConfirmation qa="schedule-draft" title={t("unsavedChanges")} description={t("unsavedChangesHint")}
          busy={busy} isBusy={isBusy} returnFocus={discardReturn} fallbackFocus={editorReturn}
          confirmLabel={t("discardChanges")} cancelLabel={t("keepEditing")} onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => { setConfirmDiscard(false); setForm(undefined); clearFeedback(); }}/> : null}
        </EditorDialog>
      )}

      {error === undefined || form !== undefined || removeTarget !== undefined ? null : <p className={styles.error} role="alert" data-ui-schedule-feedback>{renderSettingsMessage(t, error)}</p>}
      {status === undefined ? null : <p className={styles.status} role="status" data-ui-schedule-status>{renderSettingsMessage(t, status)}</p>}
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
