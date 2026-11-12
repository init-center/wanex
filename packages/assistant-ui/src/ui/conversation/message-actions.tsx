import conversationStyles from "./styles.module.css";
import { Pencil, Play, RotateCcw, Square } from "../icons/index.js";
import { useRef, useState, type ReactNode, type Ref } from "react";
import type { ConversationViewModel } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { MessageCopyAction } from "./content.js";
import { useAppTranslation } from "../../i18n/provider.js";

export function MessageActions({ rowId, text, timestamp, conversation, dispatch, onEdit, editButtonRef, children }: {
  readonly children?: ReactNode;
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
  const canContinue = conversation?.canContinue === true;
  const canRetry = conversation?.state !== "succeeded" && (conversation?.canRegenerate || canContinue) && conversation.operationId !== undefined &&
    conversation.sessionId !== undefined && (conversation.queuedMessages?.length ?? 0) === 0 &&
    ["succeeded", "failed", "cancelled", "interrupted", "rejected"].includes(conversation.state);
  const label = t(canContinue ? "continueResponse" : conversation?.state === "succeeded" ? "regenerate" : "retry");
  const interrupted = conversation?.state === "cancelled" || conversation?.state === "interrupted";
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
  return <footer className={conversationStyles["message-actions"]} data-ui-message-actions={rowId}>
    {interrupted ? <span className={conversationStyles["stopped-run"]} role="status" data-ui-stopped-run>
      <Square size={10} fill="currentColor" aria-hidden="true" />{t(conversation.state === "cancelled" ? "stopped" : "interrupted")}
    </span> : null}
    {text === undefined ? null : <MessageCopyAction rowId={rowId} text={text} />}
    {children}
    {onEdit === undefined ? null : <button ref={editButtonRef} type="button" data-ui-edit-question aria-label={t("editQuestion")} title={t("editQuestion")} onClick={onEdit}><Pencil size={14} aria-hidden="true" /></button>}
    {canRetry ? <button type="button" aria-label={label} title={label}
      data-ui-action={canContinue ? "continue-conversation" : "regenerate-conversation"} data-ui-retry-operation={conversation?.operationId}
      disabled={pending} onClick={() => void retry()}>
      {canContinue ? <Play size={14} aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />}{interrupted || canContinue ? label : null}
    </button> : null}
    {date === undefined || !Number.isFinite(date.getTime()) ? null : <time dateTime={date.toISOString()}
      title={date.toLocaleString(i18n.language)} aria-label={date.toLocaleString(i18n.language)}>{date.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit", hour12: false })}</time>}
    {error === undefined ? null : <span role="alert">{t("retryFailed")}</span>}
  </footer>;
}
