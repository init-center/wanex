import { Segmented } from "../primitives/segmented.js";
import { SettingsHeading } from "./heading.js";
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
  return <section className={styles["preference-section"]} data-ui-appearance-settings>
    <SettingsHeading title={t("appearance")} description={t("appearanceHint")}/>
    <fieldset className={styles["theme-setting"]} disabled={busy}>
      <legend>{t("mode")}</legend>
      <div className={styles["theme-options"]}>
        {(["light", "dark", "system"] as const).map(theme => <button key={theme} type="button"
          disabled={busy} aria-pressed={snapshot.view.theme === theme} data-ui-preference="theme" data-ui-preference-value={theme}
          onClick={() => { if (snapshot.view.theme !== theme) void update({ theme }); }}>
          <span className={styles["theme-preview-pair"]} aria-hidden="true">{(theme === "system" ? ["light", "dark"] : [theme]).map(mode => <span key={mode} className={styles["theme-preview"]} data-theme-preview={mode}><span><i/><i/><i/></span><span><i/><i/><i/><b/></span></span>)}</span>
          <span>{t(theme)}</span>
        </button>)}
      </div>
    </fieldset>
    <fieldset className={styles["palette-setting"]} disabled={busy}>
      <legend>{t("colorPalette")}</legend>
      <div className={styles["palette-options"]}>
        {(["moon", "sand", "jade", "ink"] as const).map(palette => <button key={palette} type="button"
          aria-pressed={(snapshot.view.palette ?? "moon") === palette} disabled={busy}
          data-ui-preference="palette" data-ui-preference-value={palette}
          onClick={() => { if ((snapshot.view.palette ?? "moon") !== palette) void update({ palette }); }}>
          <span className={styles["palette-preview"]} data-palette={palette} aria-hidden="true"><span><i/><i/><i/></span><span><i/><i/><i/><b/></span></span>
          <span>{t(palette)}</span>
        </button>)}
      </div>
    </fieldset>
    <div className={styles["preference-group"]}>
    <h3 className={styles["settings-subheading"]}>{t("display")}</h3>
    <div className={styles["settings-group"]}>
      <div className={styles["settings-row"]}>
        <span className={styles["settings-row-copy"]}><strong>{t("density")}</strong><small>{t("densityHint")}</small></span>
        <Segmented<"comfortable" | "compact"> label={t("density")} value={snapshot.view.density === "compact" ? "compact" : "comfortable"} disabled={busy} preference="density" options={(["comfortable", "compact"] as const).map(value => ({ value, label: t(value) }))} onChange={value => { if (snapshot.view.density !== value) void update({ density: value }); }}/>
      </div>
      <div className={styles["settings-row"]}>
        <span className={styles["settings-row-copy"]}><strong>{t("textSize")}</strong><small>{t("textSizeHint")}</small></span>
        <Segmented<"small" | "default" | "large"> label={t("textSize")} value={snapshot.view.textSize === "small" || snapshot.view.textSize === "large" ? snapshot.view.textSize : "default"} disabled={busy} preference="textSize" options={(["small", "default", "large"] as const).map(value => ({ value, label: t(value === "small" ? "textSizeSmall" : value === "large" ? "textSizeLarge" : "textSizeDefault") }))} onChange={value => { if ((snapshot.view.textSize ?? "default") !== value) void update({ textSize: value }); }}/>
      </div>
      <div className={styles["settings-row"]}>
        <span className={styles["settings-row-copy"]}><strong>{t("motion")}</strong><small>{t("motionHint")}</small></span>
        <Segmented<"full" | "reduce"> label={t("motion")} value={snapshot.view.motion === "reduce" ? "reduce" : "full"} disabled={busy} preference="motion" options={(["full", "reduce"] as const).map(value => ({ value, label: t(value) }))} onChange={value => { if ((snapshot.view.motion ?? "full") !== value) void update({ motion: value }); }}/>
      </div>
    </div>
    </div>
    {error ? <p className={styles["settings-error"]} role="alert">{renderSettingsMessage(t, error)}</p> : null}
  </section>;
}
