import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ConversationOperationReadModel, AnswerConversationUserInputRequest } from "@wanex/assistant";
type ConversationUserInput = NonNullable<ConversationOperationReadModel["userInputs"]>[number];
type UserInputAnswer = AnswerConversationUserInputRequest["response"]["answers"][number];
import type { DispatchAction } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ChevronDown, ChevronUp, Square } from "../icons/index.js";
import styles from "./user-input.module.css";
import shared from "../shared/styles.module.css";

type Drafts = Map<string, { readonly text: string; readonly target?: string; readonly admissionKey?: string }>;
interface Draft { readonly answers: readonly UserInputAnswer[]; readonly index: number; readonly collapsed: boolean }
function readDraft(drafts: Drafts, key: string): Draft {
  try {
    const value = JSON.parse(drafts.get(key)?.text ?? "null") as Draft | null;
    if (value && Array.isArray(value.answers) && Number.isInteger(value.index) && typeof value.collapsed === "boolean") return value;
  } catch { /* A damaged display draft never changes the durable request. */ }
  return { answers: [], index: 0, collapsed: false };
}

export function UserInputCard({ request, sessionId, dispatch, drafts, onStop }: {
  readonly request: ConversationUserInput;
  readonly sessionId: string;
  readonly dispatch: DispatchAction;
  readonly drafts: Drafts;
  readonly onStop: () => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const key = `user-input:${sessionId}:${request.requestId}`;
  const [draft, setDraft] = useState(() => readDraft(drafts, key));
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const index = Math.max(0, Math.min(draft.index, request.questions.length - 1));
  const question = request.questions[index]!;
  const answer = draft.answers.find(item => item.questionId === question.id);
  const complete = (questionId: string): boolean => draft.answers.some(item => item.questionId === questionId && (item.optionId !== undefined || !!item.text?.trim()));
  const allAnswered = request.questions.every(item => complete(item.id));
  useEffect(() => {
    const node = heading.current;
    const active = document.activeElement;
    // Move focus with this interaction, without interrupting someone reading elsewhere.
    if (node && (active === document.body || node.closest("[data-ui-composer-dock]")?.contains(active) || node.closest("form")?.contains(active))) {
      node.focus({ preventScroll: true });
    }
  }, [question.id, draft.collapsed]);
  function update(next: Draft): void { drafts.set(key, { text: JSON.stringify(next) }); setDraft(next); }
  function change(value: Partial<UserInputAnswer>): void {
    update({ ...draft, answers: [...draft.answers.filter(item => item.questionId !== question.id), { ...answer, questionId: question.id, ...value }] });
  }
  async function send(skip = false): Promise<void> {
    if (submitting.current || (!skip && !allAnswered)) return;
    submitting.current = true; setBusy(true); setFailed(false);
    try {
      const accepted = await dispatch({ type: "answer-conversation-question", input: {
        sessionId, requestId: request.requestId, response: { status: skip ? "skipped" : "answered",
          answers: skip ? [] : request.questions.map(question => {
            const value = draft.answers.find(item => item.questionId === question.id)!;
            return { questionId: question.id, ...(value.optionId === undefined ? {} : { optionId: value.optionId }),
              ...(value.text?.trim() ? { text: value.text.trim() } : {}) };
          }) },
      } });
      if (accepted) drafts.delete(key);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally { submitting.current = false; setBusy(false); }
  }
  if (draft.collapsed) return <div className={styles.collapsed} data-ui-user-input-collapsed>
    <button type="button" onClick={() => update({ ...draft, collapsed: false })}>{t("waitingAnswer")}<ChevronUp size={14} /></button>
    <button type="button" onClick={onStop} aria-label={t("questionStop")} title={t("questionStop")}><Square size={13} /></button>
  </div>;
  return <form className={styles.card} data-ui-user-input={request.requestId} aria-labelledby={`${id}-question`} aria-busy={busy}
    onSubmit={event => { event.preventDefault(); if (index < request.questions.length - 1 && complete(question.id)) update({ ...draft, index: index + 1 }); else void send(); }}>
    <div className={styles.heading}>
      <h2 ref={heading} id={`${id}-question`} tabIndex={-1}>{question.question}</h2>
      <button className={shared["icon-button"]} type="button" disabled={busy} onClick={() => update({ ...draft, collapsed: true })} aria-label={t("questionCollapse")} title={t("questionCollapse")}><ChevronDown size={16} /></button>
    </div>
    {question.options.length ? <fieldset className={styles.options} disabled={busy}>
      <legend className={shared["sr-only"]}>{question.question}</legend>
      {question.options.map(option => <label key={option.id} className={styles.option}>
        <input type="radio" name={`${id}-${question.id}`} value={option.id} checked={answer?.optionId === option.id} onChange={() => change({ optionId: option.id })} />
        <span><span>{option.label}</span>{option.description ? <small>{option.description}</small> : null}</span>
      </label>)}
    </fieldset> : null}
    <textarea data-ui-field data-ui-question-text aria-label={t("questionFreeText")} placeholder={t("questionFreeText")} maxLength={4000}
      value={answer?.text ?? ""} disabled={busy} rows={2} onChange={event => change({ text: event.target.value })}
      onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229 && (event.metaKey || event.ctrlKey)) { event.preventDefault(); if (allAnswered) void send(); } }} />
    {failed ? <p className={styles.error} role="alert">{t("questionSendFailed")}</p> : null}
    <div className={styles.footer}>
      <button className={shared["secondary-action"]} type="button" disabled={busy} onClick={onStop}>{t("questionStop")}</button>
      {request.questions.length > 1 ? <div className={styles.steps}>
        <button type="button" disabled={busy || index === 0} onClick={() => update({ ...draft, index: index - 1 })}>{t("questionPrevious")}</button>
        <span aria-live="polite">{index + 1} / {request.questions.length}</span>
      </div> : null}
      <div className={styles.actions}>
        <button className={shared["secondary-action"]} type="button" disabled={busy} onClick={() => void send(true)}>{t("questionSkip")}</button>
        <button className={styles.submit} type="submit" disabled={busy || (index < request.questions.length - 1 ? !complete(question.id) : !allAnswered)}>
          {busy ? t("questionSending") : index < request.questions.length - 1 ? t("questionNext") : t("questionSend")}
        </button>
      </div>
    </div>
  </form>;
}
