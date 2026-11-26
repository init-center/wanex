import { SettingsHeading } from "./heading.js";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { DispatchActionResult } from "../shared/action.js";
import type { SettingsNavigationGuard } from "./assistants.js";
import { MemoryPanel } from "./memory.js";
import styles from "./memory.module.css";

/** Settings owns the user's global memory. Private memories live at their owner. */
export function MemoriesSection({ dispatch, navigationGuard }: {
  readonly snapshot: Snapshot; readonly dispatch: DispatchActionResult; readonly navigationGuard: SettingsNavigationGuard;
}) {
  const { t } = useAppTranslation("memories");
  return <section className={styles.page} data-ui-memory-settings>
    <SettingsHeading title={t("memory")} description={t("memoryHint")}/>
    <MemoryPanel scope={{ kind: "user", id: "self" }} dispatch={dispatch} navigationGuard={navigationGuard}/>
    <p className={styles.empty}>{t("assistantMemoryLink")}</p>
  </section>;
}
