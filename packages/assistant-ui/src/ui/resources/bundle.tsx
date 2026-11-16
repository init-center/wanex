import type { ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { useOpenResult } from "./results.js";
import styles from "./styles.module.css";

/** Already delivered files share one tray; opening the list never reads their bytes. */
export function ResultBundle({ children, count }: { readonly children: ReactNode; readonly count?: number }) {
  const { t } = useAppTranslation("resources");
  const open = useOpenResult();
  return <section className={styles["result-bundle"]} data-ui-result-bundle>
    <header><span>{t("results")}{count === undefined ? null : <small> {t("fileCount", { count })}</small>}</span>{open ? <button type="button" onClick={() => open()}>{t("allResults")}</button> : null}</header>
    {children}
  </section>;
}
