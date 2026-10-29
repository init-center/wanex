import contextStyles from "../context/styles.module.css";
import workflowsStyles from "./styles.module.css";
import interactionsStyles from "../conversation/interactions.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { CheckCircle2, CirclePause, Play, Send, X } from "../icons/index.js";
import { createContext, useContext, useId, useLayoutEffect, useRef, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import { cx } from "../cx.js";
import type { DispatchAction } from "../shared/action.js";
import type { TFunction } from "i18next";
import { workflowsEn } from "../../i18n/workflows.js";

function workflowState(value: string, t: TFunction<"workflows">): string {
  return Object.hasOwn(workflowsEn.states, value) ? t(`states.${value as keyof typeof workflowsEn.states}`) : value;
}

type WorkflowTab = "plan" | "goal" | "aside";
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
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => context.change(`${prefix}.${field}`, event.currentTarget.value),
  });
}

export function WorkflowsPanel({
  snapshot,
  busy,
  dispatch,
  onClose,
  draft,
  changeDraft,
}: {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly onClose: () => void;
  readonly draft: Readonly<Record<string, string>>;
  readonly changeDraft: (field: string, value: string, expected?: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  const prefix = useId();
  const panel = useRef<HTMLElement>(null);
  const tab: WorkflowTab = draft.selectedTab === "plan" || draft.selectedTab === "goal" || draft.selectedTab === "aside" ? draft.selectedTab : preferredTab(snapshot);
  const setTab = (value: WorkflowTab) => changeDraft("selectedTab", value);
  useLayoutEffect(() => { panel.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus(); }, []);
  return (
    <WorkflowDraftContext.Provider value={{ values: draft, change: changeDraft }}><aside data-ui-context-panel ref={panel} className={cx(contextStyles["context-panel"], workflowsStyles["workflows-panel"])} aria-label={t("workflows")} data-ui-workflows-panel
      onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); onClose(); } }}>
      <div className={contextStyles["context-panel-header"]}>
        <div><span className={interactionsStyles["eyebrow"]}>{t("workflows")}</span><h2>{t("title")}</h2><p className={workflowsStyles["workflow-intro"]}>{t("intro")}</p></div>
        <button type="button" className={sharedStyles["icon-button"]} data-ui-icon-button onClick={onClose} aria-label={t("closeWorkflows")} title={t("closeWorkflows")}><X size={17} /></button>
      </div>
      <div className={workflowsStyles["workflow-tabs"]} role="tablist" aria-label={t("workflow")} onKeyDown={event => {
        const tabs = ["plan", "goal", "aside"] as const;
        const index = tabs.indexOf(tab);
        const next = event.key === "Home" ? 0 : event.key === "End" ? 2 : event.key === "ArrowLeft" ? (index + 2) % 3 : event.key === "ArrowRight" ? (index + 1) % 3 : undefined;
        if (next !== undefined) { event.preventDefault(); const chosen = tabs[next]!; setTab(chosen); document.getElementById(`${prefix}-${chosen}-tab`)?.focus(); }
      }}>
        <WorkflowTabButton prefix={prefix} id="plan" selected={tab === "plan"} state={planState(snapshot)} select={setTab}>{t("plan")}</WorkflowTabButton>
        <WorkflowTabButton prefix={prefix} id="goal" selected={tab === "goal"} state={snapshot.goal.state} select={setTab}>{t("goal")}</WorkflowTabButton>
        <WorkflowTabButton prefix={prefix} id="aside" selected={tab === "aside"} state={snapshot.sideQuery.state} select={setTab}>{t("askAside")}</WorkflowTabButton>
      </div>
      <div>
        <div role="tabpanel" id={`${prefix}-plan-panel`} aria-labelledby={`${prefix}-plan-tab`} hidden={tab !== "plan"}><PlanJourney snapshot={snapshot} busy={busy} dispatch={dispatch} /></div>
        <div role="tabpanel" id={`${prefix}-goal-panel`} aria-labelledby={`${prefix}-goal-tab`} hidden={tab !== "goal"}><GoalJourney snapshot={snapshot} busy={busy} dispatch={dispatch} /></div>
        <div role="tabpanel" id={`${prefix}-aside-panel`} aria-labelledby={`${prefix}-aside-tab`} hidden={tab !== "aside"}><SideQueryJourney snapshot={snapshot} busy={busy} dispatch={dispatch} /></div>
      </div>
    </aside></WorkflowDraftContext.Provider>
  );
}

