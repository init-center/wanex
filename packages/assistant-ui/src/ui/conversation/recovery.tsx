import { AlertTriangle, RotateCcw } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ConversationRecoveryDecision, ConversationRecoveryItem } from "@wanex/assistant";
import type { ConversationViewModel } from "../../application/model.js";
import { classes } from "../classes.js";
import { Select } from "../primitives/select.js";
import type { DispatchAction } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { TFunction } from "i18next";
import { activityMessage } from "../../i18n/activity-message.js";

export function RecoveryPanel({
  conversation,
  dispatch,
}: {
  readonly conversation: ConversationViewModel;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const recovery = conversation.operation?.recovery;
  if (conversation.state !== "recovery_required" || recovery === undefined) return null;
  return (
    <section className={classes("recovery-panel")} data-ui-recovery>
      <div className={classes("card-heading")}>
        <div><span className={classes("eyebrow")}>{t("recoveryEyebrow")}</span><h2>{t("recoveryTitle")}</h2></div>
        <AlertTriangle size={17} />
      </div>
      <p className={classes("recovery-intro")}>{t("recoveryIntro")}</p>
      {recovery.items.map((item) => (
        <RecoveryItem
          key={item.recoveryId}
          item={item}
          {...(conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId })}
          dispatch={dispatch}
        />
      ))}
    </section>
  );
}

function RecoveryItem({ item, sessionId, dispatch }: {
  readonly item: ConversationRecoveryItem;
  readonly sessionId?: string;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const { t: activityT, i18n } = useAppTranslation("activity");
  const [decision, setDecision] = useState<ConversationRecoveryDecision | undefined>(item.availableDecisions[0]);
  const [reason, setReason] = useState<string>(() => t("reviewedReason"));
  const [observation, setObservation] = useState(() => defaultObservation(item.availableDecisions[0], t));
  const automaticObservation = useRef(observation);
  const [busy, setBusy] = useState(false);
  const confirms = decision === "confirm_succeeded" || decision === "confirm_failed";
  const observationRequired = confirms;

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (decision === undefined || busy || (observationRequired && observation.trim().length === 0)) return;
    setBusy(true);
    void resolve();
  }

  async function resolve(): Promise<void> {
    if (decision === undefined) return;
    const succeeded = await dispatch({
      type: "resolve-conversation-recovery",
      input: {
        recoveryId: item.recoveryId,
        expectedRecoveryRevision: item.recoveryRevision,
        decision,
        reason,
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(confirms ? { content: [{ type: "text", text: observation.trim() }] } : {}),
      },
    });
    if (!succeeded) setBusy(false);
  }

  function changeDecision(next: ConversationRecoveryDecision): void {
    setDecision(next);
    if (observation.trim().length === 0 || observation === automaticObservation.current) {
      automaticObservation.current = defaultObservation(next, t);
      setObservation(automaticObservation.current);
    }
  }

  return (
    <article className={classes("recovery-item")} data-ui-recovery-item={item.recoveryId}>
      <h3>{item.tool.titleMessage === undefined ? item.tool.title : activityMessage(item.tool.titleMessage, activityT, i18n.language)}</h3>
      <div className={classes("recovery-meta")}>
        <span>{t(`risks.${item.tool.risk === "read_only" || item.tool.risk === "mutating" ? item.tool.risk : "external"}`)}</span>
        <span>{t(item.tool.idempotent ? "supportsRetry" : "retryReview")}</span>
      </div>
      <p className={classes("recovery-evidence")}>{item.evidence.message}</p>
      {item.attempts.length === 0 ? null : (
        <details className={classes("recovery-attempts")} data-ui-recovery-attempts>
          <summary>{t("previousAttempts")}</summary>
          <ol>
            {item.attempts.map((attempt) => (
              <li key={attempt.attemptNumber}>
                <span>{t("attempt", { count: attempt.attemptNumber })}</span>
                <strong>{t(`attempts.${attempt.state}`)}</strong>
              </li>
            ))}
          </ol>
        </details>
      )}
      {decision === undefined ? (
        <p className={classes("recovery-unavailable")}>{t("noRecoveryAction")}</p>
      ) : (
        <form className={classes("workflow-form recovery-form")} onSubmit={submit} aria-busy={busy}>
          <label><span>{t("nextAction")}</span><Select label={t("nextAction")} value={decision} disabled={busy} onValueChange={(value) => changeDecision(value as ConversationRecoveryDecision)} options={item.availableDecisions.map((value) => ({ value, label: t(`decisions.${value}`) }))} /></label>
          <label><span>{t("reviewReason")}</span><input value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} maxLength={1024} required /></label>
          {confirms ? <label><span>{t("observation")}</span><textarea value={observation} disabled={busy} onChange={(event) => setObservation(event.target.value)} placeholder={t("observationPlaceholder")} required /></label> : null}
          <button type="submit" disabled={busy || reason.trim().length === 0 || (observationRequired && observation.trim().length === 0)}><RotateCcw size={14} /> {t(`decisions.${decision}`)}</button>
        </form>
      )}
    </article>
  );
}

function defaultObservation(value: ConversationRecoveryDecision | undefined, t: TFunction<"conversation">): string {
  if (value === "confirm_succeeded") return t("verifiedSuccess");
  if (value === "confirm_failed") return t("verifiedFailure");
  return "";
}
