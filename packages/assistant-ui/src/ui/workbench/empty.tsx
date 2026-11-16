import type { ReactNode } from "react";
import styles from "./empty.module.css";

export function WorkbenchEmpty({ icon, title, children, action }: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return <div className={styles.empty} data-ui-workbench-empty>
    <span className={styles.mark} aria-hidden="true">{icon}</span>
    <div><div className={styles.title}>{title}</div><p>{children}</p></div>
    {action}
  </div>;
}