function WorkflowTabButton({
  prefix,
  id,
  selected,
  state,
  select,
  children,
}: {
  readonly prefix: string;
  readonly id: WorkflowTab;
  readonly selected: boolean;
  readonly state: string;
  readonly select: (tab: WorkflowTab) => void;
  readonly children: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  return (
    <button type="button" role="tab" id={`${prefix}-${id}-tab`} aria-controls={`${prefix}-${id}-panel`} aria-selected={selected} tabIndex={selected ? 0 : -1} data-ui-workflow-tab={id} className={selected ? workflowsStyles["is-active"] : ""} onClick={() => select(id)}>
      <span>{children}</span><small>{workflowState(state, t)}</small>
    </button>
  );
}

function PlanJourney({
  snapshot,
  busy,
  dispatch,
}: JourneyProps): ReactNode {
  const { t } = useAppTranslation("workflows");
  const generation = snapshot.plan.generation;
  const proposal = snapshot.plan.proposal.kind === "assistant.plan-proposal.found"
    ? snapshot.plan.proposal.proposal
    : undefined;
  const field = useWorkflowFields("plan");
  const edit = useWorkflowFields(`proposal:${proposal?.proposalId ?? "none"}:${proposal?.revision ?? 0}`);

  function generate(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const text = requiredText(new FormData(event.currentTarget), "text");
    void dispatch({
      type: "start-plan-generation",
      input: {
        text,
        ...(snapshot.conversation.sessionId === undefined
          ? {}
          : { sessionId: snapshot.conversation.sessionId }),
      },
    });
  }

  function revise(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (proposal === undefined) return;
    const data = new FormData(event.currentTarget);
    const steps = parsePlanSteps(requiredText(data, "steps"));
    void dispatch({
      type: "revise-plan-proposal",
      input: {
        proposalId: proposal.proposalId,
        expectedRevision: proposal.revision,
        title: requiredText(data, "title"),
        summary: requiredText(data, "summary"),
        steps,
        references: proposal.references,
      },
    });
  }

  function decide(decision: "approve" | "reject" | "withdraw"): void {
    if (proposal === undefined) return;
    void dispatch({
      type: "decide-plan-proposal",
      input: {
        proposalId: proposal.proposalId,
        expectedRevision: proposal.revision,
        decision,
      },
    });
  }

  return (
    <section data-ui-plan data-ui-plan-state={planState(snapshot)}>
      {generation?.state === "running" ? (
        <WorkflowStatus title={t("generatingPlan")} detail={t("preparing")}>
          <button type="button" data-ui-action="cancel-plan-generation" disabled={busy} onClick={() => void dispatch({ type: "cancel-plan-generation", input: { operationId: generation.operationId } })}>{t("cancel")}</button>
        </WorkflowStatus>
      ) : (
        <form className={workflowsStyles["workflow-form"]} data-ui-plan-form onSubmit={generate}>
          <label><span>{t("planPrompt")}</span><textarea data-ui-field name="text" {...field("text")} required maxLength={32768} disabled={!snapshot.view.planCanGenerate || busy} /></label>
          <button type="submit" disabled={!snapshot.view.planCanGenerate || busy}><Send size={14} /> {t("generatePlan")}</button>
        </form>
      )}
      {generation === undefined || generation.state === "running" ? null : (
        <WorkflowStatus
          title={generation.state === "succeeded" ? t("planDrafted") : t(`planResults.${generation.state}`)}
          {...(generation.error?.message === undefined ? {} : { detail: generation.error.message })}
        >
          <button type="button" data-ui-action="dismiss-plan-generation" disabled={busy} onClick={() => void dispatch({ type: "dismiss-plan-generation", input: { operationId: generation.operationId } })}>{t("dismiss")}</button>
        </WorkflowStatus>
      )}
      {proposal === undefined ? null : (
        <article
          className={workflowsStyles["workflow-card"]}
          data-ui-plan-proposal={proposal.proposalId}
          data-ui-plan-proposal-state={proposal.state}
          data-ui-plan-revision={proposal.revision}
        >
          <header><div><span className={interactionsStyles["eyebrow"]}>{t("proposalState", { state: workflowState(proposal.state, t) })}</span><h3>{proposal.title}</h3></div><span className={workflowsStyles["workflow-badge"]} title={t("revision")}>v{proposal.revision}</span></header>
          <p>{proposal.summary}</p>
          <ol>{proposal.steps.map((step) => <li key={step.id} data-ui-plan-step={step.id}><strong>{step.title}</strong>{step.detail === undefined ? null : <p>{step.detail}</p>}</li>)}</ol>
          {proposal.state === "open" ? (
            <>
              <details>
                <summary>{t("editProposal")}</summary>
                <form className={workflowsStyles["workflow-form"]} onSubmit={revise}>
                  <label><span>{t("proposalTitle")}</span><input data-ui-field name="title" {...edit("title", proposal.title)} required maxLength={500} /></label>
                  <label><span>{t("summary")}</span><textarea data-ui-field name="summary" {...edit("summary", proposal.summary)} required maxLength={20000} /></label>
                  <label><span>{t("steps")}</span><textarea data-ui-field name="steps" {...edit("steps", proposal.steps.map((step) => step.title).join("\n"))} required /></label>
                  <button type="submit" disabled={busy}>{t("saveRevision")}</button>
                </form>
              </details>
              <div className={sharedStyles["inline-actions"]} data-ui-inline-actions>
                <button type="button" data-ui-action="decide-plan-proposal" data-ui-decision="approve" disabled={busy} onClick={() => decide("approve")}><CheckCircle2 size={14} /> {t("approve")}</button>
                <button type="button" data-ui-action="decide-plan-proposal" data-ui-decision="reject" disabled={busy} onClick={() => decide("reject")}>{t("reject")}</button>
                <button type="button" data-ui-action="decide-plan-proposal" data-ui-decision="withdraw" disabled={busy} onClick={() => decide("withdraw")}>{t("withdraw")}</button>
              </div>
            </>
          ) : null}
          {proposal.state === "approved" && proposal.execution === undefined ? (
            <button type="button" className={workflowsStyles["primary-action"]} data-ui-action="execute-plan-proposal" disabled={busy} onClick={() => void dispatch({ type: "execute-plan-proposal", input: { proposalId: proposal.proposalId, expectedRevision: proposal.revision } })}><Play size={14} /> {t("executePlan")}</button>
          ) : null}
          {proposal.execution === undefined ? null : <p className={sharedStyles["muted"]} data-ui-plan-execution data-ui-job-state={proposal.execution.jobState}>{t("execution", { state: workflowState(proposal.execution.jobState, t) })}</p>}
        </article>
      )}
    </section>
  );
}

function GoalJourney({ snapshot, busy, dispatch }: JourneyProps): ReactNode {
  const { t } = useAppTranslation("workflows");
  const goal = snapshot.goal.goal;
  const field = useWorkflowFields("goal");
  function start(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void dispatch({
      type: "start-goal",
      input: {
        ...(snapshot.conversation.sessionId === undefined ? {} : { sessionId: snapshot.conversation.sessionId }),
        objective: requiredText(data, "objective"),
        successCriteria: lines(requiredText(data, "successCriteria")),
        boundaries: lines(optionalText(data, "boundaries")),
        constraints: lines(optionalText(data, "constraints")),
        stopPolicy: {
          maxAttempts: boundedInteger(data, "maxAttempts", 1, 100, 5),
          maxConsecutiveBlockedAttempts: boundedInteger(data, "maxConsecutiveBlockedAttempts", 1, 100, 2),
        },
      },
    });
  }
  function change(type: "pause-goal" | "resume-goal" | "cancel-goal"): void {
    if (goal === undefined) return;
    if (type === "cancel-goal") {
      void dispatch({ type, input: { goalId: goal.goalId, expectedRevision: goal.revision, reason: "cancelled by user" } });
      return;
    }
    void dispatch({ type, input: { goalId: goal.goalId, expectedRevision: goal.revision } });
  }
  if (goal === undefined) {
    return (
      <form className={workflowsStyles["workflow-form"]} onSubmit={start} data-ui-goal-form>
        <label><span>{t("objective")}</span><textarea data-ui-field name="objective" {...field("objective")} required maxLength={32768} /></label>
        <label><span>{t("successCriteriaLines")}</span><textarea data-ui-field name="successCriteria" {...field("successCriteria")} required maxLength={65536} /></label>
        <label><span>{t("boundaries")}</span><textarea data-ui-field name="boundaries" {...field("boundaries")} maxLength={65536} /></label>
        <label><span>{t("constraints")}</span><textarea data-ui-field name="constraints" {...field("constraints")} maxLength={65536} /></label>
        <div className={workflowsStyles["form-grid"]}>
          <label><span>{t("maximumAttempts")}</span><input data-ui-field name="maxAttempts" {...field("maxAttempts", "5")} type="number" min={1} max={100} /></label>
          <label><span>{t("blockedLimit")}</span><input data-ui-field name="maxConsecutiveBlockedAttempts" {...field("maxConsecutiveBlockedAttempts", "2")} type="number" min={1} max={100} /></label>
        </div>
        <button type="submit" disabled={!snapshot.view.goalCanStart || busy}>{t("startGoal")}</button>
      </form>
    );
  }
  return (
    <article
      className={workflowsStyles["workflow-card"]}
      data-ui-goal={goal.goalId}
      data-ui-goal-state={goal.state}
      data-ui-goal-revision={goal.revision}
    >
      <header><div><span className={interactionsStyles["eyebrow"]}>{t("goalState", { state: workflowState(goal.state, t) })}</span><h3>{goal.objective}</h3></div><span className={workflowsStyles["workflow-badge"]} title={t("attempts")}>{goal.attemptCount}/{goal.stopPolicy.maxAttempts}</span></header>
      <p>{goal.reason.detail ?? workflowState(goal.reason.code, t)}</p>
      <h4>{t("successCriteria")}</h4>
      <ul>{goal.successCriteria.map((criterion) => <li key={criterion.id}>{criterion.description}</li>)}</ul>
      <h4>{t("attempts")}</h4>
      {goal.attempts.length === 0 ? <p className={sharedStyles["muted"]}>{t("noAttempts")}</p> : (
        <ol>{goal.attempts.map((attempt) => (
          <li key={attempt.attemptId} data-ui-goal-attempt={attempt.attemptNumber}>
            <strong>{t("attempt", { count: attempt.attemptNumber })}</strong>
            <span>{workflowState(attempt.review?.disposition ?? "running", t)}</span>
            {attempt.verifications.map((verification) => <small key={verification.requirementId} data-ui-goal-verification={verification.requirementId} data-ui-verification-result={verification.result}>{workflowState(verification.result, t)}: {verification.reason ?? verification.requirementId}</small>)}
          </li>
        ))}</ol>
      )}
      <div className={sharedStyles["inline-actions"]} data-ui-inline-actions>
        {goal.canPause ? <button type="button" disabled={busy} onClick={() => change("pause-goal")}><CirclePause size={14} /> {t("pause")}</button> : null}
        {goal.canResume ? <button type="button" disabled={busy} onClick={() => change("resume-goal")}><Play size={14} /> {t("resume")}</button> : null}
        {goal.canCancel ? <button type="button" disabled={busy} onClick={() => change("cancel-goal")}>{t("cancel")}</button> : null}
      </div>
    </article>
  );
}

function SideQueryJourney({ snapshot, busy, dispatch }: JourneyProps): ReactNode {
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
    void dispatch({ type: "start-side-query", input: { question: requiredText(new FormData(event.currentTarget), "question") } });
  }
  if (query.state === "idle") {
    return (
      <form className={workflowsStyles["workflow-form"]} onSubmit={start} data-ui-side-query-form>
        <p className={cx(sharedStyles["muted"], workflowsStyles["workflow-note"])}>{t("asideIntro")}</p>
        <label><span>{t("question")}</span><textarea data-ui-field name="question" {...field("question")} required maxLength={16384} /></label>
        <button type="submit" disabled={!snapshot.view.sideQueryCanStart || busy}>{t("askAside")}</button>
      </form>
    );
  }
  if (query.queryId === undefined) return null;
  return (
    <article className={workflowsStyles["workflow-card"]} data-ui-side-query={query.queryId} data-ui-side-query-state={query.state}>
      <header><div><span className={interactionsStyles["eyebrow"]}>{t("asideState", { state: workflowState(query.state, t) })}</span><h3 data-ui-side-query-question>{query.question}</h3></div></header>
      {query.state === "running" ? <p>{t("thinking")}</p> : null}
      {query.state === "succeeded" ? <p className={workflowsStyles["aside-answer"]} data-ui-side-query-answer>{query.answerText}</p> : null}
      {query.state === "failed" ? <p role="alert">{query.errorMessage ?? t("asideFailed")}</p> : null}
      {query.state === "running" ? (
        <button type="button" data-ui-action="cancel-side-query" disabled={busy} onClick={() => void dispatch({ type: "cancel-side-query", input: { queryId: query.queryId! } })}>{t("cancel")}</button>
      ) : (
        <button type="button" data-ui-action="dismiss-side-query" disabled={busy} onClick={() => void dismiss()}>{t("dismiss")}</button>
      )}
    </article>
  );
}

