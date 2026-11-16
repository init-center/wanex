import type { ReactNode } from "react";
import type { ConversationOperationReadModel } from "@wanex/assistant";
import { useAppTranslation } from "../../i18n/provider.js";
import { ListChecks } from "../icons/index.js";
import { StatusGlyph } from "../primitives/status-glyph.js";
import { ConversationRichText } from "./content.js";
import styles from "./plan.module.css";

type Plan = NonNullable<ConversationOperationReadModel["plan"]>;
export function ConversationPlan({
  plan,
  children,
}: {
  readonly plan: Plan;
  readonly children?: ReactNode;
}) {
  const { t } = useAppTranslation("conversation");
  const content = plan.content;
  if (!content) return null;
  const completed = content.steps.filter((step) => step.state === "completed").length;
  const active =
    plan.executionState !== undefined &&
    ["queued", "running", "waiting", "cancel_requested"].includes(plan.executionState);
  const state =
    plan.executionState === undefined
      ? plan.ready
        ? "pending"
        : undefined
      : active
        ? plan.executionState === "waiting"
          ? "waiting"
          : "running"
        : plan.executionState === "succeeded" && completed === content.steps.length
          ? "completed"
          : plan.executionState === "succeeded"
            ? "ended"
            : "stopped";
  const summary = content.summary.replace(/^#{1,6}[^\n]*(?:\n|$)/u, "").trim();
  return (
    <div className={styles.card} data-ui-plan-card data-ui-plan-state={state}>
      <div className={styles.heading}>
        <ListChecks size={16} aria-hidden="true" />
        <span className={styles.title}>{content.title}</span>
        <span className={styles.count}>{t("planSteps", { count: content.steps.length })}</span>
        {state ? (
          <span className={styles.state} data-state={state}>
            {t(`planStates.${state}`)}
          </span>
        ) : null}
      </div>
      {summary && summary !== content.title ? (
        <div className={styles.summary}>
          <ConversationRichText source={summary} />
        </div>
      ) : null}
      <ol className={styles.steps} data-ui-plan-steps>
        {content.steps.map((step) => (
          <li key={step.id} data-state={step.state ?? "pending"} data-ui-plan-step={step.id}>
            <StatusGlyph
              state={
                step.state === "completed"
                  ? "done"
                  : step.state === "running"
                    ? active
                      ? "working"
                      : "stopped"
                    : "pending"
              }
            />
            <div className={styles.body}>
              <div className={styles.stepTitle}>
                <ConversationRichText source={step.title} />
              </div>
              {step.detail ? (
                <div className={styles.detail}>
                  <ConversationRichText source={step.detail} />
                </div>
              ) : null}
              <span className={styles.accessible}>
                {t(`planStepStates.${step.state ?? "pending"}`)}
              </span>
            </div>
          </li>
        ))}
      </ol>
      {plan.executionState !== undefined && plan.progressComplete ? (
        <div
          className={styles.progress}
          role="progressbar"
          aria-label={t("planProposal")}
          aria-valuenow={completed}
          aria-valuemin={0}
          aria-valuemax={content.steps.length}
        >
          <i style={{ width: `${(completed / content.steps.length) * 100}%` }} />
        </div>
      ) : null}
      {children}
    </div>
  );
}
