import type { ParseKeys, TFunction } from "i18next";
import { settingsEn } from "../../i18n/settings.js";

export type SettingsKey = ParseKeys<"settings">;
export interface SettingsMessage {
  readonly key: SettingsKey;
  readonly values?: Readonly<Record<string, string | number | SettingsMessage>>;
}
export type SettingsFeedback = string | SettingsMessage;

export function settingsMessage(key: SettingsKey, values?: SettingsMessage["values"]): SettingsMessage {
  return { key, ...(values === undefined ? {} : { values }) };
}

export function renderSettingsMessage(t: TFunction<"settings">, message: SettingsFeedback): string {
  if (typeof message === "string") return message;
  const values = Object.fromEntries(Object.entries(message.values ?? {}).map(([key, value]) =>
    [key, typeof value === "object" ? renderSettingsMessage(t, value) : value]));
  const translate = t as (key: string, options?: Readonly<Record<string, string | number>>) => string;
  return translate(message.key, values);
}

export class SettingsDisplayError extends Error {
  constructor(readonly display: SettingsMessage & { readonly key: keyof typeof settingsEn }) {
    const template = settingsEn[display.key];
    super(typeof template === "string" ? template.replace(/{{(\w+)}}/g, (_, key: string) => String(display.values?.[key] ?? "")) : display.key);
  }
}

export function settingsError(reason: unknown, fallback: SettingsKey): SettingsFeedback {
  return reason instanceof SettingsDisplayError ? reason.display
    : reason instanceof Error ? reason.message : settingsMessage(fallback);
}
