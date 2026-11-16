import { useRef, type ReactNode, type RefObject } from "react";
import { SettingsSubdialog, Title, Description } from "./subdialog.js";
import styles from "../primitives/styles.module.css";

/** Shared settings confirmation with the same focus and pending owner as reviews. */
export function SettingsConfirmation({
  title, description, confirmLabel, cancelLabel, busy, isBusy, confirmDisabled = false,
  returnFocus, fallbackFocus, settledFocus, confirmRef, confirmData, cancelData, error, qa, onConfirm, onCancel,
}: {
  readonly title: string;
  readonly description: ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly busy: boolean;
  readonly isBusy: () => boolean;
  readonly confirmDisabled?: boolean;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly fallbackFocus: RefObject<HTMLElement | null>;
  readonly settledFocus?: RefObject<HTMLButtonElement | null>;
  readonly confirmRef?: RefObject<HTMLButtonElement | null>;
  readonly confirmData?: Readonly<Record<`data-${string}`, string>>;
  readonly cancelData?: Readonly<Record<`data-${string}`, string>>;
  readonly error?: ReactNode;
  readonly qa: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): ReactNode {
  const cancel = useRef<HTMLButtonElement>(null);
  return <SettingsSubdialog busy={busy} isBusy={isBusy} initialFocus={cancel} returnFocus={returnFocus}
    fallbackFocus={fallbackFocus} {...(settledFocus ? { settledFocus } : {})} cancel={onCancel}>
    <section className={styles.dialog} data-ui-settings-confirmation={qa}>
      <header className={styles.dialogHeader}><Title className={styles.dialogTitle}>{title}</Title></header>
      <div className={styles.dialogBody}><Description className={styles.dialogDescription}>{description}</Description></div>
      {error ? <div className={styles.dialogError} role="alert">{error}</div> : null}
      <footer className={styles.dialogActions}>
        <button ref={cancel} type="button" className={styles.button} data-variant="quiet" data-ui-settings-cancel-action={qa}
          {...cancelData} disabled={busy} onClick={onCancel}>{cancelLabel}</button>
        <button ref={confirmRef} type="button" className={styles.button} data-variant="danger" data-ui-settings-confirm-action={qa}
          {...confirmData} disabled={busy || confirmDisabled} onClick={onConfirm}>{confirmLabel}</button>
      </footer>
    </section>
  </SettingsSubdialog>;
}
