import { useAppTranslation } from "../../i18n/provider.js";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, CornerDownRight, Pencil, X } from "../icons/index.js";
import type { QueuedMessageReadModel } from "@wanex/assistant";
import type { DispatchAction } from "../shared/action.js";
import { IconButton } from "../shared/icon-button.js";
import styles from "./queue.module.css";
import primitives from "../primitives/styles.module.css";

export function ConversationQueue({
  items,
  operationId,
  dispatch,
}: {
  readonly items: readonly QueuedMessageReadModel[];
  readonly operationId?: string;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const container = useRef<HTMLDivElement>(null);
  const previous = useRef(items);
  const focus = useRef<{ item: QueuedMessageReadModel; action: string | undefined; dock: Element | null } | undefined>(undefined);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = items;
    const owned = focus.current;
    if (!owned || items.some(item => item.sessionId === owned.item.sessionId && item.operationId === owned.item.operationId)) return;
    focus.current = undefined;
    // A removed focused row yields to its neighbour, or to the composer when
    // the queue is empty. Never reclaim focus moved elsewhere or across sessions.
    if (document.activeElement !== document.body || items.some(item => item.sessionId !== owned.item.sessionId)) return;
    const index = before.findIndex(item => item.sessionId === owned.item.sessionId && item.operationId === owned.item.operationId);
    const rows = container.current?.querySelectorAll<HTMLElement>("[data-ui-queued-message]");
    const next = rows?.[Math.min(Math.max(0, index), rows.length - 1)];
    const target = (owned.action ? next?.querySelector<HTMLButtonElement>(`button[data-ui-action="${owned.action}"]:not(:disabled)`) : undefined)
      ?? next?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?? owned.dock?.querySelector<HTMLTextAreaElement>("[data-ui-composer] textarea:not(:disabled)");
    if (target?.isConnected && !target.closest("[hidden], [inert]")) target.focus({ preventScroll: true });
  }, [items]);
  if (items.length === 0) return null;
  return (
    <div ref={container} className={styles.queue} data-ui-conversation-queue
      onFocusCapture={event => {
        const row = event.target.closest<HTMLElement>("[data-ui-queued-message]");
        const item = items.find(item => item.operationId === row?.dataset.uiQueuedMessage);
        if (item) focus.current = { item, action: event.target.closest<HTMLElement>("[data-ui-action]")?.dataset.uiAction, dock: container.current?.closest("[data-ui-composer-dock]") ?? null };
      }}
      onBlurCapture={event => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) focus.current = undefined;
      }}>
    <div className={styles.heading} aria-hidden="true">{t("queuedMessagesCount", { count: items.length })}</div>
    <ol
      className={styles.items}
      aria-label={t("queuedMessages")}
    >
      {items.map((item) => (
        <QueueItem
          key={`${item.sessionId}:${item.operationId}`}
          item={item}
          {...(operationId === undefined ? {} : { operationId })}
          dispatch={dispatch}
        />
      ))}
    </ol>
    </div>
  );
}

