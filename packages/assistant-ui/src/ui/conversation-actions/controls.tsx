import type { ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ListChecks, CirclePause, Play, Ellipsis, Target, X, CircleCheck, ChevronRight, Sliders } from "../icons/index.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { workflowState } from "./state.js";
import styles from "./styles.module.css";
export { ImplementPlan } from "./plan-actions.js";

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
  configuredCount = 0,
  onConfigure,
  onLeave,
}: {
  readonly disabled: boolean;
  readonly configuredCount?: number;
  readonly onConfigure?: () => void;
  readonly onLeave: () => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  return (
    <span className={styles["goal-mode-group"]}>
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
      {onConfigure ? (
        <button
          type="button"
          className={styles["goal-configure"]}
          data-ui-goal-configure
          data-configured={configuredCount > 0 ? "true" : undefined}
          aria-label={t("configureGoal")}
          title={t("configureGoal")}
          disabled={disabled}
          onClick={onConfigure}
        >
          <Sliders size={13} aria-hidden="true" />
          <span>{configuredCount > 0 ? t("goalOptionsConfigured", { count: configuredCount }) : t("advanced")}</span>
        </button>
      ) : null}
    </span>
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
        {goal.state === "succeeded" ? <CircleCheck size={14} className={styles["goal-success"]}/> : <Target size={14} />}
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
      {!goal.canCancel ? (
        <button type="button" className={styles["quiet-action"]} aria-label={t("goalDetails")} onClick={onDetails}><ChevronRight size={14}/></button>
      ) : <Menu modal={false}>
        <MenuTrigger>
          <button type="button" className={styles["quiet-action"]} aria-label={t("goalDetails")}>
            <Ellipsis size={17} />
          </button>
        </MenuTrigger>
        <MenuContent label={t("goal")}>
          <MenuItem title={t("goalDetails")} onSelect={onDetails} />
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
        </MenuContent>
      </Menu>}
    </div>
  );
}
