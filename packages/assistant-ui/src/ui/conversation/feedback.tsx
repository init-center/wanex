import activityStyles from "./activity.module.css";
import { Atom, CircleAlert, Clock3 } from "../icons/index.js";
import { useEffect, useState, type ReactNode } from "react";
import type { ConversationViewModel } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";

export function ConversationFeedback({ conversation, dispatch, progressInSummary = false, terminalAfterAnswer = false }: {
  readonly conversation: ConversationViewModel;
  readonly dispatch: DispatchAction;
  readonly progressInSummary?: boolean;
  readonly terminalAfterAnswer?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const { state, operation } = conversation;
  const toolsActive = operation?.transcript.rows.some((row) => row.parts.some((part) =>
    part.type === "tool" && ["running", "waiting", "approved", "approval_required"].includes(part.state),
  )) ?? false;
  const awaitingApproval = (operation?.approvals?.items.length ?? 0) > 0;
  const streaming = conversation.transientAssistant;
  const waitingForModel = state === "running" && streaming?.phase !== "reconnecting" && !toolsActive && !awaitingApproval;
  const key = `${conversation.sessionId}:${conversation.operationId}:${state}:${toolsActive}:${awaitingApproval}:${streaming?.lastSequence ?? ""}`;
  const [slowKey, setSlowKey] = useState<string>();
  useEffect(() => {
    if (!waitingForModel) return;
    // A one-shot presentation hint, not polling and not a server-side deadline.
    const timer = setTimeout(() => setSlowKey(key), 15_000);
    return () => clearTimeout(timer);
  }, [key, waitingForModel]);

  // The terminal notice belongs after the answer, next to its admitted continuation.
  if (terminalAfterAnswer && ["failed", "rejected", "cancelled", "interrupted"].includes(state)) return null;
  const terminationMessage = operation?.error?.code === "provider_connection_lost" ? t("connectionLost")
    : operation?.error?.code === "provider_request_rejected" ? t("providerRequestRejected")
    : operation?.error?.code === "invalid_tool_call" ? t("invalidToolCall")
    : operation?.error?.code === "output_limit" ? t("outputLimitStatus")
    : operation?.error?.code === "empty_response" ? t("emptyAnswer")
    : operation?.error?.code === "content_filter" ? t("filteredAnswer")
    : operation?.error?.code === "incomplete_response" ? t("unknownFinish") : undefined;
  if (state === "failed" || state === "rejected") {
    return <div className={activityStyles["activity-failure"]} role="alert" data-ui-conversation-failure>
      <CircleAlert size={14} aria-hidden="true" />{" "}
      <span>{terminationMessage ?? operation?.error?.message ?? conversation.message ?? (state === "rejected"
        ? t("requestRejected")
        : t("responseIncomplete"))}</span>
    </div>;
  }
  if (state === "recovery_required" && (operation?.recovery?.items.length ?? 0) === 0) {
    return <div className={activityStyles["activity-failure"]} role="alert" data-ui-conversation-failure>
      <CircleAlert size={14} aria-hidden="true" />{" "}
      {t("recoveryPending")}
    </div>;
  }
  const text = state === "cancel_requested" ? t("stoppingProgress")
    : state === "queued" ? t("queuedProgress")
    : waitingForModel ? slowKey === key
      ? t("slowResponse")
      : streaming?.phase === "reasoning" || streaming?.phase === "text" ? undefined : t("waitingResponse")
    : undefined;
  if (text === undefined || (progressInSummary && slowKey !== key)) return null;
  return <div className={activityStyles["activity-status"]} role="status" data-ui-conversation-progress>
    {progressInSummary ? null : waitingForModel ? <Atom size={14} aria-hidden="true" /> : <Clock3 size={14} aria-hidden="true" />}{" "}
    <span className={!progressInSummary && waitingForModel ? activityStyles["activity-shimmer"] : undefined}>{text}</span>
  </div>;
}
