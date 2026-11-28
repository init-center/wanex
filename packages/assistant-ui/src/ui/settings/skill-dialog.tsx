import type { SkillDetail, SkillSummary } from "@wanex/assistant/skills";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { Check, Copy, Download, Pencil, Trash2 } from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { SettingsConfirmation } from "./confirmation.js";
import { downloadSkillMarkdown } from "./memory-portability.js";
import { canEditSkillInline, type useSkills } from "./use-skills.js";
import styles from "./skills.module.css";
import actions from "../primitives/styles.module.css";
import shared from "../shared/styles.module.css";

export function SkillDialog({
  model,
  error,
  returnFocus,
  fallbackFocus,
  confirmation,
  onClose,
  onRemove,
  onEdit,
}: {
  readonly model: ReturnType<typeof useSkills>;
  readonly error: string | undefined;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly fallbackFocus: RefObject<HTMLButtonElement | null>;
  readonly confirmation: ReactNode;
  readonly onClose: () => void;
  readonly onRemove: (skill: SkillSummary, opener: HTMLElement | null) => void;
  readonly onEdit?: (skill: SkillDetail, opener: HTMLElement | null) => void;
}) {
  const { t } = useAppTranslation("settings");
  const cancel = useRef<HTMLButtonElement>(null),
    confirmationReturn = useRef<HTMLElement | null>(null);
  const copy = useRef<HTMLButtonElement>(null);
  const [copyState, setCopyState] = useState<"copied" | "failed">();
  const [exported, setExported] = useState(false);
  useLayoutEffect(() => {
    if (copyState === "failed" && document.activeElement === copy.current)
      copy.current?.scrollIntoView({ block: "nearest" });
  }, [copyState]);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const value = model.preview ?? model.detail;
  const remember = () => {
    confirmationReturn.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };
  const footerError =
    !model.conflict && !model.removing
      ? (error ?? (copyState === "failed" ? t("skillCopyFailed") : undefined))
      : undefined;
  return (
    <EditorDialog
      title={model.preview ? t("skillPreview") : (model.selected?.name ?? t("skills"))}
      closeLabel={t("close")}
      busy={model.busy}
      onClose={onClose}
      initialFocus={cancel}
      returnFocus={() =>
        returnFocus.current?.isConnected && !returnFocus.current.matches(":disabled")
          ? returnFocus.current
          : fallbackFocus.current
      }
    >
      <div className={styles.frame} data-ui-skill-dialog>
        <div className={styles.body}>
          {value ? (
            <>
              {model.preview ? <h3>{value.name}</h3> : null}
              {value.description ? <p className={styles.muted}>{value.description}</p> : null}

              <section className={styles.instructions}>
                <h3>{t("skillInstructions")}</h3>
                <pre className={styles.code}>{value.instructions}</pre>
              </section>
              <Disclosure className={styles.files}>
                <DisclosureTrigger>
                  {t("skillFiles")} · {value.files.length}
                </DisclosureTrigger>
                <pre className={styles.code}>{value.files.join("\n")}</pre>
              </Disclosure>
              {model.detail && !model.preview ? (
                <section>
                  <h3>{t("skillPath")}</h3>
                  <div className={styles.pathLine}>
                    <code className={styles.path}>{model.detail.path}</code>
                    <button
                      ref={copy}
                      type="button"
                      className={shared["icon-button"]}
                      data-ui-icon-button
                      data-ui-skill-copy
                      aria-label={t(copyState === "copied" ? "pathCopied" : "copyPath")}
                      disabled={model.busy}
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(model.detail!.path)
                          .then(() => {
                            if (live.current) setCopyState("copied");
                          })
                          .catch(() => {
                            if (live.current) setCopyState("failed");
                          });
                      }}
                    >
                      {copyState === "copied" ? <Check size={16} /> : <Copy size={16} />}
                    </button>
                  </div>
                </section>
              ) : null}
            </>
          ) : model.busy ? (
            <p className={styles.muted} role="status">
              {t("skillsLoading")}
            </p>
          ) : null}
          <span className={shared["sr-only"]} role="status">
            {copyState === "copied"
              ? t("pathCopied")
              : copyState === "failed"
                ? t("skillCopyFailed")
                : exported
                  ? t("skillExported")
                  : ""}
          </span>
        </div>
        <footer className={styles.footer}>
          {footerError ? (
            <div className={styles.feedback} role="alert">
              <p>{footerError}</p>
              {model.error === "detail" || model.needsConflictRead ? (
                <button
                  type="button"
                  className={actions.button}
                  disabled={model.busy}
                  data-ui-skill-detail-retry
                  onClick={() =>
                    void (model.needsConflictRead ? model.readConflict() : model.readDetail())
                  }
                >
                  {t("retry")}
                </button>
              ) : null}
            </div>
          ) : null}
          <button
            ref={cancel}
            type="button"
            className={actions.button}
            data-variant="quiet"
            disabled={model.busy}
            onClick={onClose}
          >
            {t(model.preview ? "cancel" : "close")}
          </button>
          {model.preview ? (
            <button
              type="button"
              className={actions.button}
              data-primary="true"
              data-ui-skill-import
              disabled={model.busy || model.needsConflictRead}
              onClick={() => {
                remember();
                void model.save();
              }}
            >
              <Download size={16} />
              {t("importConfirm")}
            </button>
          ) : model.detail ? (
            <>
              <button
                type="button"
                className={actions.button}
                data-variant="quiet"
                data-ui-skill-export
                disabled={model.busy}
                onClick={() => {
                  downloadSkillMarkdown(model.detail!);
                  setExported(true);
                }}
              >
                <Download size={16} />
                {t("skillExport")}
              </button>
              {model.detail.scope === "personal" ? (
                <>
                  {canEditSkillInline(model.detail) && onEdit ? (
                    <button
                      type="button"
                      className={actions.button}
                      data-ui-skill-edit
                      disabled={model.busy}
                      onClick={(event) => onEdit(model.detail!, event.currentTarget)}
                    >
                      <Pencil size={16} />
                      {t("skillEdit")}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={actions.button}
                    data-variant="danger"
                    data-ui-skill-remove
                    disabled={model.busy}
                    onClick={(event) => onRemove(model.detail!, event.currentTarget)}
                  >
                    <Trash2 size={16} />
                    {t("skillRemove")}
                  </button>
                </>
              ) : null}
            </>
          ) : null}
        </footer>
      </div>
      {model.conflict ? (
        <SettingsConfirmation
          title={t("skillImportConflict")}
          description={t("replaceSkillHint")}
          confirmLabel={t("replaceSkill")}
          cancelLabel={t("cancel")}
          busy={model.busy}
          isBusy={model.isBusy}
          returnFocus={confirmationReturn}
          fallbackFocus={cancel}
          qa="skill-replace"
          error={error}
          onCancel={model.cancelConflict}
          onConfirm={() => void model.save(model.conflict!.revision)}
        />
      ) : null}
      {confirmation}
    </EditorDialog>
  );
}
