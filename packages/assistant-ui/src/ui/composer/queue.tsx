import { useAppTranslation } from "../../i18n/provider.js";
import { useState, type ReactNode } from "react";
import { Check, CornerUpLeft, ListEnd, Pencil, Trash2, X } from "../icons/index.js";
import type { QueuedMessageReadModel } from "@wanex/assistant";
import type { DispatchAction } from "../shared/action.js";
import { IconButton } from "../shared/icon-button.js";
import styles from "./queue.module.css";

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
  if (items.length === 0) return null;
  return (
    <ol
      className={styles.queue}
      aria-label={t("queuedMessages")}
      data-ui-conversation-queue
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
  async function mutate(action: "edit" | "remove" | "steer"): Promise<void> {
    if (busy) return;
    setBusy(true);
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
      if (ok) setEditor(undefined);
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className={styles.item} data-ui-queued-message={item.operationId}>
      <ListEnd size={16} aria-hidden="true" />
      <div className={styles.content}>
        {editor === undefined ? (
          <span className={styles.text}>{item.text || t("attachment")}</span>
        ) : (
          <textarea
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
            <IconButton
              label={t("guideResponse")}
              qa="guide-queued-message"
              disabled={busy || !item.canSteer || operationId === undefined}
              onClick={() => void mutate("steer")}
            >
              <CornerUpLeft size={15} />
            </IconButton>
            <IconButton
              label={t("editQueuedMessage")}
              qa="edit-queued-message"
              disabled={busy || !item.mutable}
              onClick={() =>
                setEditor({ text: item.text, revision: item.revision })
              }
            >
              <Pencil size={15} />
            </IconButton>
            <IconButton
              label={t("deleteQueuedMessage")}
              qa="delete-queued-message"
              disabled={busy || !item.mutable}
              onClick={() => void mutate("remove")}
            >
              <Trash2 size={15} />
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
              onClick={() => setEditor(undefined)}
            >
              <X size={15} />
            </IconButton>
          </>
        )}
      </div>
    </li>
  );
}
