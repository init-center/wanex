import { MoonMark } from "./moon.js";
import styles from "./status-glyph.module.css";

/** Decorative, canonical state. The adjacent status text supplies its meaning. */
export function StatusGlyph({ state }: { readonly state: "done" | "failed" | "pending" | "working" | "waiting" | "stopped" }) {
  return <span className={styles.glyph} data-ui-status-glyph={state} aria-hidden="true">
    {state === "done" || state === "failed" ? <svg viewBox="0 0 16 16"><path d={state === "done" ? "m4.3 8.2 2.3 2.4 5-5" : "M8 4.4v4.4M8 11.4v.2"} /></svg>
      : state !== "pending" ? <MoonMark size={16} state={state} /> : null}
  </span>;
}
