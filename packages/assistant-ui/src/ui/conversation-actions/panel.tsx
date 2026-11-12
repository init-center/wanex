import formStyles from "../shared/forms.module.css";
import contextStyles from "../context/styles.module.css";
import workflowsStyles from "./styles.module.css";
import interactionsStyles from "../conversation/interactions.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { CirclePause, Play, X } from "../icons/index.js";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import type { Snapshot } from "../../application/model.js";
import { cx } from "../cx.js";
import type { DispatchAction } from "../shared/action.js";
import type { TFunction } from "i18next";
import { workflowsEn } from "../../i18n/workflows.js";
import { ConversationRichText } from "../conversation/content.js";
import { useFocusBoundary } from "../shared/focus-boundary.js";

export function workflowState(value: string, t: TFunction<"workflows">): string {
  return Object.hasOwn(workflowsEn.states, value)
    ? t(`states.${value as keyof typeof workflowsEn.states}`)
    : value;
}

interface WorkflowDraftContextValue {
  readonly values: Readonly<Record<string, string>>;
  readonly change: (field: string, value: string, expected?: string) => void;
}
const WorkflowDraftContext = createContext<WorkflowDraftContextValue | undefined>(undefined);

function useWorkflowDraft() {
  const context = useContext(WorkflowDraftContext);
  if (context === undefined) throw new Error("Workflow fields require their draft owner");
  return context;
}

function useWorkflowFields(prefix: string) {
  const context = useWorkflowDraft();
  return (field: string, initial = "") => ({
    value: context.values[`${prefix}.${field}`] ?? initial,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      context.change(`${prefix}.${field}`, event.currentTarget.value),
  });
}

