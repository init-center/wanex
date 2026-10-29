import sharedStyles from "./styles.module.css";
import type { ReactNode } from "react";

export function IconButton({
  label,
  qa,
  onClick,
  disabled = false,
  children,
}: {
  readonly label: string;
  readonly qa?: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <button
      type="button"
      className={sharedStyles["icon-button"]} data-ui-icon-button
      onClick={onClick}
      disabled={disabled}
      {...(qa === undefined ? {} : { "data-ui-action": qa })}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}
