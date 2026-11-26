import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ConversationHistoryRow } from "../../application/model.js";
import type { Client, NavigationSession } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ConversationRichText } from "../conversation/content.js";
import { useFindTextHighlights } from "../conversation/find-bar.js";
import { downloadConversationMarkdown, formatConversationMarkdown } from "../conversation/export-markdown.js";
import { ArchiveRestore, Download } from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import buttons from "../primitives/styles.module.css";
import type { DispatchAction } from "../shared/action.js";
import styles from "./archived-preview.module.css";

export function ArchivedConversationPreviewDialog({
  session,
  client,
  dispatch,
  highlightSequence,
  highlightQuery,
  onClose,
  onRestored,
}: {
  readonly session: NavigationSession;
  readonly client: Client;
  readonly dispatch: DispatchAction;
  readonly highlightSequence?: number;
  readonly highlightQuery?: string;
  readonly onClose: () => void;
  readonly onRestored?: () => void;
}): ReactNode {
  const { t, i18n } = useAppTranslation("settings");
  const { t: controlsT } = useAppTranslation("controls");
  const { t: commandsT } = useAppTranslation("commands");
  const { t: conversationT } = useAppTranslation("conversation");
  const [rows, setRows] = useState<readonly ConversationHistoryRow[]>();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const active = useRef(true);
  const restoreLock = useRef(false);
  const listRef = useRef<HTMLOListElement | null>(null);

  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  useEffect(() => {
    const reader = session.navigation ? session.navigation.readConversation : client.readConversation;
    if (!reader) {
      setLoading(false);
      setLoadFailed(true);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setLoadFailed(false);
    void reader({ sessionId: session.sessionId }, { signal: controller.signal })
      .then(
        (result) => {
          if (controller.signal.aborted || !active.current) return;
          setRows(result.conversation.historyRows);
          setLoading(false);
        },
        () => {
          if (controller.signal.aborted || !active.current) return;
          setLoadFailed(true);
          setLoading(false);
        },
      );
    return () => controller.abort();
  }, [client, session.sessionId, attempt]);

  const visibleRows = (rows ?? []).filter(
    (row) => !row.superseded && row.role !== "tool" && row.presentation !== "goal_continuation",
  );
  const targetRow =
    highlightSequence === undefined
      ? undefined
      : visibleRows.find((row) => row.sequence === highlightSequence);

  useEffect(() => {
    if (loading || targetRow === undefined) return;
    const list = listRef.current;
    if (!list) return;
    const node = [...list.querySelectorAll<HTMLElement>("[data-ui-archived-row]")].find(
      (element) => element.dataset.uiArchivedRow === targetRow.id,
    );
    node?.scrollIntoView?.({ block: "center" });
  }, [loading, targetRow?.id]);

  useFindTextHighlights(
    listRef,
    loading ? "" : (highlightQuery ?? ""),
    targetRow?.id,
    `${session.sessionId}|${visibleRows.length}|${targetRow?.id ?? ""}|${highlightQuery ?? ""}`,
    {
      tokenize: true,
      restrictToActiveRow: false,
      rowAttribute: "uiArchivedRow",
    },
  );

  async function restore(): Promise<void> {
    if (restoreLock.current || session.navigation?.unavailable) return;
    restoreLock.current = true;
    setRestoring(true);
    setRestoreFailed(false);
    try {
      const accepted = await dispatch({
        type: "restore-session",
        input: { sessionId: session.sessionId, expectedRevision: session.revision },
      });
      if (!active.current) return;
      if (accepted) {
        onRestored?.();
        onClose();
      } else {
        setRestoreFailed(true);
      }
    } catch {
      if (active.current) setRestoreFailed(true);
    } finally {
      restoreLock.current = false;
      if (active.current) setRestoring(false);
    }
  }

  function exportMarkdown(): void {
    if (!visibleRows.length) return;
    const markdown = formatConversationMarkdown({
      title: session.label,
      rows: visibleRows,
      labels: {
        untitled: controlsT("newConversation"),
        user: controlsT("teamYou"),
        assistant: conversationT("assistant"),
        system: conversationT("system"),
      },
    });
    downloadConversationMarkdown(session.label, markdown);
  }

  const timeFormat = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <EditorDialog
      title={session.label}
      closeLabel={t("close")}
      busy={restoring}
      onClose={onClose}
    >
      <div className={styles.body} data-ui-archived-preview={session.sessionId}>
        <p className={styles.hint}>{t("previewReadOnlyHint")}</p>
        {loading ? (
          <p className={styles.state} role="status">{t("loadingPreview")}</p>
        ) : loadFailed ? (
          <div className={styles.body}>
            <p className={styles.error} role="alert">{t("previewFailed")}</p>
            <div>
              <button
                type="button"
                className={buttons.button}
                data-variant="quiet"
                onClick={() => setAttempt((count) => count + 1)}
              >
                {t("retry")}
              </button>
            </div>
          </div>
        ) : visibleRows.length === 0 ? (
          <p className={styles.state}>{t("previewEmpty")}</p>
        ) : (
          <ol ref={listRef} className={styles.messages}>
            {visibleRows.map((row) => {
              const roleLabel =
                row.role === "user"
                  ? controlsT("teamYou")
                  : row.role === "assistant"
                    ? conversationT("assistant")
                    : conversationT("system");
              const date = new Date(row.createdAt);
              const formattedTime = Number.isFinite(date.getTime()) ? timeFormat.format(date) : "";
              const isTarget = targetRow?.id === row.id;
              return (
                <li
                  key={row.id}
                  className={styles.message}
                  data-role={row.role}
                  data-ui-archived-row={row.id}
                  data-ui-archived-sequence={row.sequence}
                  data-ui-search-target={isTarget ? "true" : undefined}
                >
                  <div className={styles.meta}>
                    <strong>{roleLabel}</strong>
                    {formattedTime ? <time dateTime={date.toISOString()}>{formattedTime}</time> : null}
                  </div>
                  <div className={styles.content}>
                    {row.parts.map((part) => {
                      if (part.type === "text" && part.text.trim().length > 0) {
                        return <ConversationRichText key={part.key} source={part.text} />;
                      }
                      if (part.type === "resource") {
                        return (
                          <p key={part.key} className={styles.attachment}>
                            [{part.kind}] {part.label ?? part.resourceId}
                          </p>
                        );
                      }
                      return null;
                    })}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <footer className={styles.footer}>
          {restoreFailed ? (
            <p className={styles["footer-error"]} role="alert">{t("archiveRestoreFailed")}</p>
          ) : null}
          {visibleRows.length > 0 ? (
            <button
              type="button"
              className={buttons.button}
              data-variant="quiet"
              data-ui-archived-preview-export
              disabled={restoring}
              onClick={exportMarkdown}
            >
              <Download size={14} aria-hidden="true" />
              {commandsT("exportConversation")}
            </button>
          ) : null}
          <button
            type="button"
            className={buttons.button}
            data-variant="primary"
            data-ui-archived-preview-restore
            disabled={restoring || session.navigation?.unavailable}
            onClick={() => void restore()}
          >
            <ArchiveRestore size={14} aria-hidden="true" />
            {controlsT("restore")}
          </button>
        </footer>
      </div>
    </EditorDialog>
  );
}
