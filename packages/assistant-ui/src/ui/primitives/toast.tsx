import { useEffect, useRef, type ReactNode } from "react";
import { CircleCheck } from "../icons/index.js";
import styles from "./toast.module.css";

export interface StatusToastAction {
  readonly label: ReactNode;
  readonly onClick: () => void;
  readonly dataAttr?: string;
}

/** Shared Lunar floating confirmation pill with bounded auto-dismiss lifecycle. */
export function StatusToast({
  message,
  action,
  onDismiss,
  autoDismissMs = 4500,
  dataAttr = "data-ui-status-toast",
}: {
  readonly message: ReactNode;
  readonly action?: StatusToastAction;
  readonly onDismiss?: () => void;
  readonly autoDismissMs?: number;
  readonly dataAttr?: string;
}): ReactNode {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const hasDismiss = onDismiss !== undefined;

  useEffect(() => {
    if (!hasDismiss || autoDismissMs <= 0) return;
    const timer = window.setTimeout(() => onDismissRef.current?.(), autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [message, hasDismiss, autoDismissMs]);

  const toastProps: Record<string, unknown> = { [dataAttr]: "" };
  const actionProps: Record<string, unknown> = action?.dataAttr ? { [action.dataAttr]: "" } : {};

  return (
    <div className={styles.toastHost}>
      <div className={styles.toast} role="status" aria-atomic="true" {...toastProps}>
        <CircleCheck size={16} aria-hidden="true" />
        <span>{message}</span>
        {action ? (
          <button
            type="button"
            className={styles.toastAction}
            onClick={action.onClick}
            {...actionProps}
          >
            {action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}
