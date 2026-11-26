import { useState, type ReactNode } from "react";
import type { ForkSessionWorkspaceFoldersMode, WorkspaceFolderReadModel } from "@wanex/assistant";
import { Info } from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import buttons from "../primitives/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./fork.module.css";

export function ForkConversationDialog({
  folders,
  effectsPossible,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  readonly folders: readonly WorkspaceFolderReadModel[];
  readonly effectsPossible: boolean;
  readonly busy: boolean;
  readonly error?: string;
  readonly onConfirm: (mode: ForkSessionWorkspaceFoldersMode) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const { t: controlsT } = useAppTranslation("controls");
  const hasWritableFolder = folders.some((folder) => folder.access === "read_write");
  const [folderMode, setFolderMode] = useState<ForkSessionWorkspaceFoldersMode>(
    folders.length > 0 ? "read" : "none",
  );

  const options: readonly {
    readonly value: ForkSessionWorkspaceFoldersMode;
    readonly title: string;
    readonly detail: string;
  }[] = hasWritableFolder
    ? [
        { value: "read", title: t("branchFoldersRead"), detail: t("branchFoldersReadDetail") },
        { value: "same", title: t("branchFoldersSame"), detail: t("branchFoldersSameDetail") },
        { value: "none", title: t("branchFoldersNone"), detail: t("branchFoldersNoneDetail") },
      ]
    : [
        { value: "read", title: t("branchFoldersRead"), detail: t("branchFoldersReadDetail") },
        { value: "none", title: t("branchFoldersNone"), detail: t("branchFoldersNoneDetail") },
      ];

  return (
    <EditorDialog
      title={t("branchDialogTitle")}
      closeLabel={controlsT("cancel")}
      busy={busy}
      onClose={onClose}
    >
      <div className={styles.dialogBody} data-ui-fork-dialog>
        <p className={styles.dialogLead}>{t("branchDialogDescription")}</p>
        {effectsPossible ? (
          <div className={styles.effectsNotice} role="note" data-ui-fork-effects-notice>
            <Info size={16} aria-hidden="true" />
            <span>{t("branchEffectsNotice")}</span>
          </div>
        ) : null}
        {folders.length > 0 ? (
          <fieldset className={styles.folderGroup} data-ui-fork-folder-mode>
            <legend className={styles.folderLegend}>
              {t("branchFoldersHeading", { count: folders.length })}
            </legend>
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={folderMode === option.value}
                className={styles.folderOption}
                data-ui-fork-folder-option={option.value}
                disabled={busy}
                onClick={() => setFolderMode(option.value)}
              >
                <span className={styles.folderRadio} aria-hidden="true" />
                <span className={styles.folderOptionText}>
                  <span className={styles.folderOptionTitle}>{option.title}</span>
                  <span className={styles.folderOptionDetail}>{option.detail}</span>
                </span>
              </button>
            ))}
          </fieldset>
        ) : null}
        {error ? (
          <p className={styles.dialogError} role="alert">
            {error}
          </p>
        ) : null}
        <div className={styles.dialogActions}>
          <button
            type="button"
            className={buttons["button"]}
            data-variant="secondary"
            disabled={busy}
            onClick={onClose}
          >
            {controlsT("cancel")}
          </button>
          <button
            type="button"
            className={buttons["button"]}
            data-variant="primary"
            data-ui-fork-confirm
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={() => onConfirm(folders.length > 0 ? folderMode : "none")}
          >
            {busy ? t("branchCreating") : t("branchCreateAction")}
          </button>
        </div>
      </div>
    </EditorDialog>
  );
}
