import type { Snapshot } from "../../application/model.js";
import type { LanguagePreference } from "@wanex/assistant";
import { useAppTranslation } from "../../i18n/provider.js";
import { Select } from "../primitives/select.js";
import { Switch } from "../primitives/switch.js";
import type { DispatchAction } from "../shared/action.js";
import { renderSettingsMessage } from "./messages.js";
import { usePreferences } from "./use-preferences.js";
import styles from "./styles.module.css";

export function GeneralSection({ snapshot, dispatch, supportsNativeNotifications = false }: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly supportsNativeNotifications?: boolean;
}) {
  const { t } = useAppTranslation("settings");
  const { busy, error, update } = usePreferences(dispatch);
  const preferences = snapshot.settings.ok ? snapshot.settings.value?.renderer.preferences
    : snapshot.status.ok ? snapshot.status.value?.state.preferences : undefined;
  return <section data-ui-general-settings>
    <header className={styles["settings-heading"]}><h2>{t("general")}</h2></header>
    <div className={styles["settings-group"]}>
      <div className={styles["settings-row"]}>
        <span className={styles["settings-row-copy"]}><strong>{t("language")}</strong></span>
        <Select name="language" label={t("language")} variant="compact" value={preferences?.language ?? "system"} disabled={busy}
          onValueChange={value => void update({ language: value as LanguagePreference })}
          options={[{ value: "system", label: t("followSystem") }, { value: "en", label: t("english") }, { value: "zh-CN", label: t("chinese") }]} />
      </div>
    </div>
    <h3 className={styles["settings-subheading"]}>{t("conversation")}</h3>
    <div className={styles["settings-group"]}>
      <label className={styles["settings-row"]}>
        <span className={styles["settings-row-copy"]}><strong>{t("composerPredictions")}</strong><small>{t("composerPredictionsHint")}</small></span>
        <Switch name="composerPredictions" checked={preferences?.composerPredictions === true} disabled={busy}
          onChange={event => void update({ composerPredictions: event.currentTarget.checked })} />
      </label>
      {supportsNativeNotifications ? <label className={styles["settings-row"]}>
        <span className={styles["settings-row-copy"]}><strong>{t("backgroundNotifications")}</strong><small>{t("backgroundNotificationsHint")}</small></span>
        <Switch name="backgroundNotifications" checked={preferences?.backgroundNotifications === true} disabled={busy}
          onChange={event => void update({ backgroundNotifications: event.currentTarget.checked })} />
      </label> : null}
    </div>
    {error ? <p className={styles["settings-error"]} role="alert">{renderSettingsMessage(t, error)}</p> : null}
  </section>;
}
