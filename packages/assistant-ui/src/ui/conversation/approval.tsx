import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import approvalStyles from "./approval.module.css";
import dockStyles from "../composer/dock-card.module.css";
import { MoonMark } from "../primitives/moon.js";
import { cx } from "../cx.js";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ConversationApprovalDecision, ConversationApprovalItem } from "@wanex/assistant";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { activityMessage, activityValue } from "../../i18n/activity-message.js";

export function ApprovalPanel({
  snapshot,
  dispatch,
  docked = false,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly docked?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const items = snapshot.conversation.operation?.approvals?.items ?? [];
  return (
    <section className={cx(dockStyles.card, approvalStyles.panel, !docked && approvalStyles.inline)} data-ui-approval>
      <div className={dockStyles.heading}>
        <MoonMark state="waiting" size={14}/>
        <h2>{t("waitingApproval")}</h2>
      </div>
      {items.map((item) => (
        <ApprovalItemView
          key={`${snapshot.conversation.sessionId}:${item.approvalId}:${item.approvalRevision}`}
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
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);
  const active = useRef(true);
  const retryFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useLayoutEffect(() => {
    if (!busy && failed && document.activeElement === document.body && retryFocus.current?.isConnected)
      retryFocus.current.focus({ preventScroll: true });
  }, [busy, failed]);

  const directoryApproval = item.tool.name === "workspace_request_access" && item.presentation.details.some((detail) => detail.label === "Scope" && (detail.value === "turn" || detail.value === "session"));
  async function decide(decision: ConversationApprovalDecision, workspaceScope?: "turn" | "session"): Promise<void> {
    if (submitting.current) return;
    const focused = document.activeElement;
    retryFocus.current = focused instanceof HTMLElement && focused.closest("[data-ui-approval-item]")?.getAttribute("data-ui-approval-item") === item.approvalId ? focused : null;
    submitting.current = true; setBusy(true); setFailed(false);
    let succeeded = false;
    try { succeeded = await dispatch({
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
    }); } catch { /* A missing acknowledgement never claims that no decision occurred. */ }
    if (!active.current || succeeded) return;
    submitting.current = false; setBusy(false); setFailed(true);
  }

  return (
    <div className={approvalStyles["approval-item"]} key={item.approvalId} data-ui-approval-item={item.approvalId} aria-busy={busy}>
      <div className={dockStyles.body}>
      <h3 className={dockStyles.question}>{item.tool.titleMessage === undefined ? item.tool.title : activityMessage(item.tool.titleMessage, activityT, i18n.language)}</h3>
      <p>{item.presentationMessages === undefined ? item.presentation.summary : activityMessage(item.presentationMessages.summary, activityT, i18n.language)}</p>
      {item.presentation.details.length === 0 ? null : (
        <Disclosure className={approvalStyles["approval-details"]} data-ui-approval-details>
          <DisclosureTrigger>{t("details")}</DisclosureTrigger>
          <dl>
            {(item.presentationMessages === undefined ? item.presentation.details : item.presentationMessages.details.map(detail => ({ label: activityValue(detail.label, activityT, i18n.language), value: activityValue(detail.value, activityT, i18n.language) }))).map((detail, index) => (
              <div key={index}>
                <dt>{detail.label}</dt>
                <dd>{detail.value}</dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      )}
      </div>
      {failed ? <p className={dockStyles.error} role="alert">{t("approvalDecisionFailed")}</p> : null}
      <div className={dockStyles.footer} data-ui-inline-actions>
        {directoryApproval && item.availableDecisions.includes("approve_once") ? <button type="button" data-ui-approval-scope="session" disabled={busy} onClick={() => void decide("approve_once", "session")}>{t("allowConversation")}</button> : null}
        {[...item.availableDecisions].sort((a, b) => Number(a === "approve_once") - Number(b === "approve_once")).map((decision) => (
          <button
            key={decision}
            type="button"
            data-ui-approval-decision={decision}
            disabled={busy}
            className={decision === "approve_once" ? dockStyles.primary : undefined}
            onClick={() => void decide(decision, directoryApproval && decision === "approve_once" ? "turn" : undefined)}
          >
            {directoryApproval && decision === "approve_once" ? t("allowTurn") : t(decision === "approve_once" ? "allowOnce" : "deny")}
          </button>
        ))}
      </div>
    </div>
  );
}
