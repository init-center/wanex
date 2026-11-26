import type { CSSProperties } from "react";
import styles from "./moon.module.css";

/** A phase is only a measured ratio; indeterminate work has its own animation. */
export function MoonMark({ state = "working", phase, size = 14, label }: {
  readonly state?: "working" | "waiting" | "done" | "failed" | "stopped" | "usage";
  readonly phase?: number;
  readonly size?: 8 | 10 | 12 | 14 | 16 | 26 | 40 | 44;
  readonly label?: string;
}) {
  const bounded = phase === undefined ? undefined : Math.max(0, Math.min(1, phase));
  return <span className={styles.moon} data-ui-moon={state} data-size={size}
    data-phase={bounded} style={bounded === undefined ? undefined : { "--wanex-lunar-phase": bounded } as CSSProperties}
    {...(label ? { role: "img", "aria-label": label, title: label } : { "aria-hidden": true as const })} />;
}
