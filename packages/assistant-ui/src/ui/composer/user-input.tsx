import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ConversationOperationReadModel, AnswerConversationUserInputRequest } from "@wanex/assistant";
type ConversationUserInput = NonNullable<ConversationOperationReadModel["userInputs"]>[number];
type UserInputAnswer = AnswerConversationUserInputRequest["response"]["answers"][number];
import type { DispatchAction } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ChevronDown, ChevronUp, ChevronLeft, Pencil, Square } from "../icons/index.js";
import { MoonMark } from "../primitives/moon.js";
import styles from "./user-input.module.css";
import dock from "./dock-card.module.css";
import shared from "../shared/styles.module.css";

type Drafts = Map<string, { readonly text: string; readonly picks?: readonly import("@wanex/assistant/team").TeamMention[]; readonly admissionKey?: string }>;
interface Draft { readonly answers: readonly UserInputAnswer[]; readonly index: number; readonly collapsed: boolean; readonly review?: boolean }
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
  const active = useRef(true);
  const retryFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    if (!busy && failed && document.activeElement === document.body && retryFocus.current?.isConnected)
      retryFocus.current.focus({ preventScroll: true });
  }, [busy, failed]);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const index = Math.max(0, Math.min(draft.index, request.questions.length - 1));
  const question = request.questions[index]!;
  const answer = draft.answers.find(item => item.questionId === question.id);
  const complete = (questionId: string): boolean => draft.answers.some(item => item.questionId === questionId && (item.optionId !== undefined || !!item.text?.trim()));
  const allAnswered = request.questions.every(item => complete(item.id));
  const reviewing = request.questions.length > 1 && draft.review === true && allAnswered;
  useEffect(() => {
    const node = heading.current;
    const active = document.activeElement;
    // Move focus with this interaction, without interrupting someone reading elsewhere.
    if (node && (active === document.body || node.closest("[data-ui-composer-dock]")?.contains(active) || node.closest("form")?.contains(active))) {
      node.focus({ preventScroll: true });
    }
  }, [question.id, draft.collapsed, reviewing]);
  function update(next: Draft): void { drafts.set(key, { text: JSON.stringify(next) }); setDraft(next); }
  function navigate(next: Draft): void {
    setDirection(next.index < draft.index || draft.review && !next.review ? "back" : "forward");
    update(next);
  }
  function change(value: Partial<UserInputAnswer>): void {
    update({ ...draft, answers: [...draft.answers.filter(item => item.questionId !== question.id), { ...answer, questionId: question.id, ...value }] });
  }
  async function send(skip = false): Promise<void> {
    if (submitting.current || (!skip && !allAnswered)) return;
    const focused = document.activeElement;
    retryFocus.current = focused instanceof HTMLElement && focused.closest("[data-ui-user-input]")?.getAttribute("data-ui-user-input") === request.requestId ? focused : null;
    submitting.current = true; setBusy(true); setFailed(false);
    const savedDraft = drafts.get(key);
    let accepted = false;
    try {
      accepted = await dispatch({ type: "answer-conversation-question", input: {
        sessionId, requestId: request.requestId, response: { status: skip ? "skipped" : "answered",
          answers: skip ? [] : request.questions.map(question => {
            const value = draft.answers.find(item => item.questionId === question.id)!;
            return { questionId: question.id, ...(value.optionId === undefined ? {} : { optionId: value.optionId }),
              ...(value.text?.trim() ? { text: value.text.trim() } : {}) };
          }) },
      } });
      if (accepted) { if (drafts.get(key) === savedDraft) drafts.delete(key); }
      else if (active.current) setFailed(true);
    } catch {
      if (active.current) setFailed(true);
    } finally { if (!accepted) { submitting.current = false; if (active.current) setBusy(false); } }
  }
  if (draft.collapsed) return <div className={styles.collapsed} data-ui-user-input-collapsed>
    <button type="button" onClick={() => update({ ...draft, collapsed: false })}>{t("waitingAnswer")}<ChevronUp size={14} /></button>
    <button type="button" onClick={onStop} aria-label={t("questionStop")} title={t("questionStop")}><Square size={13} /></button>
  </div>;
  function advance(): void {
    if (busy) return;
    if (reviewing) void send();
    else if (index < request.questions.length - 1 && complete(question.id)) navigate({ ...draft, index: index + 1 });
    else if (request.questions.length > 1 && allAnswered) navigate({ ...draft, review: true });
    else if (allAnswered) void send();
  }
  return <form className={styles.card} data-ui-user-input={request.requestId} aria-labelledby={`${id}-question`} aria-busy={busy}
    onKeyDown={event => {
      if (busy || reviewing || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing || event.keyCode === 229 ||
          event.target instanceof Element && event.target.closest('textarea, input:not([type="radio"]), [contenteditable="true"]')) return;
      const option = /^[1-9]$/.test(event.key) ? question.options[Number(event.key) - 1] : undefined;
      if (option) { event.preventDefault(); change({ optionId: option.id }); }
    }}
    onSubmit={event => { event.preventDefault(); advance(); }}>
    <div className={styles.heading}>
      <MoonMark state="waiting" size={14}/>
      <span>{reviewing ? t("questionReview") : request.questions.length > 1 ? t("questionCount", { current: index + 1, total: request.questions.length }) : t("askUser")}</span>
      <div className={styles["heading-actions"]}>
      <button className={shared["icon-button"]} type="button" data-ui-question-back disabled={busy || !reviewing && index === 0}
        onClick={() => navigate({ ...draft, index: reviewing ? request.questions.length - 1 : index - 1, review: false })} aria-label={t("questionPrevious")} title={t("questionPrevious")}><ChevronLeft size={14}/></button>
      {!reviewing ? <button className={shared["secondary-action"]} type="button" disabled={busy} onClick={() => void send(true)}>{t("questionSkip")}</button> : null}
      <button className={shared["icon-button"]} type="button" disabled={busy} onClick={() => update({ ...draft, collapsed: true })} aria-label={t("questionCollapse")} title={t("questionCollapse")}><ChevronDown size={16} /></button>
      </div>
    </div>
    <div className={styles.stage}>
    <div className={styles.body} key={reviewing ? "review" : question.id} data-direction={direction} data-ui-question-body>
    <h2 className={dock.question} ref={heading} id={`${id}-question`} tabIndex={-1}>{reviewing ? t("questionReview") : question.question}</h2>
    {reviewing ? <ul className={styles.review} data-ui-question-review>{request.questions.map((item, itemIndex) => {
      const answer = draft.answers.find(answer => answer.questionId === item.id)!;
      const option = item.options.find(option => option.id === answer.optionId);
      return <li key={item.id}><button type="button" disabled={busy} aria-label={`${t("questionEdit")}: ${item.question}`} onClick={() => navigate({ ...draft, index: itemIndex, review: false })}>
        <span>{item.question}</span><strong>{[option?.label, answer.text?.trim()].filter(Boolean).join(" · ")}</strong><Pencil size={14} aria-hidden="true"/></button></li>;
    })}</ul> : <>
    {question.options.length ? <fieldset className={styles.options} disabled={busy}>
      <legend className={shared["sr-only"]}>{question.question}</legend>
      {question.options.map((option, optionIndex) => <label key={option.id} className={styles.option}>
        <input type="radio" name={`${id}-${question.id}`} value={option.id} checked={answer?.optionId === option.id} onChange={() => change({ optionId: option.id })} />
        <span className={styles.number} aria-hidden="true">{optionIndex + 1}</span>
        <span><span>{option.label}</span>{option.description ? <small>{option.description}</small> : null}</span>
      </label>)}
    </fieldset> : null}
    <textarea data-ui-field data-ui-question-text aria-label={t("questionFreeText")} placeholder={t("questionFreeText")} maxLength={4000}
      value={answer?.text ?? ""} disabled={busy} rows={2} onChange={event => change({ text: event.target.value })}
      onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229 && (event.metaKey || event.ctrlKey)) { event.preventDefault(); advance(); } }} />
    </>}
    </div></div>
    {failed ? <p className={styles.error} role="alert">{t("questionSendFailed")}</p> : null}
    <div className={styles.footer}>
      <button className={shared["secondary-action"]} type="button" disabled={busy} onClick={onStop}>{t("questionStop")}</button>
        <button className={styles.submit} type="submit" disabled={busy || (index < request.questions.length - 1 ? !complete(question.id) : !allAnswered)}>
          {busy ? t("questionSending") : reviewing || request.questions.length === 1 ? t("questionSend") : index < request.questions.length - 1 ? t("questionNext") : t("questionReview")}
        </button>
    </div>
  </form>;
}
