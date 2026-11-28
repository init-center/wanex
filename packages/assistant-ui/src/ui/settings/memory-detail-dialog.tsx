import type { ReactNode, RefObject } from "react";
import type { MemoryRecord } from "@wanex/assistant/memories";
import { useAppTranslation } from "../../i18n/provider.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import buttons from "../primitives/styles.module.css";
import styles from "./assistants.module.css";
import memoryStyles from "./memory.module.css";

export interface MemoryDetailState {
  readonly record: MemoryRecord;
  readonly kind: "source" | "history";
  readonly records?: readonly MemoryRecord[];
  readonly failed?: boolean;
}

export function MemoryDetailDialog({
  detail,
  returnFocus,
  onClose,
  onRetryHistory,
}: {
  readonly detail: MemoryDetailState;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onRetryHistory: (record: MemoryRecord) => void;
}): ReactNode {
  const { t } = useAppTranslation("memories");

  return (
    <EditorDialog
      title={t(detail.kind)}
      closeLabel={t("close")}
      busy={false}
      returnFocus={returnFocus}
      onClose={onClose}
    >
      {detail.kind === "source" ? (
        <div className={memoryStyles.details}>
          <small>{t("sourceMessage")}</small>
          {detail.record.supportingSource ? (
            <blockquote className={memoryStyles.quote}>
              {detail.record.supportingSource.excerpt}
            </blockquote>
          ) : null}
          <blockquote className={memoryStyles.quote}>
            {detail.record.source?.excerpt}
          </blockquote>
          {detail.record.source?.truncated || detail.record.supportingSource?.truncated ? (
            <p>{t("truncated")}</p>
          ) : null}
        </div>
      ) : detail.failed ? (
        <div className={styles.error} role="alert">
          {t("unavailable")}{" "}
          <button
            className={buttons.button}
            onClick={() => onRetryHistory(detail.record)}
          >
            {t("retry")}
          </button>
        </div>
      ) : detail.records === undefined ? (
        <p role="status">{t("loading")}</p>
      ) : (
        <div className={memoryStyles.details}>
          {detail.records.length ? (
            detail.records.map((revision) => (
              <section key={revision.revision} className={memoryStyles.comparison}>
                <h3>{t("revision", { revision: revision.revision })}</h3>
                <p>{revision.text}</p>
              </section>
            ))
          ) : (
            <p>{t("noHistory")}</p>
          )}
        </div>
      )}
    </EditorDialog>
  );
}
