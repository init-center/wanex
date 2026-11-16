import { SettingsHeading } from "./heading.js";
import type { Snapshot } from "../../application/model.js";
import type { LanguagePreference } from "@wanex/assistant";
import { useAppTranslation } from "../../i18n/provider.js";
import { Select } from "../primitives/select.js";
import { Segmented } from "../primitives/segmented.js";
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
  return <section className={styles["preference-section"]} data-ui-general-settings>
    <SettingsHeading title={t("general")} description={t("generalHint")}/>
    <div className={styles["settings-group"]}>
      <div className={styles["settings-row"]}>
        <span className={styles["settings-row-copy"]}><strong>{t("language")}</strong><small>{t("languageHint")}</small></span>
        <Select name="language" label={t("language")} value={preferences?.language ?? "system"} disabled={busy}
          onValueChange={value => void update({ language: value as LanguagePreference })}
          options={[{ value: "system", label: t("followSystem") }, { value: "en", label: t("english") }, { value: "zh-CN", label: t("chinese") }]} />
      </div>
      <div className={styles["settings-row"]}>
        <span className={styles["settings-row-copy"]}><strong>{t("sendMessage")}</strong><small>{t("sendKeyHint")}</small></span>
        <Segmented label={t("sendMessage")} value={preferences?.sendKey ?? "enter"} disabled={busy}
          options={[{ value: "enter", label: "Enter" }, { value: "mod-enter", label: t("modEnter") }]}
          onChange={sendKey => void update({ sendKey })}/>

      </div>
    </div>
    <div className={styles["preference-group"]}>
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
      <label className={styles["settings-row"]}>
        <span className={styles["settings-row-copy"]}><strong>{t("showReasoning")}</strong><small>{t("showReasoningHint")}</small></span>
        <Switch name="showReasoning" checked={preferences?.showReasoning !== false} disabled={busy} onChange={event => void update({ showReasoning: event.currentTarget.checked })} />
      </label>
    </div>
    </div>
    {error ? <p className={styles["settings-error"]} role="alert">{renderSettingsMessage(t, error)}</p> : null}
  </section>;
}
