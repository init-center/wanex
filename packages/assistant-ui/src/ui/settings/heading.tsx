import type { ReactNode } from "react";
import { cx } from "../cx.js";
import styles from "./styles.module.css";

/** Shared page hierarchy; editors retain their own back navigation and focus owners. */
export function SettingsHeading({ title, description, children, className }: {
  readonly title: string;
  readonly description?: string | undefined;
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  return <header className={cx(styles["settings-heading"], className)} data-ui-settings-heading>
    {title ? <div><h2>{title}</h2>{description ? <p>{description}</p> : null}</div> : null}
    {children}
  </header>;
}
