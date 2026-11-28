import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { StatusGlyph } from "../primitives/status-glyph.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import type { ConversationTask, ConversationTaskDetail, ConversationTaskTool } from "@wanex/assistant";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  ChevronDown,
  CircleAlert,
  CircleStop,
  LoaderCircle,
  RefreshCw,
  ScrollText,
  Wrench,
} from "../icons/index.js";
import { ConversationRichText } from "./content.js";
import { ContentCopyButton } from "./content-copy.js";
import { OperationDetailContext } from "./operation-details.js";
import { formatCompactTokens } from "../shared/format-tokens.js";
import styles from "./child-tasks.module.css";

export { formatCompactTokens };

function toolGlyphState(state: ConversationTaskTool["state"]): "done" | "failed" | "pending" | "stopped" | "waiting" | "working" {
  if (state === "succeeded") return "done";
  if (state === "failed") return "failed";
  if (state === "cancelled") return "stopped";
  if (state === "waiting") return "waiting";
  if (state === "running") return "working";
  return "pending";
}

function isTaskActive(state: ConversationTask["state"]): boolean {
  return state === "queued" || state === "running" || state === "waiting" || state === "stopping";
}

function formatDuration(createdAt?: number, endAt?: number): string | undefined {
  if (createdAt === undefined || endAt === undefined || endAt < createdAt) return undefined;
  const seconds = Math.max(0, Math.round((endAt - createdAt) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return remainder > 0 ? `${minutes}m ${remainder}s` : `${minutes}m`;
}

function useActiveClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function ChildTasks({ tasks }: { readonly tasks: readonly ConversationTask[] }) {
  const { t } = useAppTranslation("conversation");
  const context = useContext(OperationDetailContext);
  const [cancellingIds, setCancellingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [cancelErrors, setCancelErrors] = useState<ReadonlySet<string>>(() => new Set());
  const [inspectedTaskId, setInspectedTaskId] = useState<string | undefined>(undefined);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hasActive = tasks.some((task) => isTaskActive(task.state));
  const now = useActiveClock(hasActive);

  if (!tasks.length) return null;

  let working = 0;
  let done = 0;
  let failed = 0;
  const cancellableIds: string[] = [];
  for (const task of tasks) {
    const queryFailed =
      task.queryOutcome === "timeout" ||
      task.queryOutcome === "not_found" ||
      task.queryOutcome === "unavailable" ||
      task.queryOutcome === "partial";
    if (task.state === "succeeded" && !queryFailed) done += 1;
    else if (queryFailed || task.state === "failed" || task.state === "interrupted") failed += 1;
    else if (isTaskActive(task.state)) working += 1;
    if (task.canCancel && task.state !== "stopping" && !cancellingIds.has(task.id)) {
      cancellableIds.push(task.id);
    }
  }
  const summaryParts: string[] = [];
  if (working > 0) summaryParts.push(t("childSummaryWorking", { count: working }));
  if (done > 0) summaryParts.push(t("childSummaryDone", { count: done }));
  if (failed > 0) summaryParts.push(t("childSummaryFailed", { count: failed }));

  const inspectedTask = inspectedTaskId === undefined ? undefined : tasks.find((item) => item.id === inspectedTaskId);

  function cancelTask(taskId: string): void {
    if (!context?.sessionId || cancellingIds.has(taskId)) return;
    setCancelErrors((prev) => {
      if (!prev.has(taskId)) return prev;
      const next = new Set(prev);
      next.delete(taskId);
      return next;
    });
    setCancellingIds((prev) => {
      const next = new Set(prev);
      next.add(taskId);
      return next;
    });
    void context.client
      .dispatchAction({
        type: "cancel-child-task",
        input: { sessionId: context.sessionId, taskId },
      })
      .then((result) => {
        if (!mountedRef.current) return;
        if (result.snapshot) context.onSnapshot?.(result.snapshot);
        if (!result.ok) {
          setCancelErrors((prev) => new Set(prev).add(taskId));
        }
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setCancelErrors((prev) => new Set(prev).add(taskId));
      })
      .finally(() => {
        if (!mountedRef.current) return;
        setCancellingIds((prev) => {
          if (!prev.has(taskId)) return prev;
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
      });
  }

  function cancelAllTasks(): void {
    for (const id of cancellableIds) {
      cancelTask(id);
    }
  }

  return (
    <div className={styles["wrap"]}>
      {tasks.length >= 2 && summaryParts.length > 0 ? (
        <div className={styles["summary-bar"]}>
          <p className={styles["summary"]} data-ui-child-tasks-summary>
            {summaryParts.join(" · ")}
          </p>
          {context?.sessionId && cancellableIds.length >= 2 ? (
            <button
              type="button"
              className={styles["action"]}
              data-tone="danger"
              data-ui-child-tasks-cancel-all
              onClick={cancelAllTasks}
            >
              <CircleStop size={13} aria-hidden="true" />
              <span>{t("childCancelAll", { count: cancellableIds.length })}</span>
            </button>
          ) : null}
        </div>
      ) : null}
      <ul className={styles["tasks"]} aria-label={t("childTasks")} data-ui-child-tasks>
        {tasks.map((task) => {
          const queryFailed = task.queryOutcome === "timeout" || task.queryOutcome === "not_found" ||
            task.queryOutcome === "unavailable" || task.queryOutcome === "partial";
          const active = isTaskActive(task.state);
          const isCancelling = cancellingIds.has(task.id) || task.state === "stopping";
          const hasCancelError = cancelErrors.has(task.id);
          const toolCount = task.tools?.length ?? 0;
          const activeTool = task.tools?.find((item) => item.state === "running" || item.state === "waiting") ?? task.tools?.at(-1);
          const duration = formatDuration(task.createdAt, task.finishedAt ?? (active ? now : undefined));
          const hasExpandableBody = Boolean(task.text) || (active && (toolCount > 0 || Boolean(task.preview)));

          const heading = (
            <>
              <AssistantAvatar identity={task.id} size={20} motion={task.state === "running" ? "working" : "static"} />
              <StatusGlyph state={task.state === "succeeded" && !queryFailed ? "done" : queryFailed || task.state === "failed" || task.state === "interrupted" ? "failed" : task.state === "queued" ? "pending" : task.state === "cancelled" ? "stopped" : task.state === "waiting" ? "waiting" : "working"} />
              <span className={styles["name"]}>{task.name}</span>
              {task.access ? (
                <span className={styles["access-badge"]} data-ui-child-task-access={task.access}>
                  {t(`childAccess.${task.access}`)}
                </span>
              ) : null}
              <span className={styles["state"]} role="status">
                {task.queryOutcome ? t(`childQueryOutcomes.${task.queryOutcome}`) : t(`childStates.${task.state}`)}
                {task.stepCount && task.stepCount > 0 ? ` · ${t("childStepCount", { count: task.stepCount })}` : ""}
                {toolCount > 0 ? ` · ${t("childToolCount", { count: toolCount })}` : ""}
                {task.usage && task.usage.totalTokens > 0 ? ` · ${t("childTokens", { tokens: formatCompactTokens(task.usage.totalTokens) })}` : ""}
                {duration ? ` · ${duration}` : ""}
              </span>
              {hasExpandableBody ? (
                <ChevronDown size={14} className={styles["arrow"]} aria-hidden="true" />
              ) : null}
            </>
          );

          const actions = context?.sessionId ? (
            <div className={styles["actions"]}>
              {task.canCancel ? (
                <button
                  type="button"
                  className={styles["action"]}
                  data-tone="danger"
                  disabled={isCancelling}
                  aria-label={t("childCancel")}
                  title={t("childCancel")}
                  data-ui-child-task-cancel={task.id}
                  onClick={() => cancelTask(task.id)}
                >
                  <CircleStop size={13} aria-hidden="true" />
                  <span>{t("childCancel")}</span>
                </button>
              ) : null}
              <button
                type="button"
                className={styles["action"]}
                aria-label={t("childInspect")}
                title={t("childInspect")}
                data-ui-child-task-inspect={task.id}
                onClick={() => setInspectedTaskId(task.id)}
              >
                <ScrollText size={13} aria-hidden="true" />
                <span>{t("childInspect")}</span>
              </button>
            </div>
          ) : null;

          const liveProgress = active && (toolCount > 0 || task.preview) ? (
            <div className={styles["live"]} data-ui-child-task-live>
              {task.tools && task.tools.length > 0 ? (
                <ul className={styles["tool-list"]} data-ui-child-task-tools>
                  {task.tools.slice(-4).map((tool) => (
                    <li key={tool.id} className={styles["tool-item"]} data-ui-child-task-tool={tool.name}>
                      <StatusGlyph state={toolGlyphState(tool.state)} />
                      <span className={styles["tool-name"]}>{tool.summary ?? tool.name}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {task.preview ? (
                <p className={styles["preview"]} data-ui-child-task-preview>{task.preview}</p>
              ) : null}
            </div>
          ) : null;

          return (
            <li key={task.id} className={styles["item"]} data-ui-child-task data-ui-child-task-state={task.state}>
              {task.text ? (
                <Disclosure className={styles["task"]}>
                  <DisclosureTrigger className={styles["heading"]}>{heading}</DisclosureTrigger>
                  <div className={styles["result"]} data-ui-child-task-result>
                    <ConversationRichText source={task.text} />
                    {task.truncated ? <p className={styles["note"]}>{t("childTruncated")}</p> : null}
                  </div>
                </Disclosure>
              ) : (
                <div className={styles["task"]}>
                  <div className={styles["heading"]}>
                    {heading}
                    {active && activeTool && toolCount > 0 ? (
                      <span className={styles["active-tool"]} title={activeTool.summary ?? activeTool.name}>
                        <Wrench size={12} aria-hidden="true" />
                        <span>{activeTool.summary ?? activeTool.name}</span>
                      </span>
                    ) : null}
                  </div>
                  {liveProgress}
                  {task.state === "failed" || task.state === "interrupted" ? (
                    <p className={styles["note"]}>
                      {t(task.state === "interrupted" ? "childInterrupted" : "childFailed")}
                    </p>
                  ) : null}
                </div>
              )}
              {actions}
              {hasCancelError ? (
                <p className={styles["cancel-error"]} role="alert" data-ui-child-task-cancel-error={task.id}>
                  <CircleAlert size={13} aria-hidden="true" />
                  <span>{t("childCancelFailed")}</span>
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {inspectedTask !== undefined && context?.sessionId !== undefined ? (
        <ChildTaskDetailDialog
          task={inspectedTask}
          sessionId={context.sessionId}
          now={now}
          cancelling={cancellingIds.has(inspectedTask.id) || inspectedTask.state === "stopping"}
          cancelFailed={cancelErrors.has(inspectedTask.id)}
          onCancel={() => cancelTask(inspectedTask.id)}
          onClose={() => setInspectedTaskId(undefined)}
        />
      ) : null}
    </div>
  );
}

function ChildTaskDetailDialog({
  task,
  sessionId,
  now,
  cancelling,
  cancelFailed,
  onCancel,
  onClose,
}: {
  readonly task: ConversationTask;
  readonly sessionId: string;
  readonly now: number;
  readonly cancelling: boolean;
  readonly cancelFailed: boolean;
  readonly onCancel: () => void;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const context = useContext(OperationDetailContext);
  const [reloadCount, setReloadCount] = useState(0);
  const [state, setState] = useState<
    | { readonly status: "loading" }
    | { readonly status: "ready"; readonly detail: ConversationTaskDetail }
    | { readonly status: "missing" }
    | { readonly status: "error" }
  >({ status: "loading" });

  const toolSignature = (task.tools ?? []).map((item) => `${item.id}:${item.state}`).join(",");
  const refreshSignature = `${task.state}:${toolSignature}:${task.stepCount ?? 0}:${task.usage?.totalTokens ?? 0}:${task.preview ?? ""}:${task.finishedAt ?? ""}:${reloadCount}`;
  const detailActiveRef = useRef(isTaskActive(task.state));

  useEffect(() => {
    if (!context) return;
    let live = true;
    let inFlight = false;
    let queued = false;

    const load = () => {
      if (!live) return;
      if (inFlight) {
        queued = true;
        return;
      }
      inFlight = true;
      queued = false;
      void context.client
        .dispatchAction({
          type: "read-child-task-detail",
          input: { sessionId, taskId: task.id },
        })
        .then((response) => {
          if (!live) return;
          const output = response.output?.kind === "web.child-task-detail" ? response.output.result : undefined;
          if (response.ok && output?.kind === "assistant.child-task.detail") {
            detailActiveRef.current = isTaskActive(output.state);
            setState({ status: "ready", detail: output });
          } else if (response.ok && output?.kind === "assistant.child-task.missing") {
            detailActiveRef.current = false;
            setState({ status: "missing" });
          } else {
            setState({ status: "error" });
          }
        })
        .catch(() => {
          if (live) setState({ status: "error" });
        })
        .finally(() => {
          inFlight = false;
          if (live && queued) {
            queued = false;
            load();
          }
        });
    };

    const unsubscribe = context.client.subscribe?.((event) => {
      if (!live || !detailActiveRef.current) return;
      if (
        (event.kind === "snapshot-invalidated" &&
          (event.sessionId === undefined || event.sessionId === sessionId)) ||
        (event.kind === "stream-state" && event.state === "open")
      ) {
        load();
      }
    });

    load();
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [context, sessionId, task.id, refreshSignature]);

  const detail = state.status === "ready" ? state.detail : undefined;
  const effectiveState = detail?.state ?? task.state;
  const detailActive = isTaskActive(effectiveState);
  detailActiveRef.current = detailActive;

  const createdAt = detail?.createdAt ?? task.createdAt;
  const finishedAt = detail?.finishedAt ?? task.finishedAt;
  const duration = formatDuration(createdAt, finishedAt ?? (detailActive ? now : undefined));
  const stepCount = detail?.stepCount ?? task.stepCount;
  const usage = detail?.usage ?? task.usage;
  const access = detail?.access ?? task.access;
  const finalCopyText =
    task.text.trim() ||
    detail?.steps
      .map((step) => step.text?.trim() ?? "")
      .filter(Boolean)
      .join("\n\n") ||
    "";

  return (
    <EditorDialog
      title={task.name}
      closeLabel={t("childDetailClose")}
      busy={false}
      onClose={onClose}
    >
      <div className={styles["detail"]} data-ui-child-task-detail={task.id}>
        <div className={styles["detail-meta"]}>
          <span className={styles["detail-status"]}>
            <StatusGlyph
              state={
                effectiveState === "succeeded"
                  ? "done"
                  : effectiveState === "failed" || effectiveState === "interrupted"
                    ? "failed"
                    : effectiveState === "queued"
                      ? "pending"
                      : effectiveState === "cancelled"
                        ? "stopped"
                        : effectiveState === "waiting"
                          ? "waiting"
                          : "working"
              }
            />
            <span>{t(`childStates.${effectiveState}`)}</span>
            {detailActive ? (
              <span className={styles["live-badge"]} data-ui-child-task-live-badge>
                {t("childLiveUpdating")}
              </span>
            ) : null}
            {access ? (
              <span className={styles["access-badge"]} data-ui-child-task-detail-access={access}>
                {t(`childAccess.${access}`)}
              </span>
            ) : null}
            {stepCount && stepCount > 0 ? <span>· {t("childStepCount", { count: stepCount })}</span> : null}
            {duration ? <span>· {duration}</span> : null}
          </span>
          <div className={styles["detail-controls"]}>
            {finalCopyText.length > 0 ? (
              <ContentCopyButton
                kind="code"
                label={t("childCopyResult")}
                qaValue={`child-result-${task.id}`}
                getText={() => finalCopyText}
              />
            ) : null}
            <button
              type="button"
              className={styles["action"]}
              data-ui-child-task-detail-refresh
              onClick={() => setReloadCount((count) => count + 1)}
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>{t("childRefresh")}</span>
            </button>
            {(detail?.canCancel ?? task.canCancel) ? (
              <button
                type="button"
                className={styles["action"]}
                data-tone="danger"
                disabled={cancelling}
                data-ui-child-task-detail-cancel
                onClick={onCancel}
              >
                <CircleStop size={13} aria-hidden="true" />
                <span>{t("childCancel")}</span>
              </button>
            ) : null}
          </div>
          {usage && usage.totalTokens > 0 ? (
            <p className={styles["detail-usage"]} data-ui-child-task-detail-usage>
              {t("childTokensDetail", {
                total: formatCompactTokens(usage.totalTokens),
                input: formatCompactTokens(usage.inputTokens),
                output: formatCompactTokens(usage.outputTokens),
              })}
            </p>
          ) : null}
          {cancelFailed ? (
            <p className={styles["detail-error"]} role="alert">
              <CircleAlert size={14} aria-hidden="true" />
              <span>{t("childCancelFailed")}</span>
            </p>
          ) : null}
        </div>

        {state.status === "loading" ? (
          <p className={styles["detail-state"]} role="status">
            <LoaderCircle size={14} aria-hidden="true" />
            <span>{t("childDetailLoading")}</span>
          </p>
        ) : state.status === "missing" ? (
          <p className={styles["detail-state"]}>{t("childDetailMissing")}</p>
        ) : state.status === "error" ? (
          <p className={styles["detail-error"]} role="alert">
            <CircleAlert size={14} aria-hidden="true" />
            <span>{t("childDetailFailed")}</span>
          </p>
        ) : (
          <>
            {state.detail.prompt ? (
              <Disclosure className={styles["detail-section"]}>
                <DisclosureTrigger className={styles["detail-trigger"]}>
                  <ChevronDown size={14} className={styles["arrow"]} aria-hidden="true" />
                  <span>{t("childDetailPrompt")}</span>
                </DisclosureTrigger>
                <div className={styles["detail-prompt"]} data-ui-child-task-detail-prompt>
                  <ConversationRichText source={state.detail.prompt} />
                </div>
              </Disclosure>
            ) : null}

            {state.detail.steps.length === 0 ? (
              <p className={styles["detail-state"]}>{t("childDetailNoSteps")}</p>
            ) : (
              <ol className={styles["detail-steps"]} data-ui-child-task-detail-steps>
                {state.detail.steps.map((step) => (
                  <li key={step.id} className={styles["detail-step"]}>
                    {step.reasoning ? (
                      <Disclosure className={styles["detail-reasoning"]}>
                        <DisclosureTrigger className={styles["detail-trigger"]}>
                          <ChevronDown size={14} className={styles["arrow"]} aria-hidden="true" />
                          <span>{t("childDetailReasoning")}</span>
                        </DisclosureTrigger>
                        <div className={styles["detail-reasoning-body"]}>
                          <ConversationRichText source={step.reasoning} />
                        </div>
                      </Disclosure>
                    ) : null}
                    {step.tools && step.tools.length > 0 ? (
                      <ul className={styles["detail-tools"]}>
                        {step.tools.map((tool) => (
                          <li key={tool.id} className={styles["detail-tool"]}>
                            <div className={styles["detail-tool-head"]}>
                              <StatusGlyph state={toolGlyphState(tool.state)} />
                              <strong>{tool.summary ?? tool.name}</strong>
                              <span className={styles["detail-tool-name"]}>{tool.name}</span>
                            </div>
                            {tool.inputPreview ? (
                              <div className={styles["detail-io"]}>
                                <span>{t("childDetailInput")}</span>
                                <pre>{tool.inputPreview}</pre>
                              </div>
                            ) : null}
                            {tool.outputPreview ? (
                              <div className={styles["detail-io"]}>
                                <span>{t("childDetailOutput")}</span>
                                <pre>{tool.outputPreview}</pre>
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {step.text ? (
                      <div className={styles["detail-text"]}>
                        <ConversationRichText source={step.text} />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
            {state.detail.truncated ? (
              <p className={styles["note"]}>{t("childTruncated")}</p>
            ) : null}
          </>
        )}
      </div>
    </EditorDialog>
  );
}
