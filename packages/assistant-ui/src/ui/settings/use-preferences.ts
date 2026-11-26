import { useRef, useState } from "react";
import type { LanguagePreference } from "@wanex/assistant";
import type { DispatchAction } from "../shared/action.js";
import { settingsMessage, type SettingsFeedback } from "./messages.js";

type Preferences = {
  readonly sendKey?: "enter" | "mod-enter";
  readonly showReasoning?: boolean;
  readonly motion?: "full" | "reduce";
  readonly textSize?: "small" | "default" | "large";
  readonly palette?: "moon" | "sand" | "jade" | "ink";
  readonly theme?: "system" | "light" | "dark";
  readonly density?: "comfortable" | "compact";
  readonly language?: LanguagePreference;
  readonly composerPredictions?: boolean;
  readonly backgroundNotifications?: boolean;
};

export function usePreferences(dispatch: DispatchAction) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SettingsFeedback>();
  async function update(preferences: Preferences): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (!await dispatch({ type: "update-preferences", input: { preferences } }))
        setError(settingsMessage("preferencesFailed"));
    } catch {
      setError(settingsMessage("preferencesFailed"));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { busy, error, update };
}
