import formStyles from "../shared/forms.module.css";
import contextStyles from "../context/styles.module.css";
import workflowsStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { ArrowUp, MessageCircleQuestion, X } from "../icons/index.js";
import { Collapsible } from "@base-ui/react/collapsible";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import type { Snapshot } from "../../application/model.js";
import { cx } from "../cx.js";
import type { DispatchAction } from "../shared/action.js";
import { GoalJourney } from "./goal.js";
import { ConversationRichText } from "../conversation/content.js";
import { useFocusBoundary } from "../shared/focus-boundary.js";

interface WorkflowDraftContextValue {
  readonly values: Readonly<Record<string, string>>;
  readonly change: (field: string, value: string, expected?: string) => void;
}
const WorkflowDraftContext = createContext<WorkflowDraftContextValue | undefined>(undefined);

function useWorkflowDraft() {
  const context = useContext(WorkflowDraftContext);
  if (context === undefined) throw new Error("Workflow fields require their draft owner");
  return context;
}

function useWorkflowFields(prefix: string) {
  const context = useWorkflowDraft();
  return (field: string, initial = "") => ({
    value: context.values[`${prefix}.${field}`] ?? initial,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      context.change(`${prefix}.${field}`, event.currentTarget.value),
  });
}

export type ConversationPanelKind = "goal" | "aside";
export function ConversationActionPanel({
  kind,
  snapshot,
  busy,
  dispatch,
  onClose,
  draft,
  changeDraft,
  narrow,
  embedded = false,
  returnFocus,
  onAdopt,
  onSetGoal,
  onConfigureGoal,
}: {
  readonly kind: ConversationPanelKind;
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly onClose: () => void;
  readonly draft: Readonly<Record<string, string>>;
  readonly changeDraft: (field: string, value: string, expected?: string) => void;
  readonly narrow: boolean;
  readonly embedded?: boolean;
  readonly returnFocus: React.RefObject<HTMLElement | null>;
  readonly onAdopt: (text: string) => void;
  readonly onSetGoal?: () => void;
  readonly onConfigureGoal?: () => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  const panel = useRef<HTMLElement>(null);
  const boundary = useFocusBoundary({
    active: narrow,
    containerRef: panel,
    returnFocusRef: returnFocus,
    initialFocusSelector: "textarea, [data-ui-close-action]",
  });
  useLayoutEffect(() => {
    if (!narrow)
      panel.current?.querySelector<HTMLElement>("textarea, [data-ui-close-action]")?.focus();
  }, [kind, narrow]);
  return (
    <WorkflowDraftContext.Provider value={{ values: draft, change: changeDraft }}>
      {narrow ? (
        <button
          type="button"
          tabIndex={-1}
          className={contextStyles["context-panel-backdrop"]}
          aria-label={t("closePanel")}
          onClick={onClose}
        />
      ) : null}
      <aside
        data-ui-context-panel
        ref={panel}
        className={cx(contextStyles["context-panel"], workflowsStyles.panel)}
        role={narrow ? "dialog" : "complementary"}
        aria-modal={narrow || undefined}
        aria-label={t(kind === "goal" ? "goal" : "askAside")}
        data-ui-conversation-action-panel={kind}
        data-ui-embedded={embedded || undefined}
        onKeyDown={(event) => {
          boundary.handleKeyDown(event);
          if (event.key === "Escape" && !event.defaultPrevented) {
            event.preventDefault();
            onClose();
          }
        }}
      >
        {!embedded ? <div className={contextStyles["context-panel-header"]}>
          <h2>{t(kind === "goal" ? "goal" : "askAside")}</h2>
          <button
            type="button"
            className={sharedStyles["icon-button"]}
            data-ui-icon-button
            data-ui-close-action
            onClick={onClose}
            aria-label={t("closePanel")}
            title={t("closePanel")}
          >
            <X size={17} />
          </button>
        </div> : null}
        {kind === "goal" ? (
          <GoalJourney
            snapshot={snapshot}
            busy={busy}
            dispatch={dispatch}
            {...(onSetGoal ? { onSetGoal } : {})}
            {...(onConfigureGoal ? { onConfigureGoal } : {})}
          />
        ) : (
          <SideQueryJourney key={`${snapshot.sideQuery.queryId ?? "idle"}:${snapshot.sideQuery.state}`} snapshot={snapshot} busy={busy} dispatch={dispatch} onAdopt={onAdopt} />
        )}
      </aside>
    </WorkflowDraftContext.Provider>
  );
}

export function SideQueryJourney({
  snapshot,
  busy,
  dispatch,
  onAdopt,
  compact = false,
  presented = true,
}: JourneyProps & { readonly onAdopt?: (text: string) => void; readonly compact?: boolean; readonly presented?: boolean }): ReactNode {
  const { t } = useAppTranslation("workflows");
  const query = snapshot.sideQuery;
  const field = useWorkflowFields("aside");
  const draft = useWorkflowDraft();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const locked = useRef(false);
  const active = useRef(true);
  const textarea = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useLayoutEffect(() => {
    if (compact && presented && query.state === "idle") textarea.current?.focus({ preventScroll: true });
  }, [compact, presented, query.state]);
  const disabled = busy || pending || !presented;
  async function act(action: Parameters<DispatchAction>[0]): Promise<boolean> {
    if (locked.current || busy || !presented) return false;
    locked.current = true; setPending(true); setFailed(false);
    let accepted = false;
    try { accepted = await dispatch(action); }
    catch { /* Unconfirmed actions keep their current query and draft. */ }
    if (!accepted) {
      locked.current = false;
      if (active.current) { setPending(false); setFailed(true); }
    }
    return accepted;
  }
  async function dismiss(): Promise<void> {
    if (query.queryId === undefined) return;
    const question = draft.values["aside.question"] ?? "";
    if (await act({ type: "dismiss-side-query", input: { queryId: query.queryId } })) {
      draft.change("aside.question", "", question);
    }
  }
  function start(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!snapshot.view.sideQueryCanStart) return;
    void act({
      type: "start-side-query",
      input: { question: requiredText(new FormData(event.currentTarget), "question") },
    });
  }
  if (query.state === "idle") {
    return (
      <form className={compact ? workflowsStyles["aside-form"] : formStyles["form"]} onSubmit={start} data-ui-side-query-form aria-busy={disabled}>
        <label>
          <span className={compact ? sharedStyles["sr-only"] : undefined}>{t("question")}</span>
          <textarea
            ref={textarea}
            data-ui-field
            name="question"
            rows={1}
            placeholder={compact ? t("question") : undefined}
            {...field("question")}
            required
            maxLength={16384}
          />
        </label>
        <button type="submit" aria-label={t("askAside")} disabled={!snapshot.view.sideQueryCanStart || disabled || !(draft.values["aside.question"] ?? "").trim()}>
          {compact ? <ArrowUp size={16}/> : t("askAside")}
        </button>
        {failed ? <p className={workflowsStyles["aside-error"]} role="alert">{t("asideActionFailed")}</p> : null}
      </form>
    );
  }
  if (query.queryId === undefined) return null;
  return (
    <article
      className={workflowsStyles["workflow-card"]}
      data-ui-side-query={query.queryId}
      data-ui-side-query-state={query.state}
      aria-busy={disabled}
    >
      <header>
        <div>
          <h3 className={compact ? workflowsStyles["aside-question"] : undefined} data-ui-side-query-question>{query.question}</h3>
        </div>
      </header>
      {query.state === "running" ? <p>{t("thinking")}</p> : null}
      {query.state === "succeeded" ? (
        <div data-ui-side-query-answer>
          <ConversationRichText source={query.answerText ?? ""} compact={compact} />
        </div>
      ) : null}
      {query.state === "failed" ? (
        <p className={workflowsStyles["aside-error"]} role="alert">{t("asideFailed")}</p>
      ) : null}
      {failed ? <p className={workflowsStyles["aside-error"]} role="alert">{t("asideActionFailed")}</p> : null}
      {query.state === "running" ? (
        <button
          type="button"
          data-ui-action="cancel-side-query"
          disabled={disabled}
          onClick={() =>
            void act({ type: "cancel-side-query", input: { queryId: query.queryId! } })
          }
        >
          {t("cancel")}
        </button>
      ) : (
        <div className={sharedStyles["inline-actions"]} data-ui-inline-actions>
          <button
            type="button"
            className={workflowsStyles["text-action"]}
            data-ui-action="adopt-side-query"
            disabled={
              disabled || snapshot.conversation.state === "recovery_required" || !query.answerText
            }
            onClick={() => onAdopt?.(`${query.question}\n\n${query.answerText}`)}
          >
            {t("bringIntoConversation")}
          </button>
          <button
            type="button"
            data-ui-action="dismiss-side-query"
            disabled={disabled}
            onClick={() => void dismiss()}
          >
            {t("askAnother")}
          </button>
        </div>
      )}
    </article>
  );
}

