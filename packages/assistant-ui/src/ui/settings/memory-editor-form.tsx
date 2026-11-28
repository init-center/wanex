import type { ReactNode, RefObject } from "react";
import type { MemoryRecord, MemoryScope } from "@wanex/assistant/memories";
import type { Action } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import buttons from "../primitives/styles.module.css";
import styles from "./assistants.module.css";
import memoryStyles from "./memory.module.css";

export interface MemoryEditDraft {
  readonly id: string;
  readonly revision: number | null;
  readonly text: string;
}

export function MemoryEditorForm({
  scope,
  editing,
  reviewing,
  conflictRecord,
  target,
  busy,
  issue,
  editorInput,
  onChangeEditing,
  onChangeReviewing,
  onClearConflict,
  onMutate,
  onCancel,
}: {
  readonly scope: MemoryScope;
  readonly editing: MemoryEditDraft | undefined;
  readonly reviewing: MemoryRecord | undefined;
  readonly conflictRecord: MemoryRecord | null | undefined;
  readonly target: MemoryRecord | undefined;
  readonly busy: boolean;
  readonly issue: ReactNode;
  readonly editorInput: RefObject<HTMLTextAreaElement | null>;
  readonly onChangeEditing: (next: MemoryEditDraft) => void;
  readonly onChangeReviewing: (next: MemoryRecord) => void;
  readonly onClearConflict: () => void;
  readonly onMutate: (
    action: Extract<Action, { type: "configure-memory" | "save-memory" | "decide-memory" }>,
  ) => Promise<void>;
  readonly onCancel: () => void;
}): ReactNode {
  const { t } = useAppTranslation("memories");
  const text = editing?.text ?? reviewing?.text ?? "";

  return (
    <form
      className={memoryStyles.editor}
      data-ui-memory-editor
      onSubmit={(event) => {
        event.preventDefault();
        if (editing && editing.text.trim() && editing.text.length <= 2000 && !conflictRecord) {
          void onMutate({
            type: "save-memory",
            input: {
              scope,
              id: editing.id,
              expectedRevision: editing.revision,
              text: editing.text,
              state: "saved",
            },
          });
        } else if (
          reviewing &&
          reviewing.text.trim() &&
          reviewing.text.length <= 2000 &&
          (!reviewing.replaces || target?.revision === reviewing.replaces.revision)
        ) {
          void onMutate({
            type: "decide-memory",
            input: {
              scope,
              id: reviewing.id,
              expectedRevision: reviewing.revision,
              decision: reviewing.replaces ? "replace" : "confirm",
              text: reviewing.text,
              ...(reviewing.replaces === undefined ? {} : { replacement: reviewing.replaces }),
            },
          });
        }
      }}
    >
      {editing && conflictRecord?.id === editing.id ? (
        <section className={memoryStyles.comparison}>
          <h3>{t("current")}</h3>
          <p>{conflictRecord.text}</p>
          <button
            type="button"
            className={buttons.button}
            disabled={busy || conflictRecord.state !== "saved"}
            onClick={() => {
              onChangeEditing({ ...editing, revision: conflictRecord.revision });
              onClearConflict();
            }}
          >
            {t("reviewLatest")}
          </button>
        </section>
      ) : null}
      {reviewing?.replaces ? (
        <section className={memoryStyles.comparison}>
          <h3>{t("current")}</h3>
          <p>{target?.text ?? t("recordGone")}</p>
          {target?.revision !== reviewing.replaces.revision ? (
            <>
              <p>{t("replacementChanged")}</p>
              {target ? (
                <button
                  type="button"
                  className={buttons.button}
                  disabled={busy}
                  onClick={() =>
                    onChangeReviewing({
                      ...reviewing,
                      replaces: { id: target.id, revision: target.revision },
                    })
                  }
                >
                  {t("reviewLatest")}
                </button>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}
      <label className={styles.field}>
        <span>{t(reviewing ? "proposed" : "text")}</span>
        <textarea
          ref={editorInput}
          data-ui-field
          rows={5}
          maxLength={2000}
          value={text}
          disabled={busy}
          onChange={(event) =>
            editing
              ? onChangeEditing({ ...editing, text: event.target.value })
              : reviewing && onChangeReviewing({ ...reviewing, text: event.target.value })
          }
        />
      </label>
      {text.length > 2000 ? <p role="alert">{t("tooLong")}</p> : null}
      {reviewing?.supportingSource ? (
        <blockquote className={memoryStyles.quote}>
          {reviewing.supportingSource.excerpt}
        </blockquote>
      ) : null}
      {reviewing?.source ? (
        <blockquote className={memoryStyles.quote}>{reviewing.source.excerpt}</blockquote>
      ) : null}
      <footer className={memoryStyles.footer}>
        {issue}
        <button
          type="button"
          className={buttons.button}
          data-variant="quiet"
          disabled={busy}
          onClick={onCancel}
        >
          {t("cancel")}
        </button>
        <button
          type="submit"
          className={buttons.button}
          data-variant="primary"
          disabled={
            busy ||
            !text.trim() ||
            text.length > 2000 ||
            conflictRecord !== undefined ||
            (reviewing?.replaces !== undefined &&
              target?.revision !== reviewing.replaces.revision)
          }
        >
          {t(busy ? "saving" : reviewing?.replaces ? "replace" : reviewing ? "confirm" : "save")}
        </button>
      </footer>
    </form>
  );
}
