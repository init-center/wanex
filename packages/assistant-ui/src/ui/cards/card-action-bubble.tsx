import type { ReactNode } from "react";
import type { ParsedCardAction } from "@wanex/assistant/ui-cards";
import { CheckCircle2 } from "../icons/index.js";
import styles from "./card-action-bubble.module.css";

export function CardActionBubble({ action }: { readonly action: ParsedCardAction }): ReactNode {
  return (
    <div
      className={styles.bubble}
      data-ui-card-action-bubble={action.protocol}
      data-ui-card-action-title={action.title}
    >
      <div className={styles.header}>
        <CheckCircle2 size={14} className={styles.icon} aria-hidden="true" />
        <span className={styles.title}>{action.title}</span>
        <span className={styles.sep} aria-hidden="true">·</span>
        <span className={styles.action}>{action.actionLabel}</span>
      </div>
      {action.fields.length > 0 ? (
        <div className={styles.chips}>
          {action.fields.map((field, idx) => (
            <span key={`${field.label}:${idx}`} className={styles.chip} data-ui-card-action-chip>
              <span className={styles["chip-label"]}>{field.label}</span>
              <span className={styles["chip-value"]}>{field.value}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