export type ConversationPanelKind = "goal" | "aside";
export function ConversationActionPanel({
  kind,
  snapshot,
  busy,
  dispatch,
  onClose,
  draft,
  changeDraft,
  narrow,
  returnFocus,
  onAdopt,
}: {
  readonly kind: ConversationPanelKind;
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly onClose: () => void;
  readonly draft: Readonly<Record<string, string>>;
  readonly changeDraft: (field: string, value: string, expected?: string) => void;
  readonly narrow: boolean;
  readonly returnFocus: React.RefObject<HTMLElement | null>;
  readonly onAdopt: (text: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  const panel = useRef<HTMLElement>(null);
  const boundary = useFocusBoundary({
    active: narrow,
    containerRef: panel,
    returnFocusRef: returnFocus,
    initialFocusSelector: "textarea, [data-ui-close-action]",
  });
  useLayoutEffect(() => {
    if (!narrow)
      panel.current?.querySelector<HTMLElement>("textarea, [data-ui-close-action]")?.focus();
  }, [kind, narrow]);
  return (
    <WorkflowDraftContext.Provider value={{ values: draft, change: changeDraft }}>
      {narrow ? (
        <button
          type="button"
          tabIndex={-1}
          className={contextStyles["context-panel-backdrop"]}
          aria-label={t("closePanel")}
          onClick={onClose}
        />
      ) : null}
      <aside
        data-ui-context-panel
        ref={panel}
        className={cx(contextStyles["context-panel"], workflowsStyles.panel)}
        role={narrow ? "dialog" : "complementary"}
        aria-modal={narrow || undefined}
        aria-label={t(kind === "goal" ? "goal" : "askAside")}
        data-ui-conversation-action-panel={kind}
        onKeyDown={(event) => {
          boundary.handleKeyDown(event);
          if (event.key === "Escape" && !event.defaultPrevented) {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <div className={contextStyles["context-panel-header"]}>
          <h2>{t(kind === "goal" ? "goal" : "askAside")}</h2>
          <button
            type="button"
            className={sharedStyles["icon-button"]}
            data-ui-icon-button
            data-ui-close-action
            onClick={onClose}
            aria-label={t("closePanel")}
            title={t("closePanel")}
          >
            <X size={17} />
          </button>
        </div>
        {kind === "goal" ? (
          <GoalJourney snapshot={snapshot} busy={busy} dispatch={dispatch} />
        ) : (
          <SideQueryJourney snapshot={snapshot} busy={busy} dispatch={dispatch} onAdopt={onAdopt} />
        )}
      </aside>
    </WorkflowDraftContext.Provider>
  );
}

export function GoalJourney({ snapshot, busy, dispatch }: JourneyProps): ReactNode {
  const { t } = useAppTranslation("workflows");
  const goal = snapshot.goal.goal;
  function change(type: "pause-goal" | "resume-goal" | "cancel-goal"): void {
    if (goal === undefined) return;
    if (type === "cancel-goal") {
      void dispatch({
        type,
        input: {
          goalId: goal.goalId,
          expectedRevision: goal.revision,
          reason: "cancelled by user",
        },
      });
      return;
    }
    void dispatch({ type, input: { goalId: goal.goalId, expectedRevision: goal.revision } });
  }
  if (goal === undefined) return null;
  return (
    <article
      className={workflowsStyles["workflow-card"]}
      data-ui-goal={goal.goalId}
      data-ui-goal-state={goal.state}
      data-ui-goal-revision={goal.revision}
    >
      <header>
        <div>
          <span className={interactionsStyles["eyebrow"]}>
            {t("goalState", { state: workflowState(["verification_inconclusive", "execution_recovery_required"].includes(goal.reason.code) ? goal.reason.code : goal.state, t) })}
          </span>
          <h3>{goal.objective}</h3>
        </div>
      </header>
      {goal.reason.code === "verification_inconclusive" ? null : <p>{workflowState(goal.reason.code, t)}</p>}
      <details className={workflowsStyles["advanced"]} data-ui-goal-history>
        <summary>{t("executionHistory")}</summary>
        {goal.attempts.length === 0 ? (
          <p className={sharedStyles["muted"]}>{t("noAttempts")}</p>
        ) : (
          <ol>
            {[...goal.attempts].reverse().map((attempt) => (
              <li key={attempt.attemptId} data-ui-goal-attempt={attempt.attemptNumber}>
                <strong>{t("attempt", { count: attempt.attemptNumber })}</strong>
                <span>{workflowState(attempt.review?.disposition ?? (goal.reason.code === "verification_inconclusive" && goal.activeAttemptId === attempt.attemptId ? "verification_inconclusive" : "running"), t)}</span>
                {attempt.verifications.map((verification) => (
                  <small
                    key={verification.requirementId}
                    data-ui-goal-verification={verification.requirementId}
                    data-ui-verification-result={verification.result}
                  >
                    {verification.reasonCode ? t(`executionNotice.${verification.reasonCode}`) : <>{workflowState(verification.result, t)}:{" "}{verification.reason ?? ""}</>}
                  </small>
                ))}
              </li>
            ))}
          </ol>
        )}
      </details>
      <div className={sharedStyles["inline-actions"]} data-ui-inline-actions>
        {goal.canPause ? (
          <button type="button" disabled={busy} onClick={() => change("pause-goal")}>
            <CirclePause size={14} /> {t("pause")}
          </button>
        ) : null}
        {goal.canResume ? (
          <button type="button" disabled={busy} onClick={() => change("resume-goal")}>
            <Play size={14} /> {t(goal.reason.code === "verification_inconclusive" ? "retryVerification" : "resume")}
          </button>
        ) : null}
        {goal.canCancel ? (
          <button type="button" disabled={busy} onClick={() => change("cancel-goal")}>
            {t("cancel")}
          </button>
        ) : null}
      </div>
    </article>
  );
}

export function SideQueryJourney({
  snapshot,
  busy,
  dispatch,
  onAdopt,
}: JourneyProps & { readonly onAdopt?: (text: string) => void }): ReactNode {
  const { t } = useAppTranslation("workflows");
  const query = snapshot.sideQuery;
  const field = useWorkflowFields("aside");
  const draft = useWorkflowDraft();
  async function dismiss(): Promise<void> {
    if (query.queryId === undefined) return;
    const question = draft.values["aside.question"] ?? "";
    if (await dispatch({ type: "dismiss-side-query", input: { queryId: query.queryId } })) {
      draft.change("aside.question", "", question);
    }
  }
  function start(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void dispatch({
      type: "start-side-query",
      input: { question: requiredText(new FormData(event.currentTarget), "question") },
    });
  }
  if (query.state === "idle") {
    return (
      <form className={formStyles["form"]} onSubmit={start} data-ui-side-query-form>
        <label>
          <span>{t("question")}</span>
          <textarea
            data-ui-field
            name="question"
            {...field("question")}
            required
            maxLength={16384}
          />
        </label>
        <button type="submit" disabled={!snapshot.view.sideQueryCanStart || busy}>
          {t("askAside")}
        </button>
      </form>
    );
  }
  if (query.queryId === undefined) return null;
  return (
    <article
      className={workflowsStyles["workflow-card"]}
      data-ui-side-query={query.queryId}
      data-ui-side-query-state={query.state}
    >
      <header>
        <div>
          <h3 data-ui-side-query-question>{query.question}</h3>
        </div>
      </header>
      {query.state === "running" ? <p>{t("thinking")}</p> : null}
      {query.state === "succeeded" ? (
        <div data-ui-side-query-answer>
          <ConversationRichText source={query.answerText ?? ""} />
        </div>
      ) : null}
      {query.state === "failed" ? (
        <p role="alert">{query.errorMessage ?? t("asideFailed")}</p>
      ) : null}
      {query.state === "running" ? (
        <button
          type="button"
          data-ui-action="cancel-side-query"
          disabled={busy}
          onClick={() =>
            void dispatch({ type: "cancel-side-query", input: { queryId: query.queryId! } })
          }
        >
          {t("cancel")}
        </button>
      ) : (
        <div className={sharedStyles["inline-actions"]} data-ui-inline-actions>
          <button
            type="button"
            className={workflowsStyles["text-action"]}
            data-ui-action="adopt-side-query"
            disabled={
              busy || snapshot.conversation.state === "recovery_required" || !query.answerText
            }
            onClick={() => onAdopt?.(`${query.question}\n\n${query.answerText}`)}
          >
            {t("bringIntoConversation")}
          </button>
          <button
            type="button"
            data-ui-action="dismiss-side-query"
            disabled={busy}
            onClick={() => void dismiss()}
          >
            {t("askAnother")}
          </button>
        </div>
      )}
    </article>
  );
}

interface JourneyProps {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
}

function requiredText(data: FormData, field: string): string {
  const value = optionalText(data, field);
  if (value === undefined) throw new Error(`${field} is required`);
  return value;
}

function optionalText(data: FormData, field: string): string | undefined {
  const value = data.get(field);
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length === 0 ? undefined : normalized;
}
