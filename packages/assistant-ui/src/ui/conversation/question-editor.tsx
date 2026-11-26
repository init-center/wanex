import { isSendKey } from "../shared/renderer-preferences.js";
import conversationStyles from "./styles.module.css";
import actions from "../primitives/styles.module.css";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ConversationHistoryRow } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { requestKey } from "../shared/request-key.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { MessageCopyAction } from "./content.js";

type EditSource = NonNullable<ConversationHistoryRow["editSource"]> & {
  readonly expectedHistoryRevision: string;
};

export function QuestionEditor({ sendKey, text, source, sessionId, disabled, dispatch, onCancel, onSent, onBranchAndSend, attachments, value, onDraftChange, stale = false, onRefresh, effectsPossible = false }: {
  readonly sendKey?: "enter" | "mod-enter" | undefined;
  readonly effectsPossible?: boolean;
  readonly value?: string;
  readonly onDraftChange?: (value: string) => void;
  readonly stale?: boolean;
  readonly onRefresh?: () => void;
  readonly attachments?: ReactNode;
  readonly text: string;
  readonly source: EditSource;
  readonly sessionId: string;
  readonly disabled: boolean;
  readonly dispatch: DispatchAction;
  readonly onCancel: () => void;
  readonly onSent: () => void;
  readonly onBranchAndSend?: (editedText: string) => Promise<boolean>;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const [localDraft, setLocalDraft] = useState(text);
  const draft = value ?? localDraft;
  const setDraft = (value: string): void => { setLocalDraft(value); onDraftChange?.(value); };
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // Keep the history identity that was shown when editing began. New snapshots
  // cannot silently widen the suffix the user agreed to replace.
  const captured = useRef(source).current;
  const input = useRef<HTMLTextAreaElement>(null);
  const inFlight = useRef(false);
  const identity = useRef<{ text: string; key: string } | undefined>(undefined);
  const composing = useRef(false);
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.setSelectionRange(text.length, text.length);
  }, []);
  async function send(): Promise<void> {
    if (inFlight.current || disabled || stale || draft.trim().length === 0 || draft.length > 65_536) return;
    inFlight.current = true;
    setPending(true);
    setFailed(false);
    if (identity.current?.text !== draft) identity.current = { text: draft, key: requestKey("edit-question") };
    try {
      const accepted = await dispatch({ type: "edit-conversation", input: {
        text: draft, sessionId, edit: captured, idempotencyKey: identity.current.key,
      } });
      if (accepted) onSent();
      else setFailed(true);
    } catch { setFailed(true); }
    finally { inFlight.current = false; setPending(false); }
  }
  async function branchAndSend(): Promise<void> {
    if (onBranchAndSend === undefined || inFlight.current || disabled || stale || draft.trim().length === 0 || draft.length > 65_536) return;
    inFlight.current = true;
    setPending(true);
    setFailed(false);
    try {
      const accepted = await onBranchAndSend(draft);
      if (accepted) onSent();
      else setFailed(true);
    } catch { setFailed(true); }
    finally { inFlight.current = false; setPending(false); }
  }
  return <form className={conversationStyles["question-editor"]} data-ui-question-editor onSubmit={event => { event.preventDefault(); void send(); }}>
    <textarea ref={input} aria-label={t("editQuestion")} value={draft} maxLength={65_536} disabled={pending}
      rows={1} onChange={event => { setDraft(event.target.value); setFailed(false); }}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
        if (event.key === "Escape" && !pending) { event.preventDefault(); onCancel(); }
        if (isSendKey(event, sendKey)) { event.preventDefault(); void send(); }
      }} />
    {attachments}
    {effectsPossible ? <p className={conversationStyles["question-edit-note"]}>{t("editConsequencesWithEffects")}</p> : null}
    {stale ? <p role="status" className={conversationStyles["question-edit-note"]}>{t("editHistoryChanged")}</p> : null}
    {failed ? <p role="alert" className={conversationStyles["question-edit-error"]}>{t("editFailed")}</p> : null}
    <div className={conversationStyles["question-edit-actions"]}>
      {stale ? <MessageCopyAction rowId={`edit:${captured.rowId}`} text={draft} /> : null}
      {stale && onRefresh !== undefined ? <button className={actions.button} data-size="compact" type="button" data-variant="quiet" disabled={pending || disabled} onClick={onRefresh}>{t("reviewEditAgain")}</button> : null}
      <button className={actions.button} data-size="compact" type="button" data-ui-cancel-question data-variant="quiet" disabled={pending} onClick={onCancel}>{t("cancelEdit")}</button>
      {onBranchAndSend === undefined ? null : (
        <button className={actions.button} data-size="compact" type="button" data-ui-branch-and-send data-variant="quiet" disabled={pending || disabled || stale || draft.trim().length === 0} onClick={() => void branchAndSend()}>{t("sendInNewBranch")}</button>
      )}
      <button className={actions.button} data-size="compact" data-primary="true" type="submit" disabled={pending || disabled || stale || draft.trim().length === 0} aria-busy={pending}>{t(pending ? "sendingEdit" : "sendEdit")}</button>
    </div>
  </form>;
}
