import { useListLayoutMotion } from "../primitives/use-list-layout-motion.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AssistantProfile } from "@wanex/assistant/assistants";
import { parseAssistantLibraryOutput } from "../shared/assistant-library.js";
import type {
  ScheduleDefinition,
  ScheduleDefinitionSummary,
  ScheduleMutationResult,
  ScheduleRunRecord,
} from "@wanex/assistant";
import type { ActionResult, ScheduleSettingsViewModel, Snapshot } from "../../application/model.js";
import type {
  ChannelAccountView,
  ChannelSettingsClient,
  ScheduleChannelPushBinding,
} from "../../client/contracts.js";
import type { DispatchActionResult } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { CalendarClock, MessageSquare, Plus, Search } from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { Select } from "../primitives/select.js";
import { StatusToast } from "../primitives/toast.js";
import { SettingsConfirmation } from "./confirmation.js";
import { SettingsHeading } from "./heading.js";
import { ScheduleRow } from "./schedule-row.js";
import { ScheduleHistoryDialog, ScheduleRemoveDialog } from "./schedule-dialogs.js";
import { useSettingsOperation } from "./use-operation.js";
import { ScheduleForm } from "./schedule-form.js";
import {
  createForm,
  createScheduleRequestId,
  definitionFromForm,
  duplicateFormFromDefinition,
  formFromDefinition,
  requiredCreateIdempotencyKey,
  requiredRevision,
  type ScheduleFormState,
} from "./schedule-draft.js";
import { settingsMessage, renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import styles from "./schedules.module.css";
import buttons from "../primitives/styles.module.css";
import { scheduleOutcomeTone, scheduleTrigger } from "./schedule-format.js";

type ScheduleFilter = "all" | "active" | "paused" | "attention";
type ScheduleSort = "next" | "updated";

export function SchedulesSection({
  scheduleSettings,
  snapshot,
  dispatch,
  channelSettings,
  onOpenSession,
  navigationGuard,
}: {
  readonly scheduleSettings: ScheduleSettingsViewModel
  readonly snapshot: Snapshot
  readonly dispatch: DispatchActionResult
  readonly channelSettings?: ChannelSettingsClient
  readonly onOpenSession?: (sessionId: string) => void
  readonly navigationGuard?: import("./assistants.js").SettingsNavigationGuard
}): ReactNode {
  const { t, i18n } = useAppTranslation("settings");
  const listMotion = useListLayoutMotion("schedules");
  const [form, setForm] = useState<ScheduleFormState>()
  const formBaseline = useRef<ScheduleFormState | undefined>(undefined);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const pendingNavigation = useRef<(() => void) | undefined>(undefined);
  const [conflict, setConflict] = useState(false);
  const [review, setReview] = useState<ScheduleDefinition>();
  const reviewPanel = useRef<HTMLDivElement>(null);
  const editorReturn = useRef<HTMLElement | null>(null);
  const discardReturn = useRef<HTMLElement | null>(null);
  const [error, setError] = useState<SettingsFeedback>()
  const [status, setStatus] = useState<SettingsFeedback>()
  const [triggeredSessionId, setTriggeredSessionId] = useState<string>()
  const [removeTarget, setRemoveTarget] = useState<ScheduleDefinitionSummary>()
  const removeTrigger = useRef<HTMLButtonElement | null>(null)
  const removeFocus = useRef<HTMLButtonElement | null>(null)
  const [historyTarget, setHistoryTarget] = useState<{
    readonly schedule: ScheduleDefinitionSummary;
    readonly runs: readonly ScheduleRunRecord[];
  }>()
  const historyTrigger = useRef<HTMLButtonElement | null>(null)
  const historyFocus = useRef<HTMLButtonElement | null>(null)
  const addButton = useRef<HTMLButtonElement | null>(null)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<ScheduleFilter>("all")
  const [sort, setSort] = useState<ScheduleSort>("next")
  const [extraSchedules, setExtraSchedules] = useState<readonly ScheduleDefinitionSummary[]>([])
  const [extraCursor, setExtraCursor] = useState<string | undefined>(undefined)
  const [pagedLoaded, setPagedLoaded] = useState(false)
  const [assistants, setAssistants] = useState<readonly AssistantProfile[]>([])
  const assistantsLoaded = useRef(false)
  const [pushChannels, setPushChannels] = useState<readonly ChannelAccountView[]>([])
  const [pushBindings, setPushBindings] = useState<ReadonlyMap<string, ScheduleChannelPushBinding>>(
    () => new Map(),
  )
  const dispatchRef = useRef(dispatch)
  dispatchRef.current = dispatch
  const { busy, isBusy, run } = useSettingsOperation(clearFeedback, setError)

  useEffect(() => {
    setExtraSchedules([]);
    setExtraCursor(undefined);
    setPagedLoaded(false);
  }, [scheduleSettings.schedules]);

  useEffect(() => {
    if (!navigationGuard) return;
    const guard = (next: () => void) => {
      if (isBusy()) return;
      if (form !== undefined) {
        if (JSON.stringify(form) !== JSON.stringify(formBaseline.current)) {
          discardReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          pendingNavigation.current = next;
          setConfirmDiscard(true);
          return;
        }
        setForm(undefined);
      }
      next();
    };
    navigationGuard.current = guard;
    return () => { if (navigationGuard.current === guard) navigationGuard.current = undefined; };
  }, [navigationGuard, form, isBusy]);

  function updateForm(next: ScheduleFormState): void {
    setForm(next);
    if (error !== undefined) setError(undefined);
  }

  const allSchedules = useMemo(() => {
    if (extraSchedules.length === 0) return scheduleSettings.schedules;
    const seen = new Set(scheduleSettings.schedules.map((item) => item.scheduleId));
    return [
      ...scheduleSettings.schedules,
      ...extraSchedules.filter((item) => !seen.has(item.scheduleId)),
    ];
  }, [scheduleSettings.schedules, extraSchedules]);

  const assistantsAvailable = snapshot.team?.availability?.state === "ready";
  const needsAssistants =
    (assistantsAvailable && form !== undefined) ||
    allSchedules.some((item) => item.assistantId !== undefined) ||
    (form?.assistantId !== undefined && form.assistantId.length > 0);
  useEffect(() => {
    if (!needsAssistants || assistantsLoaded.current) return;
    let active = true;
    void Promise.resolve(dispatchRef.current({ type: "list-assistants" }))
      .then((result) => {
        if (!active) return;
        const list = parseAssistantLibraryOutput(result);
        if (list !== undefined) {
          assistantsLoaded.current = true;
          setAssistants(list);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [needsAssistants]);

  const assistantNames = useMemo(
    () => new Map(assistants.map((assistant) => [assistant.id, assistant.name] as const)),
    [assistants],
  );

  useEffect(() => {
    if (!channelSettings) {
      setPushChannels([]);
      setPushBindings(new Map());
      return;
    }
    let active = true;
    void Promise.all([
      channelSettings.listChannels().catch(() => [] as readonly ChannelAccountView[]),
      channelSettings.listSchedulePushes
        ? channelSettings.listSchedulePushes().catch(() => [] as readonly ScheduleChannelPushBinding[])
        : Promise.resolve([] as readonly ScheduleChannelPushBinding[]),
    ]).then(([channels, bindings]) => {
      if (!active) return;
      setPushChannels(channels);
      setPushBindings(new Map(bindings.map((binding) => [binding.scheduleId, binding] as const)));
    });
    return () => { active = false; };
  }, [channelSettings]);

  const channelsById = useMemo(
    () => new Map(pushChannels.map((channel) => [channel.channelId, channel] as const)),
    [pushChannels],
  );

  const nextCursor = pagedLoaded ? extraCursor : scheduleSettings.nextCursor;

  const visibleSchedules = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    const filtered = allSchedules.filter((item) => {
      if (normalized.length > 0) {
        const title = (item.title ?? t("untitledSchedule")).toLocaleLowerCase();
        const triggerText = scheduleTrigger(item.trigger, t, i18n.language, item.endsAt).toLocaleLowerCase();
        if (!title.includes(normalized) && !triggerText.includes(normalized)) return false;
      }
      if (filter === "active") return item.enabled && item.status.state !== "completed";
      if (filter === "paused") return !item.enabled || item.status.state === "completed";
      if (filter === "attention") {
        const tone = scheduleOutcomeTone(item);
        return item.status.state === "retrying" || tone === "failed" || tone === "waiting";
      }
      return true;
    });
    if (allSchedules.length < 2) return filtered;
    return [...filtered].sort((left, right) => {
      if (sort === "updated") return right.updatedAt - left.updatedAt;
      const leftRank = nextSortRank(left);
      const rightRank = nextSortRank(right);
      if (leftRank !== rightRank) return leftRank - rightRank;
      const leftAt = left.status.nextAt ?? left.status.retryAt ?? Number.MAX_SAFE_INTEGER;
      const rightAt = right.status.nextAt ?? right.status.retryAt ?? Number.MAX_SAFE_INTEGER;
      return leftAt - rightAt || right.updatedAt - left.updatedAt;
    });
  }, [allSchedules, query, filter, sort, t, i18n.language]);

  const endpoints = useMemo(
    () => snapshot.view.settings.profile.endpoints.filter(
      (endpoint) => endpoint.model.operations.includes("conversation"),
    ),
    [snapshot.view.settings.profile.endpoints],
  )
  const currentSessionId = snapshot.conversation.sessionId
  const listBusy = busy && form === undefined;
  const canCreate = scheduleSettings.state === "ready" && scheduleSettings.availability?.capabilities.canCreate === true;
  const canRunNow = scheduleSettings.state === "ready" && scheduleSettings.availability?.capabilities.canRunNow === true;
  const canSkipNext = scheduleSettings.state === "ready" && scheduleSettings.availability?.capabilities.canSkipNext === true;
  const canListRuns = scheduleSettings.state === "ready" && scheduleSettings.availability?.capabilities.canListRuns === true;
  const empty = scheduleSettings.state === "ready" && allSchedules.length === 0;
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
        const draft = formFromDefinition(
          value.definition,
          pushBindings.get(scheduleId)?.channelId ?? "",
        );
        formBaseline.current = draft;
        setForm(draft)
        setConflict(false); setReview(undefined);
        return
      }
      setError(result?.ok === false ? result.message : scheduleReadMessage(value))
    })
  }

  async function beginDuplicate(scheduleId: string, trigger: HTMLButtonElement): Promise<void> {
    if (isBusy()) return;
    editorReturn.current = trigger;
    await run(() => dispatch({
      type: "read-schedule",
      input: { scheduleId },
    }), (result) => {
      const value = scheduleOutput(result, "read-schedule")
      if (result?.ok && value?.kind === "assistant.schedule.found" && value.definition.scheduleId === scheduleId) {
        const baseName = value.definition.title ?? t("untitledSchedule");
        const draft = duplicateFormFromDefinition(
          value.definition,
          t("scheduleCopySuffix", { name: baseName }),
          pushBindings.get(scheduleId)?.channelId ?? "",
        );
        formBaseline.current = draft;
        setForm(draft)
        setConflict(false); setReview(undefined);
        return
      }
      setError(result?.ok === false ? result.message : scheduleReadMessage(value))
    })
  }

  async function triggerRunNow(scheduleId: string): Promise<void> {
    if (isBusy()) return;
    await run(() => dispatch({
      type: "run-schedule-now",
      input: { scheduleId, idempotencyKey: createScheduleRequestId() },
    }), (result) => {
      const value = scheduleOutput(result, "run-schedule-now");
      if (result?.ok && value?.kind === "assistant.schedule.triggered") {
        setTriggeredSessionId(value.sessionId);
        setStatus(settingsMessage("scheduleTriggered"));
        return;
      }
      if (result?.ok && value?.kind === "assistant.schedule.skipped") {
        setTriggeredSessionId(undefined);
        setStatus(settingsMessage("scheduleRunSkipped"));
        return;
      }
      setError(result?.ok === false ? result.message : settingsMessage("scheduleRunFailed"));
    });
  }

  async function skipNextRun(schedule: ScheduleDefinitionSummary): Promise<void> {
    if (isBusy() || schedule.status.nextAt === undefined) return;
    await run(() => dispatch({
      type: "skip-schedule-next",
      input: {
        scheduleId: schedule.scheduleId,
        expectedRevision: schedule.revision,
        occurrenceAt: schedule.status.nextAt!,
      },
    }), (result) => {
      const value = scheduleOutput(result, "skip-schedule-next");
      if (result?.ok && value?.kind === "assistant.schedule.next-skipped") {
        setTriggeredSessionId(undefined);
        setStatus(settingsMessage("scheduleNextSkipped"));
        return;
      }
      if (result?.ok && value?.kind === "assistant.schedule.conflict") {
        setError(settingsMessage("scheduleSkipChanged"));
        return;
      }
      setError(result?.ok === false ? result.message : settingsMessage("scheduleSkipFailed"));
    });
  }

  async function openHistory(
    schedule: ScheduleDefinitionSummary,
    trigger: HTMLButtonElement,
  ): Promise<void> {
    if (isBusy()) return;
    historyTrigger.current = trigger;
    await run(() => dispatch({
      type: "list-schedule-runs",
      input: { scheduleId: schedule.scheduleId, limit: 20 },
    }), (result) => {
      const value = scheduleOutput(result, "list-schedule-runs");
      if (result?.ok && value?.kind === "assistant.schedule.runs") {
        setHistoryTarget({ schedule, runs: value.runs });
        return;
      }
      setError(result?.ok === false ? result.message : settingsMessage("scheduleHistoryFailed"));
    });
  }

  async function loadMore(): Promise<void> {
    if (isBusy() || nextCursor === undefined) return;
    await run(() => dispatch({
      type: "load-more-schedules",
      input: { cursor: nextCursor },
    }), (result) => {
      const value = scheduleOutput(result, "load-more-schedules");
      if (result?.ok && value?.kind === "assistant.schedule-list") {
        setExtraSchedules((current) => [...current, ...value.schedules]);
        setExtraCursor(value.nextCursor);
        setPagedLoaded(true);
        return;
      }
      setError(result?.ok === false ? result.message : settingsMessage("schedulesLoadFailed"));
    });
  }

  function closeEditor(): void {
    if (isBusy()) return;
    if (form && JSON.stringify(form) !== JSON.stringify(formBaseline.current)) { discardReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setConfirmDiscard(true); return; }
    setForm(undefined); clearFeedback();
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (form === undefined || conflict) return
    const submittedForm = form;
    const baselinePushChannelId = formBaseline.current?.pushChannelId ?? "";
    await run(async () => {
      const definition = definitionFromForm(submittedForm)
      const result = submittedForm.scheduleId === undefined
        ? await dispatch({
          type: "create-schedule",
          input: {
            definition,
            idempotencyKey: requiredCreateIdempotencyKey(submittedForm),
          },
        })
        : await dispatch({
          type: "replace-schedule",
          input: {
            scheduleId: submittedForm.scheduleId,
            expectedRevision: requiredRevision(submittedForm),
            definition: {
              ...definition,
              enabled: submittedForm.enabled,
            },
          },
        })
      if (
        result?.ok === true &&
        channelSettings?.setSchedulePush &&
        submittedForm.pushChannelId !== baselinePushChannelId
      ) {
        const actionType = submittedForm.scheduleId === undefined ? "create-schedule" : "replace-schedule";
        const output = scheduleOutput(result, actionType);
        const savedId =
          submittedForm.scheduleId ??
          (output?.kind === "assistant.schedule.applied" && "definition" in output
            ? output.definition.scheduleId
            : undefined);
        if (savedId !== undefined) {
          const updatedBinding = await channelSettings
            .setSchedulePush({
              scheduleId: savedId,
              channelId: submittedForm.pushChannelId.length > 0 ? submittedForm.pushChannelId : null,
            })
            .catch(() => undefined);
          if (updatedBinding !== undefined) {
            setPushBindings((prev) => {
              const next = new Map(prev);
              if (updatedBinding === null) next.delete(savedId);
              else next.set(savedId, updatedBinding);
              return next;
            });
          }
        }
      }
      return result
    }, (result) => {
      if (scheduleOutput(result, "replace-schedule")?.kind === "assistant.schedule.conflict") { setConflict(true); setReview(undefined); }
      if (result?.ok !== true) {
        setError(result?.message ?? settingsMessage("scheduleSaveFailed"))
        return
      }
      setForm(undefined)
      setStatus(submittedForm.scheduleId === undefined ? settingsMessage("scheduleCreated") : settingsMessage("scheduleUpdated"))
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
        if (pushBindings.has(scheduleId)) {
          void channelSettings?.setSchedulePush?.({ scheduleId, channelId: null }).catch(() => {});
          setPushBindings((prev) => {
            const next = new Map(prev);
            next.delete(scheduleId);
            return next;
          });
        }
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
    setTriggeredSessionId(undefined)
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

      {scheduleSettings.state === "ready" && allSchedules.length >= 2 ? (
        <div className={styles.toolbar} data-ui-schedule-toolbar>
          <div className={styles.searchWrap}>
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              className={styles.searchInput}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t("scheduleSearchPlaceholder")}
              placeholder={t("scheduleSearchPlaceholder")}
              data-ui-schedule-search
            />
          </div>
          <div className={styles.toolbarControls}>
            <div className={styles.filterGroup} role="group" aria-label={t("schedules")}>
              {(["all", "active", "paused", "attention"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={filter === item}
                  onClick={() => setFilter(item)}
                  data-ui-schedule-filter={item}
                >
                  {t(
                    item === "all"
                      ? "scheduleFilterAll"
                      : item === "active"
                        ? "scheduleFilterActive"
                        : item === "paused"
                          ? "scheduleFilterPaused"
                          : "scheduleFilterAttention",
                  )}
                </button>
              ))}
            </div>
            <Select
              variant="compact"
              name="scheduleSort"
              label={t("scheduleSortNext")}
              value={sort}
              onValueChange={(value) => setSort(value as ScheduleSort)}
              options={[
                { value: "next", label: t("scheduleSortNext") },
                { value: "updated", label: t("scheduleSortUpdated") },
              ]}
            />
          </div>
        </div>
      ) : null}

      {scheduleSettings.state === "ready" && allSchedules.length > 0 ? (
        visibleSchedules.length > 0 ? (
          <div className={styles.listGroup}>
            <ul ref={listMotion} className={styles.list} aria-label={t("schedules")} data-ui-schedule-list>
              {visibleSchedules.map((schedule) => {
                const boundChannelId = pushBindings.get(schedule.scheduleId)?.channelId;
                const pushChannel = boundChannelId === undefined ? undefined : channelsById.get(boundChannelId);
                return (
                <ScheduleRow key={schedule.scheduleId} schedule={schedule} busy={listBusy}
                  {...(schedule.assistantId !== undefined
                    ? { assistantName: assistantNames.get(schedule.assistantId) ?? t("unavailableAssistant") }
                    : {})}
                  {...(pushChannel === undefined ? {} : { pushChannel })}
                  canSetEnabled={scheduleSettings.availability?.capabilities.canSetEnabled === true}
                  canEdit={scheduleSettings.availability?.capabilities.canEdit === true}
                  canRemove={scheduleSettings.availability?.capabilities.canRemove === true}
                  canCreate={canCreate}
                  canRunNow={canRunNow}
                  canSkipNext={canSkipNext}
                  canListRuns={canListRuns}
                  setEnabled={enabled => void setEnabled(schedule.scheduleId, schedule.revision, enabled)}
                  edit={trigger => void beginEdit(schedule.scheduleId, trigger)}
                  remove={trigger => beginRemove(schedule, trigger)}
                  runNow={() => void triggerRunNow(schedule.scheduleId)}
                  skipNext={() => void skipNextRun(schedule)}
                  openHistory={trigger => void openHistory(schedule, trigger)}
                  duplicate={trigger => void beginDuplicate(schedule.scheduleId, trigger)}
                  {...(onOpenSession ? { openSession: onOpenSession } : {})}
                />
                );
              })}
            </ul>
            {nextCursor !== undefined ? (
              <div className={styles.loadMore}>
                <button
                  type="button"
                  className={buttons.button}
                  data-variant="quiet"
                  disabled={listBusy}
                  onClick={() => void loadMore()}
                  data-ui-schedule-load-more
                >
                  {t("loadMoreSchedules")}
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <p className={styles.status} data-ui-schedule-no-matches>{t("scheduleNoMatches")}</p>
        )
      ) : null}

      {form === undefined ? null : (
        <EditorDialog title={t(form.scheduleId === undefined ? "newSchedule" : "editSchedule")} closeLabel={t("close")} busy={busy} returnFocus={editorReturn} onClose={closeEditor}>
        <ScheduleForm
          key={form.scheduleId ?? form.createIdempotencyKey}
          form={form}
          endpoints={endpoints}
          assistants={assistants}
          pushChannels={pushChannels}
          recentSessions={snapshot.view.recentSessions}
          currentSessionId={currentSessionId}
          busy={busy}
          save={save}
          setForm={updateForm}
          cancel={closeEditor}
          error={error}
          review={review ? <div className={styles.review} ref={reviewPanel} tabIndex={-1} data-ui-schedule-review><h3>{t("scheduleSavedConfiguration")}</h3><p>{review.title ?? t("untitledSchedule")}</p><p>{review.prompt}</p><p>{scheduleTrigger(review.trigger, t, i18n.language, review.endsAt)}</p>
            <dl><div><dt>{t("session")}</dt><dd>{review.sessionPolicy.kind === "new_each_run" ? t("newEachRunSession") : reviewedSessionId === undefined ? t("dedicatedSession") : snapshot.view.recentSessions.find(session => session.sessionId === reviewedSessionId)?.label ?? reviewedSessionId}</dd></div>
              {review.assistantId !== undefined ? <div><dt>{t("scheduleAssistant")}</dt><dd>{assistantNames.get(review.assistantId) ?? t("unavailableAssistant")}</dd></div> : null}
              <div><dt>{t("model")}</dt><dd>{reviewedEndpointId === undefined ? t("activeModel") : endpoints.find(endpoint => endpoint.id === reviewedEndpointId)?.model.id ?? t("unavailableModel")}</dd></div>
              <div><dt>{t("ifMissed")}</dt><dd>{t(review.misfirePolicy === "skip" ? "skipMissed" : "runAfterReconnect")}</dd></div>
              <div><dt>{t("enabled")}</dt><dd>{t(review.enabled ? "enabled" : "scheduleStates.disabled")}</dd></div></dl>
          </div> : null}
          resolution={conflict ? <button key="resolve" type="button" className={buttons.button} data-variant="primary" disabled={busy} onClick={event => { event.preventDefault(); if (review) acceptReviewedRevision(); else void reviewConflict(); }} data-ui-schedule-resolve>{t(review ? "scheduleUseRevision" : "scheduleReviewCurrent")}</button> : undefined}
        />
        {confirmDiscard ? <SettingsConfirmation qa="schedule-draft" title={t("unsavedChanges")} description={t("unsavedChangesHint")}
          busy={busy} isBusy={isBusy} returnFocus={discardReturn} fallbackFocus={editorReturn}
          confirmLabel={t("discardChanges")} cancelLabel={t("keepEditing")}
          onCancel={() => { pendingNavigation.current = undefined; setConfirmDiscard(false); }}
          onConfirm={() => {
            const next = pendingNavigation.current;
            pendingNavigation.current = undefined;
            setConfirmDiscard(false);
            setForm(undefined);
            clearFeedback();
            next?.();
          }}/> : null}
        </EditorDialog>
      )}

      {error === undefined || form !== undefined || removeTarget !== undefined ? null : <p className={styles.error} role="alert" data-ui-schedule-feedback>{renderSettingsMessage(t, error)}</p>}
      {status === undefined ? null : (
        <StatusToast
          message={renderSettingsMessage(t, status)}
          dataAttr="data-ui-schedule-status"
          autoDismissMs={triggeredSessionId !== undefined ? 6_000 : 3_200}
          onDismiss={() => {
            setStatus(undefined);
            setTriggeredSessionId(undefined);
          }}
          {...(triggeredSessionId !== undefined && onOpenSession !== undefined
            ? {
                action: {
                  label: (
                    <>
                      <MessageSquare size={14} aria-hidden="true" /> {t("openConversation")}
                    </>
                  ),
                  dataAttr: "data-ui-schedule-open-triggered",
                  onClick: () => {
                    const target = triggeredSessionId;
                    setStatus(undefined);
                    setTriggeredSessionId(undefined);
                    onOpenSession(target);
                  },
                },
              }
            : {})}
        />
      )}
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
      {historyTarget === undefined ? null : (
        <ScheduleHistoryDialog
          schedule={historyTarget.schedule}
          runs={historyTarget.runs}
          busy={busy}
          isBusy={isBusy}
          initialFocus={historyFocus}
          returnFocus={historyTrigger}
          fallbackFocus={addButton}
          {...(onOpenSession ? { openSession: onOpenSession } : {})}
          close={() => setHistoryTarget(undefined)}
        />
      )}
    </section>
  )
}

function nextSortRank(schedule: ScheduleDefinitionSummary): number {
  if (schedule.status.state === "running") return 0;
  if (schedule.status.state === "retrying") return 1;
  if (schedule.status.state === "scheduled") return 2;
  if (schedule.status.state === "disabled") return 3;
  return 4;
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
