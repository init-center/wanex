import * as Dialog from "@radix-ui/react-alert-dialog";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Plus, X } from "../icons/index.js";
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
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import { PortalContainerProvider, usePortalContainer } from "../primitives/portal.js";
import type { SettingsNavigationGuard } from "./assistants.js";
import { cx } from "../cx.js";
import buttons from "../primitives/styles.module.css";
import styles from "./assistants.module.css";
import memoryStyles from "./memory.module.css";

export function MemoryPanel({
  scope,
  dispatch,
  navigationGuard,
  sourceMessageId,
  initialText,
  onBusyChange,
}: {
  readonly scope: MemoryScope;
  readonly dispatch: DispatchActionResult;
  readonly navigationGuard?: SettingsNavigationGuard;
  readonly sourceMessageId?: string;
  readonly initialText?: string;
  readonly onBusyChange?: (busy: boolean) => void;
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
  }>();
  const [forgetting, setForgetting] = useState<MemoryRecord>();
  const [reviewing, setReviewing] = useState<MemoryRecord>();
  const [conflictRecord, setConflictRecord] = useState<MemoryRecord | null>();
  const [history, setHistory] = useState<{ id: string; records: readonly MemoryRecord[] }>();
  const [leave, setLeave] = useState<{ run: () => void }>();
  const [status, setStatus] = useState<"savedStatus" | "forgottenStatus">();
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const live = useRef(true),
    locked = useRef(false),
    dirty = useRef(false);
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const baseline = useRef("");
  dirty.current =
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
    if (sourceMessageId !== undefined) {
      setEditing({
        id: `mem_${crypto.randomUUID()}`,
        revision: null,
        text: initialText ?? "",
        sourceMessageId,
      });
      baseline.current = "";
    }
    return () => {
      live.current = false;
    };
  }, [scope.kind, scope.id]);
  useEffect(() => {
    if (!navigationGuard) return;
    const guard = (next: () => void) => {
      if (locked.current) return;
      if (dirty.current) setLeave({ run: next });
      else next();
    };
    navigationGuard.current = guard;
    return () => {
      if (navigationGuard.current === guard) navigationGuard.current = undefined;
    };
  }, [navigationGuard]);
  function guard(next: () => void): void {
    if (locked.current) return;
    if (dirty.current) setLeave({ run: next });
    else next();
  }
  function edit(record?: MemoryRecord): void {
    setReviewing(undefined);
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
  async function mutate(action: Action): Promise<void> {
    if (locked.current) return;
    locked.current = true;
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
    try {
      const result = await dispatchRef.current({
        type: "read-memories",
        input: { scope, recordId: record.id },
      });
      if (!live.current) return;
      if (result?.ok && result.output?.kind === "web.memory" && isMemoryPage(result.output.result))
        setHistory({ id: record.id, records: result.output.result.history });
      else setError("unavailable");
    } catch {
      if (live.current) setError("unavailable");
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
  const source = (record: MemoryRecord) =>
    record.source ? (
      <details className={memoryStyles.source}>
        <summary>{t("source")}</summary>
        <p>{t("sourceMessage")}</p>
        <blockquote>{record.source.excerpt}</blockquote>
        {record.source.truncated ? <p>{t("truncated")}</p> : null}
      </details>
    ) : (
      <span className={styles.hint}>{t("manual")}</span>
    );
  return (
    <section className={memoryStyles.root} data-ui-memory-scope={scope.kind} aria-busy={busy}>
      <div className={styles.heading}>
        <p className={styles.hint}>
          {t(
            scope.kind === "assistant"
              ? "scopeHintAssistant"
              : scope.kind === "project"
                ? "scopeHintProject"
                : "scopeHintGroup",
          )}
        </p>
        <button
          type="button"
          className={buttons.button}
          disabled={busy || loading}
          onClick={() => guard(() => edit())}
        >
          <Plus size={15} />
          {t("add")}
        </button>
      </div>
      <div className={memoryStyles.toolbar}>
        <input
          data-ui-field
          aria-label={t("search")}
          placeholder={t("search")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(30);
          }}
        />
        <div className={styles.tabs} role="group" aria-label={t("memory")}>
          <button
            type="button"
            className={styles.tab}
            aria-pressed={filter === "saved"}
            onClick={() => setFilter("saved")}
          >
            {t("saved")}
          </button>
          <button
            type="button"
            className={styles.tab}
            aria-pressed={filter === "candidate"}
            onClick={() => setFilter("candidate")}
          >
            {t("pending")}
          </button>
        </div>
      </div>
      {loading ? <p role="status">{t("loading")}</p> : null}
      {editing && conflictRecord?.id === editing.id ? (
        <section className={styles.notice}>
          <h3>{t("current")}</h3>
          <p>{conflictRecord.text}</p>
          <button
            type="button"
            className={buttons.button}
            disabled={busy || conflictRecord.state !== "saved"}
            onClick={() => {
              setEditing({ ...editing, revision: conflictRecord.revision });
              setConflictRecord(undefined);
              setError(undefined);
            }}
          >
            {t("reviewLatest")}
          </button>
        </section>
      ) : null}
      {editing ? (
        <form
          className={memoryStyles.editor}
          onSubmit={(event) => {
            event.preventDefault();
            if (editing.text.trim() && editing.text.length <= 2000)
              void mutate({
                type: "save-memory",
                input: {
                  scope,
                  id: editing.id,
                  expectedRevision: editing.revision,
                  text: editing.text,
                  state: "saved",
                  ...(editing.sourceMessageId === undefined
                    ? {}
                    : { sourceMessageId: editing.sourceMessageId }),
                },
              });
          }}
        >
          <label className={styles.field}>
            <span>{t("text")}</span>
            <textarea
              data-ui-field
              rows={4}
              maxLength={2000}
              value={editing.text}
              disabled={busy}
              onChange={(event) => setEditing({ ...editing, text: event.target.value })}
            />
          </label>
          {editing.text.length > 2000 ? <p role="alert">{t("tooLong")}</p> : null}
          <div className={styles.footer}>
            <button
              type="button"
              className={buttons.button}
              data-variant="quiet"
              disabled={busy}
              onClick={() => guard(() => setEditing(undefined))}
            >
              {t("cancel")}
            </button>
            <button
              type="submit"
              className={buttons.button}
              data-variant="primary"
              disabled={busy || !editing.text.trim() || editing.text.length > 2000}
            >
              {t(busy ? "saving" : "save")}
            </button>
          </div>
        </form>
      ) : null}
      <div className={memoryStyles.records}>
        {records.slice(0, limit).map((record) => (
          <article
            key={record.id}
            className={memoryStyles.record}
            data-ui-memory-record={record.id}
          >
            <p>{record.text}</p>
            {record.replaces ? <p className={styles.hint}>{t("replaceTitle")}</p> : null}
            <div className={memoryStyles.actions}>
              {source(record)}
              {record.state === "candidate" ? (
                <>
                  <button
                    type="button"
                    className={buttons.button}
                    disabled={busy || editing !== undefined}
                    onClick={() =>
                      guard(() => {
                        setEditing(undefined);
                        setReviewing(record);
                      })
                    }
                  >
                    {t("confirm")}
                  </button>
                  <button
                    type="button"
                    className={buttons.button}
                    data-variant="quiet"
                    disabled={busy || editing !== undefined}
                    onClick={() =>
                      void mutate({
                        type: "decide-memory",
                        input: {
                          scope,
                          id: record.id,
                          expectedRevision: record.revision,
                          decision: "ignore",
                        },
                      })
                    }
                  >
                    {t("ignore")}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={buttons.button}
                    data-variant="quiet"
                    disabled={busy || editing !== undefined}
                    onClick={() => guard(() => edit(record))}
                  >
                    {t("edit")}
                  </button>
                  <button
                    type="button"
                    className={buttons.button}
                    data-variant="quiet"
                    disabled={busy || editing !== undefined}
                    onClick={() => setForgetting(record)}
                  >
                    {t("forget")}
                  </button>
                  <button
                    type="button"
                    className={buttons.button}
                    data-variant="quiet"
                    disabled={busy || editing !== undefined}
                    onClick={() => void readHistory(record)}
                  >
                    {t("history")}
                  </button>
                </>
              )}
            </div>
            {history?.id === record.id ? (
              <details open className={memoryStyles.source}>
                <summary>{t("history")}</summary>
                {history.records.map((revision) => (
                  <div key={revision.revision}>
                    <small>{t("revision", { revision: revision.revision })}</small>
                    <p>{revision.text}</p>
                  </div>
                ))}
              </details>
            ) : null}
          </article>
        ))}
      </div>
      {!loading && !records.length ? (
        <p className={styles.hint}>{t(filter === "saved" ? "empty" : "emptyPending")}</p>
      ) : null}
      {records.length > limit ? (
        <button type="button" className={buttons.button} onClick={() => setLimit(limit + 30)}>
          {t("showMore")}
        </button>
      ) : null}
      {page?.settings && scope.kind === "assistant" ? (
        <details className={memoryStyles.settings}>
          <summary>{t("settings")}</summary>
          {(["recall", "suggestions"] as const).map((key) => (
            <label key={key}>
              <span>
                {t(key === "recall" ? "useSaved" : "suggestions")}
                {key === "suggestions" ? <small>{t("suggestionsHint")}</small> : null}
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={page.settings![key]}
                disabled={busy}
                onChange={(event) =>
                  void mutate({
                    type: "configure-memory",
                    input: {
                      assistantId: scope.id,
                      expectedRevision: page.settings!.revision,
                      recall: page.settings!.recall,
                      suggestions: page.settings!.suggestions,
                      [key]: event.target.checked,
                    },
                  })
                }
              />
            </label>
          ))}
        </details>
      ) : null}
      {error ? (
        <div className={styles.error} role="alert">
          {t(error)}{" "}
          <button
            type="button"
            className={buttons.button}
            disabled={busy}
            onClick={() => void load()}
          >
            {t("reload")}
          </button>
        </div>
      ) : null}
      <p className={styles.hint} role="status">
        {status ? t(status) : ""}
      </p>
      {forgetting ? (
        <ConfirmDialog
          open
          title={t("forgetTitle")}
          description={t("forgetHint")}
          confirmLabel={t("forget")}
          cancelLabel={t("cancel")}
          busy={busy}
          onConfirm={() =>
            void mutate({
              type: "save-memory",
              input: {
                scope,
                id: forgetting.id,
                expectedRevision: forgetting.revision,
                text: "",
                state: "forgotten",
              },
            })
          }
          onCancel={() => setForgetting(undefined)}
        />
      ) : null}
      {reviewing ? (
        <section className={styles.notice} role="region" aria-label={t("replaceTitle")}>
          <h3>{t(reviewing.replaces ? "replaceTitle" : "confirm")}</h3>
          {reviewing.replaces ? (
            <>
              <h4>{t("current")}</h4>
              <p>{target?.text ?? t("recordGone")}</p>
            </>
          ) : null}
          <label className={styles.field}>
            <span>{t("proposed")}</span>
            <textarea
              data-ui-field
              rows={4}
              maxLength={2000}
              value={reviewing.text}
              disabled={busy}
              onChange={(event) => setReviewing({ ...reviewing, text: event.target.value })}
            />
          </label>
          {source(reviewing)}
          <div className={memoryStyles.actions}>
            <button
              className={buttons.button}
              disabled={busy}
              type="button"
              onClick={() => guard(() => setReviewing(undefined))}
            >
              {t("cancel")}
            </button>
            <button
              className={buttons.button}
              data-variant="primary"
              type="button"
              disabled={
                busy ||
                !reviewing.text.trim() ||
                (reviewing.replaces !== undefined &&
                  target?.revision !== reviewing.replaces.revision)
              }
              onClick={() =>
                void mutate({
                  type: "decide-memory",
                  input: {
                    scope,
                    id: reviewing.id,
                    expectedRevision: reviewing.revision,
                    decision: reviewing.replaces ? "replace" : "confirm",
                    text: reviewing.text,
                    ...(reviewing.replaces === undefined
                      ? {}
                      : { replacement: reviewing.replaces }),
                  },
                })
              }
            >
              {t(reviewing.replaces ? "replace" : "confirm")}
            </button>
          </div>
          {reviewing.replaces && target?.revision !== reviewing.replaces.revision ? (
            <div>
              <p>{t("replacementChanged")}</p>
              {target ? (
                <button
                  type="button"
                  className={buttons.button}
                  disabled={busy}
                  onClick={() =>
                    setReviewing({
                      ...reviewing,
                      replaces: { id: target.id, revision: target.revision },
                    })
                  }
                >
                  {t("reviewLatest")}
                </button>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
      {leave ? (
        <ConfirmDialog
          open
          title={t("discardTitle")}
          description={t("discardHint")}
          confirmLabel={t("discard")}
          cancelLabel={t("keepEditing")}
          onConfirm={() => {
            const next = leave.run;
            setLeave(undefined);
            dirty.current = false;
            next();
          }}
          onCancel={() => setLeave(undefined)}
        />
      ) : null}
    </section>
  );
}

export function MemoryDialog({
  open = true,
  returnFocus,
  scope,
  dispatch,
  onClose,
  sourceMessageId,
  initialText,
}: {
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
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const portal = usePortalContainer();
  const close = () => {
    if (guard.current) guard.current(onClose);
    else onClose();
  };
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal container={portal}>
        <Dialog.Overlay className={buttons.overlay} />
        <Dialog.Content
          ref={setContainer}
          className={cx(buttons.dialog, memoryStyles.dialog)}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            if (returnFocus?.current?.isConnected) {
              event.preventDefault();
              returnFocus.current.focus({ preventScroll: true });
            }
          }}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <PortalContainerProvider value={container}>
            <Dialog.Title className={buttons.dialogTitle}>
              {t(
                scope.kind === "assistant"
                  ? "memory"
                  : scope.kind === "project"
                    ? "projectKnowledge"
                    : "groupMemory",
              )}
            </Dialog.Title>
            <button
              type="button"
              className={buttons.dialogClose}
              aria-label={t("close")}
              disabled={busy}
              onClick={close}
            >
              <X size={16} />
            </button>
            <MemoryPanel
              scope={scope}
              dispatch={dispatch}
              onBusyChange={setBusy}
              navigationGuard={guard}
              {...(sourceMessageId === undefined ? {} : { sourceMessageId })}
              {...(initialText === undefined ? {} : { initialText })}
            />
          </PortalContainerProvider>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