interface JourneyProps {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
}

function requiredText(data: FormData, field: string): string {
  const value = optionalText(data, field);
  if (value === undefined) throw new Error(`${field} is required`);
  return value;
}

function optionalText(data: FormData, field: string): string | undefined {
  const value = data.get(field);
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length === 0 ? undefined : normalized;
}

/** This local card uses the same isolated query and guarded draft owners as the panel. */
export function DockedSideQuery({ open, snapshot, busy, dispatch, draft, changeDraft, onClose, onAdopt }: JourneyProps & {
  readonly open: boolean;
  readonly draft: Readonly<Record<string, string>>;
  readonly changeDraft: WorkflowDraftContextValue["change"];
  readonly onClose: () => void;
  readonly onAdopt: (text: string) => void;
}) {
  const { t } = useAppTranslation("workflows");
  return <WorkflowDraftContext.Provider value={{ values: draft, change: changeDraft }}>
    <Collapsible.Root open={open} className={workflowsStyles["aside-owner"]}>
    <Collapsible.Panel className={workflowsStyles["aside"]} render={<aside/>} inert={!open} aria-hidden={!open || undefined} data-ui-conversation-action-panel="aside" aria-label={t("askAside")}
      onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
      <header><MessageCircleQuestion size={16} aria-hidden="true"/><span>{t("askAside")}</span><button type="button" onClick={onClose} aria-label={t("closePanel")}><X size={14}/></button></header>
      <div className={workflowsStyles["aside-body"]} data-empty={snapshot.sideQuery.state === "idle" || undefined}>
        <SideQueryJourney key={`${snapshot.sideQuery.queryId ?? "idle"}:${snapshot.sideQuery.state}`} snapshot={snapshot} busy={busy} dispatch={dispatch} compact presented={open} onAdopt={onAdopt}/>
      </div>
    </Collapsible.Panel>
    </Collapsible.Root>
  </WorkflowDraftContext.Provider>;
}
