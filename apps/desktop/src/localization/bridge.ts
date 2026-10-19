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

export function isDesktopLocalizationState(value: unknown): value is DesktopLocalizationState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const state = value as Record<string, unknown>;
  return Object.keys(state).length === 2 &&
    isDesktopDisplayLocale(state.locale) &&
    Array.isArray(state.clientLanguages) && state.clientLanguages.length <= 64 &&
    state.clientLanguages.every((language) => typeof language === "string" && language.length > 0 && language.length <= 256);
}
