import conversationStyles from "./styles.module.css";
import { Pencil, Play, RotateCcw } from "../icons/index.js";
import { useRef, useState, type ReactNode, type Ref } from "react";
import type { ConversationViewModel } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { MessageCopyAction } from "./content.js";
import { useAppTranslation } from "../../i18n/provider.js";

export function MessageActions({ rowId, text, timestamp, conversation, dispatch, onEdit, editButtonRef, children, modelId, process, copyFeedback = "reply" }: {
  readonly copyFeedback?: "reply" | "question";
  readonly process?: { readonly state: string; readonly termination?: string };
  readonly children?: ReactNode;
  readonly modelId?: string;
  readonly onEdit?: () => void;
  readonly editButtonRef?: Ref<HTMLButtonElement>;
  readonly rowId: string;
  readonly text?: string;
  readonly timestamp?: number;
  readonly conversation?: ConversationViewModel;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t, i18n } = useAppTranslation("conversation");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);
  const canContinue = conversation?.state !== "succeeded" && conversation?.canContinue === true;
  const canRetry = (conversation?.canRegenerate || canContinue) && conversation.operationId !== undefined &&
    conversation.sessionId !== undefined && (conversation.queuedMessages?.length ?? 0) === 0 &&
    ["succeeded", "failed", "cancelled", "interrupted", "rejected"].includes(conversation.state);
  const label = t(canContinue ? "continueResponse" : "retry");
  const state = conversation?.state ?? process?.state;
  const active = state !== undefined && ["running", "queued", "waiting", "cancel_requested"].includes(state);
  const interrupted = state === "cancelled" || state === "interrupted";
  const incomplete = state !== undefined && ["failed", "interrupted", "cancelled", "rejected"].includes(state);
  const reason = conversation?.operation?.error?.code ?? process?.termination;
  const detail = reason === "provider_connection_lost" ? t("connectionLost")
    : reason === "provider_request_rejected" ? t("providerRequestRejected")
    : reason === "invalid_tool_call" ? t("invalidToolCall") : reason === "output_limit" ? t("outputLimitReason")
    : reason === "empty_response" ? t("emptyAnswer") : reason === "content_filter" ? t("filteredAnswer")
    : reason === "incomplete_response" ? t("unknownFinish")
    : conversation?.operation?.error?.message ?? conversation?.message;
  const date = timestamp !== undefined && Number.isFinite(timestamp) && timestamp >= 0
    ? new Date(timestamp) : undefined;
  async function retry(): Promise<void> {
    if (!canRetry || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(undefined);
    try {
      const accepted = await dispatch({ type: canContinue ? "continue-conversation" : "regenerate-conversation", input: {
        operationId: conversation!.operationId!, sessionId: conversation!.sessionId!,
      } });
      if (!accepted) setError("retryFailed");
    } catch { setError("retryFailed"); }
    finally { inFlight.current = false; setPending(false); }
  }
  const retryAction = canRetry ? <button type="button" aria-label={label} title={label}
    data-ui-action={canContinue ? "continue-conversation" : "regenerate-conversation"} data-ui-retry-operation={conversation?.operationId}
    disabled={pending} onClick={() => void retry()}>
    {canContinue ? <Play size={14} aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />}{incomplete ? label : null}
  </button> : null;
  return <>
    {incomplete ? <aside className={conversationStyles["incomplete-notice"]} data-ui-incomplete-reply data-ui-conversation-failure={conversation && (state === "failed" || state === "rejected") ? true : undefined} role={conversation ? "status" : undefined}>
      <div><b {...(interrupted ? { "data-ui-stopped-run": true } : {})}>{t(interrupted ? state === "cancelled" ? "stopped" : "interrupted" : "incompleteTitle")}</b>
        {detail ? <p>{detail}</p> : null}</div>
      {retryAction ? <div className={conversationStyles["notice-actions"]}>{retryAction}</div> : null}
      {error ? <p role="alert">{t("retryFailed")}</p> : null}
    </aside> : null}
    <footer className={conversationStyles["message-actions"]} data-ui-message-actions={rowId}>
    {text === undefined ? null : <MessageCopyAction rowId={rowId} text={text} successMessage={copyFeedback === "question" ? false : t("copiedReply")} />}
    {children}
    {onEdit === undefined ? null : <button ref={editButtonRef} type="button" data-ui-edit-question aria-label={t("editQuestion")} title={t("editQuestion")} onClick={onEdit}><Pencil size={14} aria-hidden="true" /></button>}
    {!incomplete ? retryAction : null}
    {date === undefined || !Number.isFinite(date.getTime()) ? null : <time dateTime={date.toISOString()}
      title={date.toLocaleString(i18n.language)} aria-label={date.toLocaleString(i18n.language)}>{date.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit", hour12: false })}</time>}
    {modelId === undefined || active ? null : <span className={conversationStyles["message-model"]} data-ui-response-model>{modelId}</span>}
    {error === undefined || incomplete ? null : <span role="alert">{t("retryFailed")}</span>}
  </footer></>;
}
