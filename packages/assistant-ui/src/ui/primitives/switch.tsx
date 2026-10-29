import type { ComponentPropsWithoutRef, ReactNode } from "react";
import styles from "./switch.module.css";

/** Keep the native input's labeling, keyboard and form behavior. */
export function Switch(
  props: Omit<ComponentPropsWithoutRef<"input">, "type" | "role" | "className">,
): ReactNode {
  return (
    <span className={styles.root}>
      <input {...props} type="checkbox" role="switch" className={styles.input} />
      <span className={styles.track} aria-hidden="true" />
    </span>
  );
}