function QueueItem({
  item,
  operationId,
  dispatch,
}: {
  readonly item: QueuedMessageReadModel;
  readonly operationId?: string;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const [editor, setEditor] = useState<{ text: string; revision: number }>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const editorInput = useRef<HTMLTextAreaElement>(null);
  const focusIntent = useRef<"editor" | "edit" | undefined>(undefined);
  const owner = useRef({ active: false, pending: false });
  useLayoutEffect(() => {
    const current = { active: true, pending: false };
    owner.current = current;
    return () => { current.active = false; };
  }, []);
  useLayoutEffect(() => {
    if (focusIntent.current === "editor" && editor) {
      editorInput.current?.focus(); focusIntent.current = undefined;
    } else if (focusIntent.current === "edit" && !editor && !busy) {
      row.current?.querySelector<HTMLButtonElement>('[data-ui-action="edit-queued-message"]')?.focus({ preventScroll: true });
      focusIntent.current = undefined;
    }
  }, [editor !== undefined, busy]);
  function cancel(): void {
    if (owner.current.pending) return;
    focusIntent.current = "edit";
    setEditor(undefined); setFailed(false);
  }
  async function mutate(action: "edit" | "remove" | "steer"): Promise<void> {
    const current = owner.current;
    if (!current.active || current.pending || !item.mutable ||
      (action === "steer" && (!item.canSteer || operationId === undefined)) ||
      (action === "edit" && (!editor || editor.revision !== item.revision || (!editor.text.trim() && item.attachmentCount === 0)))) return;
    const ownedFocus = row.current?.contains(document.activeElement);
    current.pending = true;
    setBusy(true); setFailed(false);
    try {
      const ok = await dispatch({
        type: "mutate-queued-message",
        input: {
          sessionId: item.sessionId,
          itemId: item.operationId,
          expectedRevision: editor?.revision ?? item.revision,
          action,
          ...(action === "edit" ? { text: editor!.text } : {}),
          ...(action === "steer" && operationId !== undefined
            ? { operationId }
            : {}),
        },
      });
      if (!current.active) return;
      if (ok) {
        // Only return focus if the user is still working inside this row.
        if (ownedFocus && (document.activeElement === document.body || row.current?.contains(document.activeElement))) focusIntent.current = "edit";
        setEditor(undefined);
      } else setFailed(true);
    } catch {
      if (current.active) setFailed(true);
    } finally {
      current.pending = false;
      if (current.active) setBusy(false);
    }
  }
  return (
    <li ref={row} className={styles.item} data-ui-queued-message={item.operationId} data-error={failed || undefined}>
      <div className={styles.content}>
        {editor === undefined ? (
          <span className={styles.text} title={item.text}>{item.text || t("attachment")}</span>
        ) : (
          <textarea
            ref={editorInput}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); }
              else if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) { event.preventDefault(); void mutate("edit"); }
            }}
            aria-label={t("editQueuedMessage")}
            value={editor.text}
            disabled={busy || !item.mutable}
            onChange={(event) =>
              setEditor({ ...editor, text: event.target.value })
            }
          />
        )}
        {item.attachmentCount > 0 ? (
          <small>
            {t("attachmentCount", { count: item.attachmentCount })}
          </small>
        ) : null}
        {failed ? <small role="alert">{t("queueRequestFailed")}</small> : null}
        {!item.mutable ? <small role="status">{t("starting")}</small> : null}
        {editor !== undefined && editor.revision !== item.revision ? (
          <small role="alert">
            {t("queueChanged")}
          </small>
        ) : null}
      </div>
      <div className={styles.actions}>
        {editor === undefined ? (
          <>
            <button type="button" className={primitives.button} data-size="compact" data-variant="quiet"
              data-ui-action="guide-queued-message"
              disabled={busy || !item.mutable || !item.canSteer || operationId === undefined}
              onClick={() => void mutate("steer")}>
              <CornerDownRight size={14} aria-hidden="true"/>{t("guideResponse")}
            </button>
            <IconButton
              label={t("editQueuedMessage")}
              qa="edit-queued-message"
              disabled={busy || !item.mutable}
              onClick={() => { focusIntent.current = "editor"; setFailed(false); setEditor({ text: item.text, revision: item.revision }); }}
            >
              <Pencil size={15} />
            </IconButton>
            <IconButton
              label={t("deleteQueuedMessage")}
              qa="delete-queued-message"
              disabled={busy || !item.mutable}
              onClick={() => void mutate("remove")}
            >
              <X size={15} />
            </IconButton>
          </>
        ) : (
          <>
            <IconButton
              label={t("saveQueuedMessage")}
              qa="save-queued-message"
              disabled={
                busy ||
                !item.mutable ||
                editor.revision !== item.revision ||
                (editor.text.trim().length === 0 && item.attachmentCount === 0)
              }
              onClick={() => void mutate("edit")}
            >
              <Check size={15} />
            </IconButton>
            <IconButton
              label={t("cancelEditing")}
              disabled={busy}
              onClick={cancel}
            >
              <X size={15} />
            </IconButton>
          </>
        )}
      </div>
    </li>
  );
}
