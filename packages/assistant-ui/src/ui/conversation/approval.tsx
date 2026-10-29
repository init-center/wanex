import interactionsStyles from "./interactions.module.css";
import approvalStyles from "./approval.module.css";
import sharedStyles from "../shared/styles.module.css";
import { Check, ShieldCheck, X } from "../icons/index.js";
import { useState, type ReactNode } from "react";
import type { ConversationApprovalDecision, ConversationApprovalItem } from "@wanex/assistant";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { activityMessage, activityValue } from "../../i18n/activity-message.js";

export function ApprovalPanel({
  snapshot,
  dispatch,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const items = snapshot.conversation.operation?.approvals?.items ?? [];
  return (
    <section className={interactionsStyles["context-card"]} data-ui-approval>
      <div className={interactionsStyles["card-heading"]}>
        <span className={interactionsStyles["card-icon"]} aria-hidden="true"><ShieldCheck size={17} /></span>
        <div><span className={interactionsStyles["eyebrow"]}>{t("approvalEyebrow")}</span><h2>{t("approvalTitle", { count: items.length > 1 ? items.length : 1 })}</h2></div>
      </div>
      {items.map((item) => (
        <ApprovalItemView
          key={item.approvalId}
          item={item}
          dispatch={dispatch}
          {...(snapshot.conversation.sessionId === undefined
            ? {}
            : { sessionId: snapshot.conversation.sessionId })}
        />
      ))}
    </section>
  );
}
function ApprovalItemView({
  item,
  sessionId,
  dispatch,
}: {
  readonly item: ConversationApprovalItem;
  readonly sessionId?: string;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const { t: activityT, i18n } = useAppTranslation("activity");
  const [busy, setBusy] = useState(false);

  const directoryApproval = item.tool.name === "workspace_request_access" && item.presentation.details.some((detail) => detail.label === "Scope" && (detail.value === "turn" || detail.value === "session"));
  async function decide(decision: ConversationApprovalDecision, workspaceScope?: "turn" | "session"): Promise<void> {
    if (busy) return;
    setBusy(true);
    const succeeded = await dispatch({
      type: "resolve-conversation-approval",
      input: {
        ...(sessionId === undefined ? {} : { sessionId }),
        approvalId: item.approvalId,
        expectedApprovalRevision: item.approvalRevision,
        decision,
        ...(workspaceScope === undefined ? {} : { workspaceScope }),
        reason: decision === "approve_once"
          ? workspaceScope === "session" ? "User allowed this directory for this conversation" : "User allowed this request once"
          : "User denied this request",
      },
    });
    if (!succeeded) setBusy(false);
  }

  return (
    <div className={approvalStyles["approval-item"]} key={item.approvalId} data-ui-approval-item={item.approvalId} aria-busy={busy}>
      <strong>{item.tool.titleMessage === undefined ? item.tool.title : activityMessage(item.tool.titleMessage, activityT, i18n.language)}</strong>
      <p>{item.presentationMessages === undefined ? item.presentation.summary : activityMessage(item.presentationMessages.summary, activityT, i18n.language)}</p>
      {item.presentation.details.length === 0 ? null : (
        <details className={approvalStyles["approval-details"]} data-ui-approval-details>
          <summary>{t("details")}</summary>
          <dl>
            {(item.presentationMessages === undefined ? item.presentation.details : item.presentationMessages.details.map(detail => ({ label: activityValue(detail.label, activityT, i18n.language), value: activityValue(detail.value, activityT, i18n.language) }))).map((detail, index) => (
              <div key={index}>
                <dt>{detail.label}</dt>
                <dd>{detail.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      <div className={sharedStyles["inline-actions"]} data-ui-inline-actions>
        {item.availableDecisions.map((decision) => (
          <button
            key={decision}
            type="button"
            data-ui-approval-decision={decision}
            disabled={busy}
            onClick={() => void decide(decision, directoryApproval && decision === "approve_once" ? "turn" : undefined)}
          >
            {decision === "approve_once" ? <Check size={14} /> : <X size={14} />}
            {directoryApproval && decision === "approve_once" ? t("allowTurn") : t(decision === "approve_once" ? "allowOnce" : "deny")}
          </button>
        ))}
        {directoryApproval && item.availableDecisions.includes("approve_once") ? <button type="button" data-ui-approval-scope="session" disabled={busy} onClick={() => void decide("approve_once", "session")}><ShieldCheck size={14} />{t("allowConversation")}</button> : null}
      </div>
    </div>
  );
}
