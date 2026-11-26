import { failureMessage, formatCapacityDetail } from "./failure-message.js";
import conversationStyles from "./styles.module.css";
import { Download, GitBranch, LoaderCircle, Pause, Pencil, Play, RotateCcw, Square, Volume2, VolumeX } from "../icons/index.js";
import { useRef, useState, type ReactNode, type Ref } from "react";
import type { ConversationViewModel } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { MessageCopyAction } from "./content.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { messageTime } from "./message-time.js";
import { markdownToSpeechText } from "./speech.js";
import { useSpeechPlayback } from "./speech-playback.js";

type RecoveryAction = "continue-conversation" | "regenerate-conversation";

export function MessageActions({ rowId, text, timestamp, conversation, dispatch, onEdit, editButtonRef, onCompact, onFork, onExport, forkBusy = false, children, trailing, modelId, process, copyFeedback = "reply" }: {
  readonly copyFeedback?: "reply" | "question";
  readonly process?: { readonly state: string; readonly errorMessage?: string; readonly termination?: string };
  readonly children?: ReactNode;
  readonly trailing?: ReactNode;
  readonly modelId?: string;
  readonly onEdit?: () => void;
  readonly editButtonRef?: Ref<HTMLButtonElement>;
  readonly onCompact?: () => void;
  readonly onFork?: () => void;
  readonly onExport?: () => void;
  readonly forkBusy?: boolean;
  readonly rowId: string;
  readonly text?: string;
  readonly timestamp?: number;
  readonly conversation?: ConversationViewModel;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t, i18n } = useAppTranslation("conversation");
  const speech = useSpeechPlayback();
  const identity = `${conversation?.sessionId ?? ""}:${conversation?.operationId ?? rowId}`;
  const [pendingIdentity, setPendingIdentity] = useState<string>();
  const [errorIdentity, setErrorIdentity] = useState<string>();
  const inFlight = useRef<string | undefined>(undefined);
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const pending = pendingIdentity === identity;
  const error = errorIdentity === identity;
  const state = conversation?.state ?? process?.state;
  const active = state !== undefined && ["running", "queued", "waiting", "cancel_requested"].includes(state);
  const interrupted = state === "cancelled" || state === "interrupted";
  const incomplete = state !== undefined && ["failed", "interrupted", "cancelled", "rejected"].includes(state);
  const target = conversation?.operationId && conversation.sessionId && !active;
  const canContinue = !!target && incomplete && conversation.canContinue === true;
  const canRegenerate = !!target && conversation.canRegenerate;
  const queued = (conversation?.queuedMessages?.length ?? 0) > 0;
  const reason = conversation?.operation?.error?.code ?? process?.termination;
  const capacityDetail = formatCapacityDetail(conversation?.operation?.error, t);
  const canCompactCapacity = reason === "conversation_context_capacity_exceeded" && onCompact !== undefined && !queued;
  const baseDetail = queued && (canContinue || canRegenerate) ? t("recoveryQueued")
    : failureMessage(reason, t) ?? conversation?.operation?.error?.message ?? process?.errorMessage;
  const detail = capacityDetail && baseDetail ? `${baseDetail} ${capacityDetail}` : baseDetail;
  const date = timestamp !== undefined && Number.isFinite(timestamp) && timestamp >= 0
    ? new Date(timestamp) : undefined;
  async function recover(action: RecoveryAction): Promise<void> {
    if (queued || inFlight.current === identity || !(action === "continue-conversation" ? canContinue : canRegenerate)) return;
    inFlight.current = identity;
    setPendingIdentity(identity);
    setErrorIdentity(undefined);
    try {
      const accepted = await dispatch({ type: action, input: {
        operationId: conversation!.operationId!, sessionId: conversation!.sessionId!,
      } });
      if (!accepted && currentIdentity.current === identity) setErrorIdentity(identity);
    } catch { if (currentIdentity.current === identity) setErrorIdentity(identity); }
    finally {
      if (inFlight.current === identity) inFlight.current = undefined;
      setPendingIdentity(current => current === identity ? undefined : current);
    }
  }
  function actionButton(action: RecoveryAction, primary: boolean, iconOnly = false): ReactNode {
    const label = t(action === "continue-conversation" ? "continueResponse" : iconOnly ? "retry" : "regenerate");
    return <button type="button" aria-label={label} title={label}
      data-ui-action={action} data-ui-retry-operation={conversation?.operationId} data-variant={primary ? "primary" : "secondary"}
      disabled={queued || pending} aria-busy={pending || undefined} onClick={() => void recover(action)}>
      {iconOnly ? <RotateCcw size={14} aria-hidden="true" /> : label}
    </button>;
  }
  const canSpeak =
    copyFeedback === "reply" &&
    !active &&
    speech?.supported === true &&
    text !== undefined &&
    markdownToSpeechText(text).length > 0;
  const speechActiveHere = canSpeak && speech?.activeId === rowId;
  const speechStatus = speechActiveHere ? speech.status : "idle";
  return <>
    {incomplete ? <aside className={conversationStyles["incomplete-notice"]} data-ui-incomplete-reply
      data-ui-historical-reply={conversation === undefined ? true : undefined}
      data-ui-conversation-failure={conversation && (state === "failed" || state === "rejected") ? true : undefined} role={conversation ? "status" : undefined}>
      <div><b {...(interrupted ? { "data-ui-stopped-run": true } : {})}>{t(interrupted ? state === "cancelled" ? "stopped" : "interrupted" : "incompleteTitle")}</b>
        {detail ? <p>{detail}</p> : null}</div>
      {canContinue || canRegenerate || canCompactCapacity ? <div className={conversationStyles["notice-actions"]}>
        {canCompactCapacity ? (
          <button type="button" data-ui-action="compact-from-capacity" data-variant="primary" onClick={onCompact}>
            {t("compactNow")}
          </button>
        ) : null}
        {canContinue ? actionButton("continue-conversation", !canCompactCapacity) : null}
        {canRegenerate ? actionButton("regenerate-conversation", !canContinue && !canCompactCapacity) : null}
      </div> : null}
      {error ? <p role="alert">{t("retryFailed")}</p> : null}
    </aside> : null}
    <footer className={conversationStyles["message-actions"]} data-ui-message-actions={rowId}>
      {text === undefined ? null : <MessageCopyAction rowId={rowId} text={text} successMessage={copyFeedback === "question" ? false : t("copiedReply")} />}
      {canSpeak ? (
        speechActiveHere && (speechStatus === "loading" || speechStatus === "playing" || speechStatus === "paused") ? (
          <>
            {speechStatus === "loading" ? (
              <button type="button" data-ui-action="stop-speech" aria-label={t("readAloudLoading")} title={t("stopReading")} aria-busy="true" onClick={() => speech.stop()}>
                <LoaderCircle size={14} className={conversationStyles["is-running"]} aria-hidden="true" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  data-ui-action="toggle-speech-pause"
                  aria-label={t(speechStatus === "paused" ? "resumeReading" : "pauseReading")}
                  title={t(speechStatus === "paused" ? "resumeReading" : "pauseReading")}
                  onClick={() => speech.togglePause()}
                >
                  {speechStatus === "paused" ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  data-ui-action="stop-speech"
                  aria-label={t("stopReading")}
                  title={t("stopReading")}
                  onClick={() => speech.stop()}
                >
                  <Square size={12} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-ui-action="cycle-speech-speed"
                  aria-label={t("readingSpeed", { speed: speech.speed })}
                  title={t("readingSpeed", { speed: speech.speed })}
                  onClick={() => speech.cycleSpeed()}
                >
                  {speech.speed}×
                </button>
              </>
            )}
          </>
        ) : (
          <button
            type="button"
            data-ui-action="speak-reply"
            aria-label={t(speechStatus === "error" ? "readAloudFailed" : "readAloud")}
            title={t(speechStatus === "error" ? "readAloudFailed" : "readAloud")}
            onClick={() => speech.speak(rowId, text!)}
          >
            {speechStatus === "error" ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
          </button>
        )
      ) : null}
      {children}
      {onEdit === undefined ? null : <button ref={editButtonRef} type="button" data-ui-edit-question aria-label={t("editQuestion")} title={t("editQuestion")} onClick={onEdit}><Pencil size={14} aria-hidden="true" /></button>}
      {onExport === undefined ? null : <button type="button" data-ui-action="export-reply" aria-label={t("saveReplyMarkdown")} title={t("saveReplyMarkdown")} onClick={onExport}><Download size={14} aria-hidden="true" /></button>}
      {onFork === undefined ? null : <button type="button" data-ui-action="fork-session" aria-label={t("branchFromHere")} title={t("branchFromHere")} disabled={forkBusy} onClick={onFork}><GitBranch size={14} aria-hidden="true" /></button>}
      {canRegenerate ? actionButton("regenerate-conversation", false, true) : null}
      {date === undefined || !Number.isFinite(date.getTime()) ? null : <time dateTime={date.toISOString()}
        title={date.toLocaleString(i18n.language)} aria-label={date.toLocaleString(i18n.language)}>{messageTime(date, new Date(), i18n.language, t("yesterday"))}</time>}
      {modelId === undefined || active ? null : <>{date ? <span aria-hidden="true">·</span> : null}<span className={conversationStyles["message-model"]} data-ui-response-model>{modelId}</span></>}
      {trailing ? <>{date !== undefined || (modelId !== undefined && !active) ? <span aria-hidden="true">·</span> : null}{trailing}</> : null}
      {error && !incomplete ? <span role="alert">{t("retryFailed")}</span> : null}
      {speechStatus === "error" ? <span role="alert">{t("readAloudFailed")}</span> : null}
    </footer></>;
}
