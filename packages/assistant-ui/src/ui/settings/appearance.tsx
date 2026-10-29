import settingsStyles from "./styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { Palette } from "../icons/index.js";
import { useState, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { Select } from "../primitives/select.js";
import type { LanguagePreference } from "@wanex/assistant";
import { renderSettingsMessage, settingsMessage, type SettingsFeedback } from "./messages.js";

type Theme = "system" | "light" | "dark";
type Density = "comfortable" | "compact";

export function AppearanceSection({
  snapshot,
  dispatch,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SettingsFeedback>();
  const language = (snapshot.settings.ok
    ? snapshot.settings.value?.renderer?.preferences?.language
    : snapshot.status.ok ? snapshot.status.value?.state?.preferences?.language : undefined) ?? "system";

  async function update(preferences: { readonly theme?: Theme; readonly density?: Density; readonly language?: LanguagePreference }): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const accepted = await dispatch({ type: "update-preferences", input: { preferences } });
    if (!accepted) setError(settingsMessage("appearanceFailed"));
    setBusy(false);
  }

  return (
    <section data-ui-appearance-settings>
      <div className={settingsStyles["settings-heading"]}>
        <div><Palette size={15} /><strong>{t("appearance")}</strong></div>
      </div>
      <div className={settingsStyles["settings-group"]}>
        <PreferenceControl
          id="theme"
          label={t("theme")}
          description={t("themeHint")}
          value={snapshot.view.theme}
          busy={busy}
          options={[
            { value: "system", label: t("system") },
            { value: "light", label: t("light") },
            { value: "dark", label: t("dark") },
          ]}
          select={(value) => update({ theme: value as Theme })}
        />
        <PreferenceControl
          id="density"
          label={t("density")}
          description={t("densityHint")}
          value={snapshot.view.density}
          busy={busy}
          options={[
            { value: "comfortable", label: t("comfortable") },
            { value: "compact", label: t("compact") },
          ]}
          select={(value) => update({ density: value as Density })}
        />
        <div className={settingsStyles["settings-row"]}>
          <span className={settingsStyles["settings-row-copy"]}>
            <strong>{t("language")}</strong>
            <small>{t("languageHint")}</small>
          </span>
          <Select
            name="language"
            label={t("language")}
            value={language}
            disabled={busy}
            onValueChange={(value) => void update({ language: value as LanguagePreference })}
            options={[
              { value: "system", label: t("followSystem") },
              { value: "en", label: t("english") },
              { value: "zh-CN", label: t("chinese") },
            ]}
          />
        </div>
      </div>
      {error === undefined ? null : <p className={settingsStyles["settings-error"]} role="alert">{renderSettingsMessage(t, error)}</p>}
    </section>
  );
}

function PreferenceControl({
  id,
  label,
  description,
  value,
  busy,
  options,
  select,
}: {
  readonly id: "theme" | "density";
  readonly label: string;
  readonly description: string;
  readonly value: string;
  readonly busy: boolean;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly select: (value: string) => Promise<void>;
}): ReactNode {
  return (
    <div className={settingsStyles["settings-row"]}>
      <span className={settingsStyles["settings-row-copy"]}>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <div className={settingsStyles["segmented-control"]} role="group" aria-label={label}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              data-ui-preference={id}
              data-ui-preference-value={option.value}
              disabled={busy || selected}
              onClick={() => void select(option.value)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
