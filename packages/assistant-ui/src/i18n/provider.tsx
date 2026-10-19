import { useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { I18nContext, I18nextProvider, useTranslation } from "react-i18next";
import { createAppI18n } from "./instance.js";
import type { AppLocale } from "./locale.js";
import type { TranslationNamespaces } from "@wanex/assistant/localization";
import type { Resource } from "i18next";

export function AppLanguageProvider({ locale, resources, children }: { readonly locale: AppLocale; readonly resources?: Resource; readonly children: ReactNode }): ReactNode {
  // Resources belong to this root's composition, while locale can change in place.
  const [instance] = useState(() => createAppI18n(locale, resources));
  useLayoutEffect(() => { if (instance.language !== locale) void instance.changeLanguage(locale); }, [instance, locale]);
  return <I18nextProvider i18n={instance}>{children}</I18nextProvider>;
}

export function useAppTranslation<NS extends keyof TranslationNamespaces>(namespace: NS) {
  const context = useContext(I18nContext);
  // Standalone embedded components own an English fallback, never a mutable global singleton.
  const [fallback] = useState(() => context === undefined ? createAppI18n("en") : undefined);
  return useTranslation(namespace, { i18n: context?.i18n ?? fallback!, useSuspense: false });
}
