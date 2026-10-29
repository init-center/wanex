import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { CircleAlert, X } from "../icons/index.js";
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
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const returnFocus = useRef<HTMLElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const currentlyOpen = useRef(open);
  useLayoutEffect(() => { currentlyOpen.current = open; }, [open]);
  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => { if (!next && !busy) onCancel(); }}>
      <AlertDialog.Portal container={usePortalContainer()}>
        <AlertDialog.Overlay className={styles.overlay} />
        <AlertDialog.Content ref={content} className={styles.dialog} inert={!open}
          onOpenAutoFocus={() => { returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
          onCloseAutoFocus={(event) => {
            // This controlled dialog has no Radix Trigger. Restore its actual
            // opener, unless another interaction already moved focus during exit.
            event.preventDefault();
            const target = returnFocus.current;
            if (currentlyOpen.current || (document.activeElement !== document.body && !content.current?.contains(document.activeElement))) return;
            if (target?.isConnected && !target.matches(":disabled") && !target.closest("[inert], [hidden]")) target.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={(event) => { event.stopPropagation(); if (busy) event.preventDefault(); }}
          {...(qa === undefined ? {} : { "data-ui-confirm-dialog": qa })}>
          {showClose ? (
            <AlertDialog.Cancel className={styles.dialogClose} aria-label={closeLabel ?? cancelLabel ?? t("cancel")} disabled={busy}>
              <X size={16} />
            </AlertDialog.Cancel>
          ) : null}
          <AlertDialog.Title className={styles.dialogTitle}>{title}</AlertDialog.Title>
          {acknowledgement === undefined ? (
            <AlertDialog.Description className={styles.dialogDescription}>{description}</AlertDialog.Description>
          ) : (
            <div className={styles.dialogWarning}>
              <CircleAlert size={18} aria-hidden="true" />
              <AlertDialog.Description className={styles.dialogDescription}>{description}</AlertDialog.Description>
            </div>
          )}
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
          <div className={styles.dialogActions}>
            <AlertDialog.Cancel className={styles.button} data-variant="quiet" disabled={busy}>
              {cancelLabel ?? t("cancel")}
            </AlertDialog.Cancel>
            <AlertDialog.Action
              className={styles.button}
              data-variant={tone === "danger" ? "danger" : "primary"}
              disabled={busy || (acknowledgement !== undefined && !acknowledgement.checked)}
              {...(qa === undefined ? {} : { "data-ui-confirm-action": qa })}
              onClick={(event) => { event.preventDefault(); onConfirm(); }}
            >
              {confirmLabel}
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
