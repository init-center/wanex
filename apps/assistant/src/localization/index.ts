import { createInstance, type Resource } from "i18next";
import type { LanguagePreference } from "../model.js";
import { commonEn, commonZhCN } from "./common.js";
import { activityEn, activityZhCN } from "./activity.js";
export { commonEn, commonZhCN } from "./common.js";
export { activityEn, activityZhCN } from "./activity.js";
export type { ConversationActivityMessage, ConversationActivityDisplayValue, ConversationActivityMessages } from "../conversation/model.js";

export type AppLocale = "en" | "zh-CN";

// Leaf applications extend this type-only catalog without importing one another.
export interface TranslationNamespaces { common: typeof commonEn; activity: typeof activityEn }

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "common";
    resources: TranslationNamespaces;
    returnNull: false;
    strictKeyChecks: true;
  }
}

export function resolveLocale(preference: LanguagePreference | undefined, clientLanguages: readonly string[]): AppLocale {
  if (preference !== undefined && preference !== "system") return preference;
  for (const candidate of clientLanguages) {
    try {
      const locale = new Intl.Locale(candidate);
      if (locale.language === "en") return "en";
      if (locale.language === "zh" && locale.maximize().script === "Hans") return "zh-CN";
    } catch { /* Invalid device candidates cannot select an unsupported locale. */ }
  }
  return "en";
}

export function createLocalization(locale: AppLocale, resources: Resource = {}) {
  const instance = createInstance();
  const bundled = structuredClone({
    en: { common: commonEn, activity: activityEn, ...resources.en },
    "zh-CN": { common: commonZhCN, activity: activityZhCN, ...resources["zh-CN"] },
  });
  void instance.init({
    lng: locale, supportedLngs: ["en", "zh-CN"], fallbackLng: "en",
    load: "currentOnly", ns: Object.keys(bundled.en), defaultNS: "common",
    resources: bundled, initAsync: false, returnNull: false,
    interpolation: { escapeValue: false },
  });
  return instance;
}