function WorkflowStatus({ title, detail, children }: { readonly title: string; readonly detail?: string; readonly children: ReactNode }): ReactNode {
  return <div className={workflowsStyles["workflow-status"]}><strong>{title}</strong>{detail === undefined ? null : <p>{detail}</p>}<div>{children}</div></div>;
}

interface JourneyProps {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
}

function preferredTab(snapshot: Snapshot): WorkflowTab {
  if (snapshot.sideQuery.state !== "idle") return "aside";
  if (snapshot.plan.generation !== undefined || snapshot.plan.proposal.kind === "assistant.plan-proposal.found") return "plan";
  if (snapshot.goal.goal !== undefined) return "goal";
  return "plan";
}

function planState(snapshot: Snapshot): string {
  if (snapshot.plan.generation !== undefined) return snapshot.plan.generation.state;
  return snapshot.plan.proposal.kind === "assistant.plan-proposal.found"
    ? snapshot.plan.proposal.proposal.state
    : "idle";
}

function parsePlanSteps(value: string) {
  return lines(value).map((title, index) => ({ id: `step-${index + 1}`, title }));
}

function lines(value: string | undefined): readonly string[] {
  return value?.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) ?? [];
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

function boundedInteger(data: FormData, field: string, minimum: number, maximum: number, fallback: number): number {
  const value = Number(data.get(field) ?? fallback);
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}
