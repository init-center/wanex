import type { CSSProperties } from "react";
import shared from "../shared/styles.module.css";
import styles from "./rolling-value.module.css";

/** Only the presentation moves. The accessible value and source numbers update immediately. */
export function RollingValue({ children }: { readonly children: string }) {
  return <span className={styles.value} data-ui-rolling-value>
    <span className={shared["sr-only"]}>{children}</span>
    <span aria-hidden="true">{Array.from(children, (character, index) => /[0-9]/.test(character)
      ? <span key={index} className={styles.digit} style={{ "--digit": Number(character), "--digit-index": index } as CSSProperties}/>
      : <span key={index} className={styles.symbol} data-symbol={character}/>)}</span>
  </span>;
}
