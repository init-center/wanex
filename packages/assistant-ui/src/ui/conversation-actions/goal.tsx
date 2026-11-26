import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { CirclePause, Play, Sliders, Target } from "../icons/index.js";
import { StatusGlyph } from "../primitives/status-glyph.js";
import type { DispatchAction } from "../shared/action.js";
import { WorkbenchEmpty } from "../workbench/empty.js";
import { workflowState } from "./state.js";
import styles from "./goal.module.css";

type Goal = NonNullable<Snapshot["goal"]["goal"]>;
type Change = "pause-goal" | "resume-goal" | "cancel-goal";

export function GoalJourney({ snapshot, busy, dispatch, onSetGoal, onConfigureGoal }: {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly onSetGoal?: () => void;
  readonly onConfigureGoal?: () => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  const goal = snapshot.goal.goal;
  if (snapshot.goal.state === "unavailable") return <div className={styles.journey}><WorkbenchEmpty icon={<Target size={20}/>} title={t("states.unavailable")}>{t("goalReadFailed")}</WorkbenchEmpty></div>;
  const emptyActions = onSetGoal || onConfigureGoal ? (
    <div className={styles.actions}>
      {onSetGoal ? <button type="button" className={styles.primary} disabled={busy} onClick={onSetGoal}><Target size={16}/>{t("setGoal")}</button> : null}
      {onConfigureGoal ? <button type="button" data-ui-action="configure-goal" disabled={busy} onClick={onConfigureGoal}><Sliders size={15}/>{t("configureGoal")}</button> : null}
    </div>
  ) : undefined;
  return goal ? <GoalDetails key={JSON.stringify([goal.sessionId, goal.goalId])} goal={goal} busy={busy} dispatch={dispatch} />
    : <div className={styles.journey}><WorkbenchEmpty icon={<Target size={20}/>} title={t("noGoal")} action={emptyActions}>{t("goalEmptyDescription")}</WorkbenchEmpty></div>;
}

/** State and evidence belong to the current Goal revision; writes never retry on render. */
function GoalDetails({ goal, busy, dispatch }: { readonly goal: Goal; readonly busy: boolean; readonly dispatch: DispatchAction }) {
  const { t, i18n } = useAppTranslation("workflows");
  const [pending, setPending] = useState<Change>();
  const [failed, setFailed] = useState<Change>();
  const locked = useRef(false);
  const owner = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    const token = {};
    owner.current = token;
    setFailed(undefined);
    return () => { if (owner.current === token) owner.current = undefined; };
  }, [goal.revision]);
  const state = ["verification_inconclusive", "execution_recovery_required"].includes(goal.reason.code) ? goal.reason.code : goal.state;
  const tone = goal.state === "succeeded" ? "ok" : goal.state === "failed" ? "bad" : goal.state === "active" ? "accent" : goal.state === "blocked" || goal.state === "limit_reached" ? "warn" : "neutral";
  async function change(type: Change): Promise<void> {
    if (locked.current || busy || !(type === "pause-goal" ? goal.canPause : type === "resume-goal" ? goal.canResume : goal.canCancel)) return;
    locked.current = true;
    const token = owner.current;
    setPending(type);
    setFailed(undefined);
    try {
      const accepted = await dispatch(type === "cancel-goal" ? { type, input: { goalId: goal.goalId, expectedRevision: goal.revision, reason: "cancelled by user" } }
        : { type, input: { goalId: goal.goalId, expectedRevision: goal.revision } });
      if (owner.current === token && !accepted) setFailed(type);
    } catch {
      if (owner.current === token) setFailed(type);
    } finally {
      locked.current = false;
      if (owner.current !== undefined) setPending(undefined);
    }
  }
  const disabled = busy || pending !== undefined || locked.current;
  return <article className={styles.journey} data-ui-goal={goal.goalId} data-ui-goal-state={goal.state} data-ui-goal-revision={goal.revision}>
    <div className={styles.card} data-ui-goal-card>
      <div className={styles.summary}>
        <span className={styles.tag} data-tone={tone}>{goal.state === "succeeded" ? <span className={styles.dot} aria-hidden="true"/> : null}{workflowState(state, t)}</span>
        <span className={styles.count}>
          {goal.stopPolicy.maxAttempts !== undefined
            ? `${goal.attemptCount} / ${goal.stopPolicy.maxAttempts} · ${t("attemptCount", { count: goal.attemptCount })}`
            : t("attemptCount", { count: goal.attemptCount })}
        </span>
      </div>
      <p className={styles.statement}>{goal.objective}</p>
      {goal.successCriteria.length > 0 || goal.boundaries.length > 0 || goal.constraints.length > 0 || goal.stopPolicy.deadlineAt !== undefined ? (
        <dl className={styles.meta} data-ui-goal-criteria>
          {goal.successCriteria.length > 0 ? <div><dt>{t("successCriteria")}</dt><dd><ul>{goal.successCriteria.map(item => <li key={item.id}>{item.description}</li>)}</ul></dd></div> : null}
          {goal.boundaries.length > 0 ? <div><dt>{t("boundaries")}</dt><dd><ul>{goal.boundaries.map((item, i) => <li key={i}>{item}</li>)}</ul></dd></div> : null}
          {goal.constraints.length > 0 ? <div><dt>{t("constraints")}</dt><dd><ul>{goal.constraints.map((item, i) => <li key={i}>{item}</li>)}</ul></dd></div> : null}
          {goal.stopPolicy.deadlineAt !== undefined ? (
            <div><dt>{t("goalDeadline")}</dt><dd>{new Date(goal.stopPolicy.deadlineAt).toLocaleString(i18n.language)}</dd></div>
          ) : null}
        </dl>
      ) : null}
      <div className={styles.verdict} data-tone={tone} data-ui-goal-verdict>
        <StatusGlyph state={goal.state === "succeeded" ? "done" : goal.state === "failed" ? "failed" : goal.state === "active" ? "working" : goal.state === "cancelled" ? "stopped" : "waiting"}/>
        <div><b>{workflowState(state, t)}</b>{goal.reason.code !== state ? <span>{workflowState(goal.reason.code, t)}</span> : null}</div>
      </div>
    </div>
    <section className={styles.history} data-ui-goal-history>
      <h3>{t("executionHistory")}</h3>
      {goal.attempts.length === 0 ? <p className={styles.noAttempts}>{t("noAttempts")}</p> : <ol>{[...goal.attempts].reverse().map(attempt => {
        const state = attempt.review?.disposition ?? (goal.activeAttemptId === attempt.attemptId
          ? goal.reason.code === "verification_inconclusive" ? "verification_inconclusive" : goal.state === "active" ? "running" : "pending" : "pending");
        const at = new Date(attempt.review?.createdAt ?? attempt.boundAt);
        const tone = state === "succeeded" ? "ok" : state === "failed" ? "bad" : state === "running" ? "accent" : "neutral";
        return <li key={attempt.attemptId} data-ui-goal-attempt={attempt.attemptNumber} data-ui-attempt-state={state}>
          <span className={styles.node}><StatusGlyph state={state === "succeeded" ? "done" : state === "failed" ? "failed" : state === "running" ? "working" : "pending"}/></span>
          <div className={styles.attempt}>
            <div className={styles.attemptHead}><b>{t("attempt", { count: attempt.attemptNumber })}</b><span className={styles.tag} data-tone={tone}>{workflowState(state, t)}</span><time dateTime={at.toISOString()} title={at.toLocaleString(i18n.language)}>{at.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit", hour12: false })}</time></div>
            {attempt.review?.reason ? <p>{attempt.review.reason}</p> : null}
            {attempt.verifications.map(verification => <p key={verification.requirementId} data-ui-goal-verification={verification.requirementId} data-ui-verification-result={verification.result}>
              {verification.reasonCode ? t(`executionNotice.${verification.reasonCode}`) : <>{workflowState(verification.result, t)}{verification.reason ? <>: {verification.reason}</> : null}</>}
            </p>)}
          </div>
        </li>;
      })}</ol>}
    </section>
    {goal.canPause || goal.canResume || goal.canCancel || failed ? <footer className={styles.footer}>
      {failed ? <p role="alert" className={styles.error}>{t("goalActionFailed")}</p> : null}
      <div className={styles.actions} aria-busy={pending !== undefined}>
        {goal.canPause ? <button type="button" disabled={disabled} data-ui-goal-action="pause-goal" onClick={() => void change("pause-goal")}><CirclePause size={14}/>{t("pause")}</button> : null}
        {goal.canResume ? <button type="button" disabled={disabled} data-ui-goal-action="resume-goal" onClick={() => void change("resume-goal")}><Play size={14}/>{t(goal.reason.code === "verification_inconclusive" ? "retryVerification" : "resume")}</button> : null}
        {goal.canCancel ? <button type="button" disabled={disabled} data-ui-goal-action="cancel-goal" onClick={() => void change("cancel-goal")}>{t("cancel")}</button> : null}
      </div>
    </footer> : null}
  </article>;
}
