import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Ellipsis, Pencil, History, Trash2, FileText } from "../icons/index.js";
import {
  isMemoryPage,
  isMemoryMutation,
  type MemoryRecord,
  type MemoryScope,
  type MemoryPage,
} from "@wanex/assistant/memories";
import type { Action } from "../../application/model.js";
import type { DispatchActionResult } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Switch } from "../primitives/switch.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { Menu, MenuTrigger, MenuContent, MenuItem } from "../primitives/menu.js";
import { Segmented } from "../primitives/segmented.js";
import { SettingsConfirmation } from "./confirmation.js";
import type { SettingsNavigationGuard } from "./assistants.js";
import buttons from "../primitives/styles.module.css";
import styles from "./assistants.module.css";
import memoryStyles from "./memory.module.css";
import { useListPresenceMotion } from "../primitives/use-list-presence-motion.js";

export function MemoryPanel(props: Parameters<typeof ScopedMemoryPanel>[0]): ReactNode {
  return <ScopedMemoryPanel key={JSON.stringify([props.scope.kind, props.scope.id])} {...props}/>;
}

function ScopedMemoryPanel({
  scope,
  dispatch,
  navigationGuard,
  sourceMessageId,
  initialText,
  onBusyChange,
  editorOnly = false,
}: {
  readonly scope: MemoryScope;
  readonly dispatch: DispatchActionResult;
  readonly navigationGuard?: SettingsNavigationGuard;
  readonly sourceMessageId?: string;
  readonly initialText?: string;
  readonly onBusyChange?: (busy: boolean) => void;
  readonly editorOnly?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("memories");
  const [page, setPage] = useState<MemoryPage>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"unavailable" | "saveFailed" | "conflict">();
  const [filter, setFilter] = useState<"saved" | "candidate">("saved");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(30);
  const [editing, setEditing] = useState<{
    id: string;
    revision: number | null;
    text: string;
    sourceMessageId?: string;
  } | undefined>(() => sourceMessageId === undefined ? undefined : {
    id: `mem_${crypto.randomUUID()}`, revision: null, text: initialText ?? "", sourceMessageId,
  });
  const [forgetting, setForgetting] = useState<MemoryRecord>();
  const [reviewing, setReviewing] = useState<MemoryRecord>();
  const [conflictRecord, setConflictRecord] = useState<MemoryRecord | null>();
  const [detail, setDetail] = useState<{ record: MemoryRecord; kind: "source" | "history"; records?: readonly MemoryRecord[]; failed?: boolean }>();
  const detailEpoch = useRef(0);
  const [adding, setAdding] = useState(() => ({ id: `mem_${crypto.randomUUID()}`, text: "" }));
  const addInput = useRef<HTMLTextAreaElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const rowControls = useRef(new Map<string, HTMLButtonElement>());
  const moreControls = useRef(new Map<string, HTMLButtonElement>());
  const collection = useRef<HTMLElement>(null);
  const editorReturn = useRef<HTMLElement | null>(null);
  const editorInput = useRef<HTMLTextAreaElement>(null);
  const leaveFocus = useRef<HTMLElement | null>(null);
  const nextFocus = useRef<HTMLElement | null>(null);
  const actionFocus = useRef<HTMLElement | null>(null);
  const [leave, setLeave] = useState<{ run: () => void }>();
  const [status, setStatus] = useState<"savedStatus" | "forgottenStatus">();
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  useLayoutEffect(() => {
    const target = actionFocus.current;
    if (busy || !target?.isConnected || target.matches(":disabled") || target.closest("[inert], [hidden]")) return;
    if (document.activeElement === document.body) target.focus({ preventScroll: true });
    actionFocus.current = null;
  }, [busy]);
  const live = useRef(true),
    locked = useRef(false),
    dirty = useRef(false);
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const baseline = useRef("");
  dirty.current =
    adding.text.trim().length > 0 ||
    (editing !== undefined && editing.text !== baseline.current) ||
    (reviewing !== undefined &&
      reviewing.text !==
        (page?.records.find((record) => record.id === reviewing.id)?.text ?? reviewing.text));
  async function load(): Promise<void> {
    setLoading(true);
    setError(undefined);
    try {
      const result = await dispatchRef.current({ type: "read-memories", input: { scope } });
      if (!live.current) return;
      if (
        result?.ok &&
        result.output?.kind === "web.memory" &&
        isMemoryPage(result.output.result) &&
        result.output.result.scope.kind === scope.kind &&
        result.output.result.scope.id === scope.id
      )
        setPage(result.output.result);
      else setError("unavailable");
    } catch {
      if (live.current) setError("unavailable");
    } finally {
      if (live.current) setLoading(false);
    }
  }
  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
      detailEpoch.current++;
    };
  }, [scope.kind, scope.id]);
  useEffect(() => {
    if (!navigationGuard) return;
    const guard = (next: () => void) => {
      if (locked.current) return;
      if (dirty.current) requestLeave(next);
      else next();
    };
    navigationGuard.current = guard;
    return () => {
      if (navigationGuard.current === guard) navigationGuard.current = undefined;
    };
  }, [navigationGuard]);
  function guard(next: () => void): void {
    if (locked.current) return;
    if (dirty.current) requestLeave(next);
    else next();
  }
  function requestLeave(next: () => void): void {
    leaveFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLeave({ run: next });
  }
  function edit(record?: MemoryRecord): void {
    setReviewing(undefined);
    setDetail(undefined);
    const text = record?.text ?? "";
    baseline.current = text;
    setEditing({
      id: record?.id ?? `mem_${crypto.randomUUID()}`,
      revision: record?.revision ?? null,
      text,
      ...(sourceMessageId === undefined ? {} : { sourceMessageId }),
    });
    setError(undefined);
    setConflictRecord(undefined);
    setStatus(undefined);
  }
  async function mutate(action: Extract<Action, { type: "configure-memory" | "save-memory" | "decide-memory" }>): Promise<void> {
    if (locked.current) return;
    locked.current = true;
    actionFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    try {
      const response = await dispatchRef.current(action);
      if (!live.current) return;
      if (
        !response?.ok ||
        response.output?.kind !== "web.memory" ||
        !isMemoryMutation(response.output.result)
      ) {
        setError("saveFailed");
        return;
      }
      const result = response.output.result;
      if (
        result.kind === "assistant.memory.conflict" ||
        result.kind === "assistant.memory-settings.conflict"
      ) {
        setForgetting(undefined);
        setConflictRecord(result.kind === "assistant.memory.conflict" ? result.current : undefined);
        if (result.kind === "assistant.memory.conflict" && result.current)
          setPage((current) =>
            current === undefined
              ? undefined
              : {
                  ...current,
                  records: [
                    result.current!,
                    ...current.records.filter((record) => record.id !== result.current!.id),
                  ],
                },
          );
        setError("conflict");
        return;
      }
      if (result.kind === "assistant.memory-settings.saved") {
        setPage((current) =>
          current === undefined ? undefined : { ...current, settings: result.settings },
        );
        return;
      }
      if (result.record.scope.kind !== scope.kind || result.record.scope.id !== scope.id ||
        (!("input" in action) || !("id" in action.input) || (result.record.id !== action.input.id &&
          !(action.type === "decide-memory" && action.input.decision === "replace" && result.record.id === action.input.replacement?.id)))) {
        setError("saveFailed");
        return;
      }
      setPage((current) =>
        current === undefined
          ? undefined
          : {
              ...current,
              records: [
                result.record,
                ...current.records.filter(
                  (record) => record.id !== result.record.id && record.id !== reviewing?.id,
                ),
              ],
            },
      );
      if (action.type === "save-memory" && action.input.id === adding.id)
        setAdding({ id: `mem_${crypto.randomUUID()}`, text: "" });
      if (action.type === "decide-memory") {
        const other = records.find(record => record.id !== action.input.id);
        const target = (other ? moreControls.current.get(other.id) : undefined) ?? collection.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? addInput.current;
        if (reviewing) editorReturn.current = target;
        else actionFocus.current = target;
      }
      if (forgetting && nextFocus.current) returnFocus.current = nextFocus.current;
      setEditing(undefined);
      setReviewing(undefined);
      setForgetting(undefined);
      setStatus(result.record.state === "forgotten" ? "forgottenStatus" : "savedStatus");
      dirty.current = false;
      // A replacement also settles its candidate; reread this bounded collection once.
      if (action.type === "decide-memory" && action.input.decision === "replace") await load();
    } catch {
      if (live.current) setError("saveFailed");
    } finally {
      locked.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function readHistory(record: MemoryRecord): Promise<void> {
    const epoch = ++detailEpoch.current;
    setDetail({ record, kind: "history" });
    try {
      const result = await dispatchRef.current({ type: "read-memories", input: { scope, recordId: record.id } });
      if (!live.current || detailEpoch.current !== epoch) return;
      if (result?.ok && result.output?.kind === "web.memory" && isMemoryPage(result.output.result) &&
        result.output.result.scope.kind === scope.kind && result.output.result.scope.id === scope.id &&
        result.output.result.history.every(revision => revision.id === record.id))
        setDetail({ record, kind: "history", records: result.output.result.history });
      else setDetail({ record, kind: "history", failed: true });
    } catch {
      if (live.current && detailEpoch.current === epoch) setDetail({ record, kind: "history", failed: true });
    }
  }
  const records = (page?.records ?? []).filter(
    (record) =>
      record.state === filter &&
      (!query || record.text.toLocaleLowerCase().includes(query.toLocaleLowerCase())),
  );
  const target =
    reviewing?.replaces === undefined
      ? undefined
      : page?.records.find(
          (record) => record.id === reviewing.replaces!.id && record.state === "saved",
        );
  const list = useListPresenceMotion(records.slice(0, limit), JSON.stringify([filter, query, limit]), record => record.id);
  const listBusy = busy && !editing && !reviewing && !forgetting;
  const closeEditor = () => guard(() => { setEditing(undefined); setReviewing(undefined); setConflictRecord(undefined); setError(undefined); });
  const issue = error ? <div className={styles.error} role="alert" data-ui-memory-error>
    {t(error)}
    {error === "unavailable" || (error === "conflict" && !conflictRecord) ? <button type="button" className={buttons.button} disabled={busy} onClick={() => void load()}>{t("reload")}</button> : null}
  </div> : null;
  const editor = editing || reviewing ? <form className={memoryStyles.editor} data-ui-memory-editor onSubmit={event => {
    event.preventDefault();
    if (editing && editing.text.trim() && editing.text.length <= 2000 && !conflictRecord)
      void mutate({ type: "save-memory", input: { scope, id: editing.id, expectedRevision: editing.revision, text: editing.text, state: "saved",
        ...(editing.sourceMessageId === undefined ? {} : { sourceMessageId: editing.sourceMessageId }) } });
    else if (reviewing && reviewing.text.trim() && reviewing.text.length <= 2000 &&
      (!reviewing.replaces || target?.revision === reviewing.replaces.revision))
      void mutate({ type: "decide-memory", input: { scope, id: reviewing.id, expectedRevision: reviewing.revision,
        decision: reviewing.replaces ? "replace" : "confirm", text: reviewing.text,
        ...(reviewing.replaces === undefined ? {} : { replacement: reviewing.replaces }) } });
  }}>
    {editing && conflictRecord?.id === editing.id ? <section className={memoryStyles.comparison}>
      <h3>{t("current")}</h3><p>{conflictRecord.text}</p>
      <button type="button" className={buttons.button} disabled={busy || conflictRecord.state !== "saved"} onClick={() => {
        setEditing({ ...editing, revision: conflictRecord.revision }); setConflictRecord(undefined); setError(undefined);
      }}>{t("reviewLatest")}</button>
    </section> : null}
    {reviewing?.replaces ? <section className={memoryStyles.comparison}><h3>{t("current")}</h3><p>{target?.text ?? t("recordGone")}</p>
      {target?.revision !== reviewing.replaces.revision ? <>
        <p>{t("replacementChanged")}</p>
        {target ? <button type="button" className={buttons.button} disabled={busy} onClick={() => setReviewing({ ...reviewing, replaces: { id: target.id, revision: target.revision } })}>{t("reviewLatest")}</button> : null}
      </> : null}
    </section> : null}
    <label className={styles.field}><span>{t(reviewing ? "proposed" : "text")}</span>
      <textarea ref={editorInput} data-ui-field rows={5} maxLength={2000} value={editing?.text ?? reviewing?.text ?? ""} disabled={busy}
        onChange={event => editing ? setEditing({ ...editing, text: event.target.value }) : reviewing && setReviewing({ ...reviewing, text: event.target.value })}/>
    </label>
    {(editing?.text ?? reviewing?.text ?? "").length > 2000 ? <p role="alert">{t("tooLong")}</p> : null}
    {reviewing?.source ? <blockquote className={memoryStyles.quote}>{reviewing.source.excerpt}</blockquote> : null}
    <footer className={memoryStyles.footer}>
      {issue}
      <button type="button" className={buttons.button} data-variant="quiet" disabled={busy} onClick={closeEditor}>{t("cancel")}</button>
      <button type="submit" className={buttons.button} data-variant="primary" disabled={busy || !(editing?.text ?? reviewing?.text)?.trim() ||
        (editing?.text ?? reviewing?.text ?? "").length > 2000 || conflictRecord !== undefined ||
        (reviewing?.replaces !== undefined && target?.revision !== reviewing.replaces.revision)}>{t(busy ? "saving" : reviewing?.replaces ? "replace" : reviewing ? "confirm" : "save")}</button>
    </footer>
  </form> : null;
  return <section className={memoryStyles.root} data-ui-memory-scope={scope.kind} aria-busy={busy}>
    {!editorOnly || !editor ? <>
      {page?.settings && scope.kind === "assistant" ? <div className={memoryStyles.settings} data-ui-memory-preferences>
        {(["recall", "suggestions"] as const).map(key => <label key={key} className={memoryStyles.setting}>
          <span>{t(key === "recall" ? "useSaved" : "suggestions")}{key === "suggestions" ? <small>{t("suggestionsHint")}</small> : null}</span>
          <Switch checked={page.settings![key]} disabled={busy} onChange={event => void mutate({ type: "configure-memory", input: {
            assistantId: scope.id, expectedRevision: page.settings!.revision, recall: page.settings!.recall, suggestions: page.settings!.suggestions, [key]: event.target.checked,
          } })}/>
        </label>)}
      </div> : null}
      <section ref={collection} className={memoryStyles.collection}>
        <div className={memoryStyles.heading}>
          <h3>{t("contents")}</h3>
          {filter === "candidate" || page?.records.some(record => record.state === "candidate") ? <Segmented label={t("memory")} value={filter}
            options={[{ value: "saved", label: t("saved") }, { value: "candidate", label: t("pending") }]} onChange={value => { setFilter(value); setLimit(30); }}/>: null}
        </div>
        {(page?.records.length ?? 0) > 6 || query ? <input className={memoryStyles.search} data-ui-field aria-label={t("search")} placeholder={t("search")} value={query}
          onChange={event => { setQuery(event.target.value); setLimit(30); }}/> : null}
        {loading ? <p className={memoryStyles.empty} role="status">{t("loading")}</p> : null}
        {list.rows.length ? <div ref={list.root} className={memoryStyles.records} data-ui-memory-records>
          {list.rows.map(({ record, exiting }) => <article key={record.id} className={memoryStyles.record} data-ui-list-item={record.id} data-ui-list-exiting={exiting ? "" : undefined} data-ui-memory-record={record.id} data-ui-memory-exiting={exiting ? "" : undefined} inert={exiting || undefined} aria-hidden={exiting || undefined}>
            <div className={memoryStyles.copy}><p>{record.text}</p>{record.replaces ? <small>{t("replaceTitle")}</small> : null}</div>
            <div className={memoryStyles.actions}>
              {record.state === "candidate" ? <>
                <button type="button" className={buttons.button} data-size="compact" disabled={listBusy} data-ui-memory-review={record.id} onClick={event => { editorReturn.current = event.currentTarget; guard(() => { setEditing(undefined); setReviewing(record); setConflictRecord(undefined); setError(undefined); }); }}>{t("confirm")}</button>
                <button type="button" className={memoryStyles.icon} aria-label={t("ignore")} title={t("ignore")} disabled={listBusy} onClick={event => {
                  returnFocus.current = event.currentTarget;
                  void mutate({ type: "decide-memory", input: { scope, id: record.id, expectedRevision: record.revision, decision: "ignore" } });
                }}><Trash2 size={16}/></button>
              </> : <button type="button" ref={node => { if (node) rowControls.current.set(record.id, node); else rowControls.current.delete(record.id); }}
                className={memoryStyles.icon} data-ui-memory-forget={record.id} aria-label={t("forget")} title={t("forget")} disabled={listBusy}
                onClick={event => { returnFocus.current = event.currentTarget; setError(undefined); setForgetting(record); }}><Trash2 size={16}/></button>}
              <Menu><MenuTrigger disabled={listBusy}><button type="button" ref={node => { if (node) moreControls.current.set(record.id, node); else moreControls.current.delete(record.id); }} className={memoryStyles.icon} aria-label={t("actions")} data-ui-memory-more={record.id}><Ellipsis size={16}/></button></MenuTrigger>
                <MenuContent label={t("actions")} side="bottom" align="end">
                  {record.state === "saved" ? <MenuItem title={t("edit")} icon={<Pencil size={16}/>} onSelect={() => { editorReturn.current = moreControls.current.get(record.id) ?? null; guard(() => edit(record)); }}/> : null}
                  {record.source ? <MenuItem title={t("source")} icon={<FileText size={16}/>} onSelect={() => { editorReturn.current = moreControls.current.get(record.id) ?? null; detailEpoch.current++; setDetail({ record, kind: "source" }); }}/> : null}
                  <MenuItem title={t("history")} icon={<History size={16}/>} onSelect={() => { editorReturn.current = moreControls.current.get(record.id) ?? null; void readHistory(record); }}/>
                </MenuContent>
              </Menu>
            </div>
          </article>)}
        </div> : !loading && !error ? <p className={memoryStyles.empty}>{t(query ? "noResults" : filter === "saved" ? "empty" : "emptyPending")}</p> : null}
        {records.length > limit ? <button type="button" className={buttons.button} onClick={() => setLimit(limit + 30)}>{t("showMore")}</button> : null}
        {filter === "saved" ? <form className={memoryStyles.add} data-ui-memory-add onSubmit={event => {
          event.preventDefault(); if (busy || !adding.text.trim() || adding.text.length > 2000) return;
          void mutate({ type: "save-memory", input: { scope, id: adding.id, expectedRevision: null, text: adding.text, state: "saved" } });
        }}><textarea ref={addInput} data-ui-field rows={1} maxLength={2000} aria-label={t("add")} placeholder={t("addPlaceholder")} value={adding.text} disabled={busy || loading}
          onChange={event => { setAdding({ ...adding, text: event.target.value }); setError(undefined); }}/>
          <button className={buttons.button} disabled={busy || loading || !adding.text.trim() || adding.text.length > 2000}>{t("addAction")}</button>
        </form> : null}
      </section>
      {!editing && !reviewing && !forgetting ? issue : null}
    </> : null}
    {editorOnly ? editor : editor ? <EditorDialog title={t(reviewing?.replaces ? "replaceTitle" : reviewing ? "confirm" : editing?.revision === null ? "add" : "edit")}
      closeLabel={t("close")} busy={busy} onClose={closeEditor} returnFocus={editorReturn}>{editor}</EditorDialog> : null}
    {forgetting ? <SettingsConfirmation qa="memory-forget" title={t("forgetTitle")} description={<><span className={memoryStyles.forgottenExcerpt}>{forgetting.text.length > 120 ? `${forgetting.text.slice(0, 120)}…` : forgetting.text}</span>{t("forgetHint")}</>}
      confirmLabel={t("forget")} cancelLabel={t("cancel")} busy={busy} isBusy={() => locked.current} returnFocus={returnFocus} fallbackFocus={addInput}
      error={error ? t(error) : undefined} onConfirm={() => {
        const index = records.findIndex(record => record.id === forgetting.id);
        nextFocus.current = rowControls.current.get(records[index + 1]?.id ?? records[index - 1]?.id ?? "") ?? addInput.current;
        void mutate({ type: "save-memory", input: { scope, id: forgetting.id, expectedRevision: forgetting.revision, text: "", state: "forgotten" } });
      }} onCancel={() => { setForgetting(undefined); setError(undefined); }}/>: null}
    {detail ? <EditorDialog title={t(detail.kind)} closeLabel={t("close")} busy={false} returnFocus={editorReturn} onClose={() => { detailEpoch.current++; setDetail(undefined); }}>
      {detail.kind === "source" ? <div className={memoryStyles.details}><small>{t("sourceMessage")}</small><blockquote className={memoryStyles.quote}>{detail.record.source?.excerpt}</blockquote>{detail.record.source?.truncated ? <p>{t("truncated")}</p> : null}</div>
        : detail.failed ? <div className={styles.error} role="alert">{t("unavailable")} <button className={buttons.button} onClick={() => void readHistory(detail.record)}>{t("retry")}</button></div>
        : detail.records === undefined ? <p role="status">{t("loading")}</p>
        : <div className={memoryStyles.details}>{detail.records.length ? detail.records.map(revision => <section key={revision.revision} className={memoryStyles.comparison}><h3>{t("revision", { revision: revision.revision })}</h3><p>{revision.text}</p></section>) : <p>{t("noHistory")}</p>}</div>}
    </EditorDialog> : null}
    <span className={memoryStyles.status} role="status">{status ? t(status) : ""}</span>
    {leave ? <SettingsConfirmation qa="memory-discard" busy={false} isBusy={() => false} returnFocus={leaveFocus} fallbackFocus={editorInput}
      title={t("discardTitle")} description={t("discardHint")} confirmLabel={t("discard")} cancelLabel={t("keepEditing")} onConfirm={() => {
      const next = leave.run; setLeave(undefined); dirty.current = false; setAdding({ id: `mem_${crypto.randomUUID()}`, text: "" }); next();
    }} onCancel={() => setLeave(undefined)}/> : null}
  </section>;
}

export function MemoryDialog({ open = true, returnFocus, scope, dispatch, onClose, sourceMessageId, initialText }: {
  readonly open?: boolean;
  readonly returnFocus?: RefObject<HTMLButtonElement | null>;
  readonly scope: MemoryScope;
  readonly dispatch: DispatchActionResult;
  readonly onClose: () => void;
  readonly sourceMessageId?: string;
  readonly initialText?: string;
}): ReactNode {
  const { t } = useAppTranslation("memories");
  const [busy, setBusy] = useState(false);
  const guard = useRef<SettingsNavigationGuard["current"]>(undefined);
  const close = () => { if (guard.current) guard.current(onClose); else onClose(); };
  if (!open) return null;
  return <EditorDialog title={t(scope.kind === "assistant" ? "memory" : scope.kind === "project" ? "projectKnowledge" : "groupMemory")}
    closeLabel={t("close")} busy={busy} onClose={close} {...(returnFocus ? { returnFocus } : {})}>
    <MemoryPanel scope={scope} dispatch={dispatch} onBusyChange={setBusy} navigationGuard={guard}
      editorOnly={sourceMessageId !== undefined}
      {...(sourceMessageId === undefined ? {} : { sourceMessageId })}
      {...(initialText === undefined ? {} : { initialText })}/>
  </EditorDialog>;
}
