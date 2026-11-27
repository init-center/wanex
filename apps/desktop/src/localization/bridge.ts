import type { AppLocale } from "@wanex/assistant-ui/localization";

export const DESKTOP_LOCALIZATION_IPC = Object.freeze({
  readState: "wanex.desktop.localization.read-state",
  setDisplayLocale: "wanex.desktop.localization.set-display-locale",
});

export interface DesktopLocalizationState {
  readonly locale: AppLocale;
  readonly clientLanguages: readonly string[];
}

export interface DesktopLocalizationBridge {
  readState(): Promise<DesktopLocalizationState>;
  setDisplayLocale(locale: AppLocale): Promise<void>;
}

export function isDesktopDisplayLocale(value: unknown): value is AppLocale {
  return value === "en" || value === "zh-CN";
}
