import { AlertDialog } from "@base-ui/react/alert-dialog";
import { X } from "../icons/index.js";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { usePortalContainer } from "./portal.js";
import styles from "./styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";

/**
 * In-product confirmation for irreversible actions. Focus starts on Cancel and
 * Escape cancels, so a stray Enter never destroys anything.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  closeLabel,
  showClose = false,
  tone = "danger",
  busy = false,
  qa,
  acknowledgement,
  error,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly closeLabel?: string;
  readonly showClose?: boolean;
  readonly tone?: "danger" | "default";
  readonly busy?: boolean;
  readonly qa?: string;
  readonly acknowledgement?: {
    readonly label: string;
    readonly checked: boolean;
    readonly onChange: (checked: boolean) => void;
  };
  readonly error?: string | undefined;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const cancelButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const currentlyOpen = useRef(open);
  useLayoutEffect(() => { currentlyOpen.current = open; }, [open]);
  return (
    <AlertDialog.Root open={open} onOpenChange={(next, details) => { if (busy) details.cancel(); else if (!next) onCancel(); }}>
      <AlertDialog.Portal container={usePortalContainer()}>
        <AlertDialog.Backdrop className={styles.overlay} />
        <AlertDialog.Popup ref={content} className={styles.dialog} inert={!open}
          initialFocus={() => {
            returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            return cancelButton.current;
          }}
          finalFocus={() => {
            const target = returnFocus.current;
            if (currentlyOpen.current || (document.activeElement !== document.body && !content.current?.contains(document.activeElement))) return false;
            return target?.isConnected && !target.matches(":disabled") && !target.closest("[inert], [hidden]") ? target : false;
          }}
          onKeyDownCapture={(event) => {
            if (event.key !== "Escape") return; event.preventDefault(); event.stopPropagation(); if (!busy) onCancel(); }}
          {...(qa === undefined ? {} : { "data-ui-confirm-dialog": qa })}>
          {showClose ? (
            <AlertDialog.Close className={styles.dialogClose} aria-label={closeLabel ?? cancelLabel ?? t("cancel")} disabled={busy}>
              <X size={16} />
            </AlertDialog.Close>
          ) : null}
          <header className={styles.dialogHeader}>
            <AlertDialog.Title className={styles.dialogTitle}>{title}</AlertDialog.Title>
          </header>
          <div className={styles.dialogBody}>
            <AlertDialog.Description className={styles.dialogDescription}>{description}</AlertDialog.Description>
          {acknowledgement === undefined ? null : (
            <label className={styles.dialogAcknowledgement} data-ui-confirm-acknowledgement={qa}>
              <input
                type="checkbox"
                checked={acknowledgement.checked}
                disabled={busy}
                onChange={(event) => acknowledgement.onChange(event.currentTarget.checked)}
              />
              <span>{acknowledgement.label}</span>
            </label>
          )}
          </div>
          {error ? <p className={styles.dialogError} role="alert">{error}</p> : null}
          <footer className={styles.dialogActions}>
            <AlertDialog.Close ref={cancelButton} className={styles.button} data-variant="quiet" disabled={busy}>
              {cancelLabel ?? t("cancel")}
            </AlertDialog.Close>
            <button type="button"
              className={styles.button}
              data-variant={tone === "danger" ? "danger" : "primary"}
              disabled={busy || (acknowledgement !== undefined && !acknowledgement.checked)}
              {...(qa === undefined ? {} : { "data-ui-confirm-action": qa })}
              onClick={(event) => { event.preventDefault(); onConfirm(); }}
            >
              {confirmLabel}
            </button>
          </footer>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
