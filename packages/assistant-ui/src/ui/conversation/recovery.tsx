import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import recoveryStyles from "./recovery.module.css";
import formStyles from "../shared/forms.module.css";
import { AlertTriangle, ChevronDown, RotateCcw } from "../icons/index.js";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ConversationRecoveryDecision, ConversationRecoveryItem } from "@wanex/assistant";
import type { ConversationViewModel } from "../../application/model.js";
import { cx } from "../cx.js";
import { Select } from "../primitives/select.js";
import type { DispatchAction } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { activityMessage } from "../../i18n/activity-message.js";

const reasonKeys = {
  retry: "reasonRetry",
  abandon_turn: "reasonAbandon",
  confirm_succeeded: "reasonConfirmSucceeded",
  confirm_failed: "reasonConfirmFailed",
} as const;

export function RecoveryPanel({ conversation, dispatch }: {
  readonly conversation: ConversationViewModel;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const recovery = conversation.operation?.recovery;
  if (conversation.state !== "recovery_required" || recovery === undefined || recovery.items.length === 0) return null;
  return <section className={recoveryStyles["recovery-panel"]} data-ui-recovery aria-label={t("recoveryTitle")}>
    <div className={recoveryStyles["recovery-heading"]}><AlertTriangle size={14} aria-hidden="true" /><h2>{t("recoveryTitle")}</h2></div>
    <p className={recoveryStyles["recovery-intro"]}>{t("recoveryIntro")}</p>
    {recovery.items.map(item => <RecoveryItem key={`${conversation.sessionId}:${item.recoveryId}:${item.recoveryRevision}`}
      item={item} dispatch={dispatch} {...(conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId })} />)}
  </section>;
}

function RecoveryItem({ item, sessionId, dispatch }: {
  readonly item: ConversationRecoveryItem;
  readonly sessionId?: string;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const { t: activityT, i18n } = useAppTranslation("activity");
  const [decision, setDecision] = useState<ConversationRecoveryDecision>();
  const [observation, setObservation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const inFlight = useRef(false);
  const confirmations = item.availableDecisions.filter(value => value === "confirm_succeeded" || value === "confirm_failed");

  async function resolve(next: ConversationRecoveryDecision): Promise<void> {
    const confirms = next === "confirm_succeeded" || next === "confirm_failed";
    if (inFlight.current || !item.availableDecisions.includes(next) || confirms && observation.trim().length === 0) return;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    let accepted = false;
    try {
      accepted = await dispatch({ type: "resolve-conversation-recovery", input: {
        recoveryId: item.recoveryId,
        expectedRecoveryRevision: item.recoveryRevision,
        decision: next,
        reason: t(reasonKeys[next]),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(confirms ? { content: [{ type: "text", text: observation.trim() }] } : {}),
      } });
    } catch { accepted = false; }
    if (!accepted) { inFlight.current = false; setBusy(false); setError(true); }
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (decision !== undefined) void resolve(decision);
  }

  return <article className={recoveryStyles["recovery-item"]} data-ui-recovery-item={item.recoveryId} aria-busy={busy}>
    <h3>{item.tool.titleMessage === undefined ? item.tool.title : activityMessage(item.tool.titleMessage, activityT, i18n.language)}</h3>
    <p className={recoveryStyles["recovery-evidence"]}>{item.evidence.message}</p>
    <div className={recoveryStyles["recovery-actions"]}>
      {item.availableDecisions.includes("retry") ? <button type="button" disabled={busy} data-ui-recovery-decision="retry" onClick={() => void resolve("retry")}>
        <RotateCcw size={14} aria-hidden="true" />{t("decisions.retry")}
      </button> : null}
      {item.availableDecisions.includes("abandon_turn") ? <button type="button" disabled={busy} data-ui-recovery-decision="abandon_turn" onClick={() => void resolve("abandon_turn")}>
        {t("decisions.abandon_turn")}
      </button> : null}
    </div>
    <Disclosure className={recoveryStyles["recovery-details"]} data-ui-recovery-details>
      <DisclosureTrigger>{t("details")}<ChevronDown size={14} aria-hidden="true" /></DisclosureTrigger>
      <div className={recoveryStyles["recovery-meta"]}>
        <span>{t(`risks.${item.tool.risk}`)}</span><span>{t(item.tool.idempotent ? "supportsRetry" : "retryReview")}</span>
      </div>
      {item.attempts.length === 0 ? null : <Disclosure className={recoveryStyles["recovery-attempts"]} data-ui-recovery-attempts>
        <DisclosureTrigger>{t("previousAttempts")}</DisclosureTrigger>
        <ol>{item.attempts.map(attempt => <li key={attempt.attemptNumber}><span>{t("attempt", { count: attempt.attemptNumber })}</span><strong>{t(`attempts.${attempt.state}`)}</strong></li>)}</ol>
      </Disclosure>}
      <p className={recoveryStyles["recovery-record-note"]}>{t("automaticReason")}</p>
      {confirmations.length === 0 ? null : <Disclosure className={recoveryStyles["recovery-advanced"]} data-ui-recovery-advanced
        open={advancedOpen} onOpenChange={setAdvancedOpen}>
        <DisclosureTrigger>{t("advancedRecovery")}</DisclosureTrigger>
        {advancedOpen ? <form className={cx(formStyles["form"], recoveryStyles["recovery-form"])} onSubmit={submit}>
          <label><span>{t("nextAction")}</span><Select label={t("nextAction")} value={decision ?? ""} disabled={busy}
            onValueChange={value => { if ((value === "confirm_succeeded" || value === "confirm_failed") && confirmations.includes(value)) setDecision(value); }}
            options={confirmations.map(value => ({ value, label: t(`decisions.${value}`) }))} /></label>
          <label><span>{t("observation")}</span><textarea data-ui-field value={observation} disabled={busy} onChange={event => setObservation(event.target.value)}
            placeholder={t("observationPlaceholder")} required maxLength={65536} /></label>
          {decision === undefined ? null : <dl className={recoveryStyles["recovery-record"]}><dt>{t("reviewReason")}</dt><dd>{t(reasonKeys[decision])}</dd></dl>}
          <button type="submit" disabled={busy || decision === undefined || observation.trim().length === 0}>
            {t("submitRecovery")}
          </button>
        </form> : null}
      </Disclosure>}
    </Disclosure>
    {item.availableDecisions.length === 0 ? <p className={recoveryStyles["recovery-unavailable"]}>{t("noRecoveryAction")}</p> : null}
    {item.availableDecisions.includes("abandon_turn") && item.tool.risk !== "read_only" ? <p className={recoveryStyles["recovery-record-note"]}>{t("abandonKeepsEffects")}</p> : null}
    {error ? <p role="alert" className={recoveryStyles["recovery-action-error"]}>{t("recoveryActionFailed")}</p> : null}
  </article>;
}
