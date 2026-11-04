import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { DispatchAction } from "../shared/action.js";
import { renderSettingsMessage } from "./messages.js";
import { usePreferences } from "./use-preferences.js";
import styles from "./styles.module.css";

export function AppearanceSection({ snapshot, dispatch }: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
}) {
  const { t } = useAppTranslation("settings");
  const { busy, error, update } = usePreferences(dispatch);
  return <section data-ui-appearance-settings>
    <header className={styles["settings-heading"]}><h2>{t("appearance")}</h2></header>
    <fieldset className={styles["theme-setting"]} disabled={busy}>
      <legend>{t("theme")}</legend>
      <div className={styles["theme-options"]}>
        {(["light", "dark", "system"] as const).map(theme => <button key={theme} type="button"
          disabled={busy || snapshot.view.theme === theme} aria-pressed={snapshot.view.theme === theme} data-ui-preference="theme" data-ui-preference-value={theme}
          onClick={() => { if (snapshot.view.theme !== theme) void update({ theme }); }}>
          <span className={styles["theme-preview"]} data-theme-preview={theme} aria-hidden="true">
            <span/><span><i/><i/><i/></span>
          </span>
          <span>{t(theme)}</span>
        </button>)}
      </div>
    </fieldset>
    <div className={styles["settings-group"]}>
      <div className={styles["settings-row"]}>
        <span className={styles["settings-row-copy"]}><strong>{t("density")}</strong><small>{t("densityHint")}</small></span>
        <div className={styles["segmented-control"]} role="group" aria-label={t("density")}>
          {(["comfortable", "compact"] as const).map(density => <button key={density} type="button"
            aria-pressed={snapshot.view.density === density} disabled={busy || snapshot.view.density === density}
            data-ui-preference="density" data-ui-preference-value={density}
            onClick={() => { if (snapshot.view.density !== density) void update({ density }); }}>{t(density)}</button>)}
        </div>
      </div>
    </div>
    {error ? <p className={styles["settings-error"]} role="alert">{renderSettingsMessage(t, error)}</p> : null}
  </section>;
}
