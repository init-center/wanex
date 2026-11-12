import formStyles from "../shared/forms.module.css";
import { useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ListChecks, CirclePause, Play, Ellipsis, Target, X } from "../icons/index.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { requestKey } from "../shared/request-key.js";
import { workflowState } from "./panel.js";
import styles from "./styles.module.css";

export function PlanModeControl({
  disabled,
  onLeave,
}: {
  readonly disabled: boolean;
  readonly onLeave: () => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  return (
    <button
      type="button"
      className={styles["plan-mode"]}
      data-ui-plan-mode
      aria-label={t("leavePlan")}
      title={t("leavePlan")}
      disabled={disabled}
      onClick={onLeave}
    >
      <ListChecks size={15} />
      <span>{t("planMode")}</span>
      <X size={12} />
    </button>
  );
}

export function GoalModeControl({
  disabled,
  onLeave,
}: {
  readonly disabled: boolean;
  readonly onLeave: () => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  return (
    <button
      type="button"
      className={styles["plan-mode"]}
      data-ui-goal-mode
      aria-label={t("leaveGoal")}
      title={t("leaveGoal")}
      disabled={disabled}
      onClick={onLeave}
    >
      <Target size={15} />
      <span>{t("goal")}</span>
      <X size={12} />
    </button>
  );
}

export function GoalProgress({
  snapshot,
  busy,
  dispatch,
  onDetails,
}: {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly onDetails: () => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  const goal = snapshot.goal.goal;
  if (!goal) return null;
  const change = (type: "pause-goal" | "resume-goal") =>
    void dispatch({ type, input: { goalId: goal.goalId, expectedRevision: goal.revision } });
  return (
    <div className={styles["goal-progress"]} data-ui-goal-progress data-ui-goal-state={goal.state}>
      <button
        type="button"
        className={styles["goal-title"]}
        onClick={onDetails}
        title={goal.objective}
      >
        <Target size={15} />
        <span>{goal.objective}</span>
      </button>
      <span className={styles["goal-state"]} role="status">
        {workflowState(["verification_inconclusive", "execution_recovery_required"].includes(goal.reason.code) ? goal.reason.code : goal.state, t)}
      </span>
      {goal.canPause && !goal.canResume ? (
        <button
          type="button"
          className={styles["quiet-action"]}
          data-ui-action="pause-goal"
          aria-label={t("pause")}
          title={t("pause")}
          disabled={busy}
          onClick={() => change("pause-goal")}
        >
          <CirclePause size={15} />
          <span>{t("pause")}</span>
        </button>
      ) : null}
      {goal.canResume ? (
        <button
          type="button"
          className={styles["quiet-action"]}
          data-ui-action="resume-goal"
          aria-label={t(goal.reason.code === "verification_inconclusive" ? "retryVerification" : "resume")}
          title={t(goal.reason.code === "verification_inconclusive" ? "retryVerification" : "resume")}
          disabled={busy}
          onClick={() => change("resume-goal")}
        >
          <Play size={15} />
          <span>{t(goal.reason.code === "verification_inconclusive" ? "retryVerification" : "resume")}</span>
        </button>
      ) : null}
      <Menu modal={false}>
        <MenuTrigger asChild>
          <button type="button" className={styles["quiet-action"]} aria-label={t("goalDetails")}>
            <Ellipsis size={17} />
          </button>
        </MenuTrigger>
        <MenuContent label={t("goal")}>
          <MenuItem title={t("goalDetails")} onSelect={onDetails} />
          {goal.canCancel ? (
            <MenuItem
              title={t("finishGoal")}
              disabled={busy}
              onSelect={() =>
                void dispatch({
                  type: "cancel-goal",
                  input: {
                    goalId: goal.goalId,
                    expectedRevision: goal.revision,
                    reason: "cancelled by user",
                  },
                })
              }
            />
          ) : null}
        </MenuContent>
      </Menu>
    </div>
  );
}

export function ImplementPlan({
  snapshot,
  dispatch,
  onImplemented,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly onImplemented?: () => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const key = useRef(requestKey("implement-plan"));
  const operation = snapshot.conversation.operation;
  if (
    !operation?.plan?.ready ||
    !snapshot.conversation.sessionId ||
    !snapshot.conversation.operationId
  )
    return null;
  async function implement(): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      if (
        await dispatch({
          type: "execute-plan-proposal",
          input: {
            conversation: {
              sessionId: snapshot.conversation.sessionId!,
              operationId: snapshot.conversation.operationId!,
            },
            expectedRevision: 1,
            idempotencyKey: key.current,
          },
        })
      )
        onImplemented?.();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      className={formStyles["primary-action"]}
      data-ui-action="implement-conversation-plan"
      disabled={busy || !snapshot.view.conversationCanSubmit}
      onClick={() => void implement()}
    >
      <Play size={14} />
      {t("implementPlan")}
    </button>
  );
}
