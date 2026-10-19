import { createContext, useContext, useState, type ReactNode } from "react";
import { createLocalization, type AppLocale } from "@wanex/assistant-ui/localization";
import { AppLanguageProvider, useAppTranslation } from "@wanex/assistant-ui/client";
import { desktopResources } from "../localization/resources.js";

function createDesktopTranslator() {
  return createLocalization("en", desktopResources).getFixedT("en", "desktop");
}

const DesktopTranslationContext = createContext<ReturnType<typeof createDesktopTranslator> | undefined>(undefined);

export function DesktopLanguageProvider({ locale, children }: {
  readonly locale: AppLocale;
  readonly children: ReactNode;
}): ReactNode {
  return <AppLanguageProvider locale={locale} resources={desktopResources}>
    <DesktopTranslationScope>{children}</DesktopTranslationScope>
  </AppLanguageProvider>;
}

function DesktopTranslationScope({ children }: { readonly children: ReactNode }): ReactNode {
  const { t } = useAppTranslation("desktop");
  // AssistantApp may own a nested UI provider; its composer still belongs to Product.
  return <DesktopTranslationContext.Provider value={t}>{children}</DesktopTranslationContext.Provider>;
}

export function useDesktopTranslation() {
  const inherited = useContext(DesktopTranslationContext);
  const translation = useAppTranslation("desktop");
  // Standalone embedded controls retain their own immutable English fallback.
  const [fallback] = useState(() => inherited === undefined ? createDesktopTranslator() : undefined);
  return inherited ?? (translation.i18n.hasResourceBundle(translation.i18n.language, "desktop")
    ? translation.t : fallback!);
}

export interface DesktopDisplayError {
  readonly key: "locationUnavailable" | "connectionUpdateFailed";
  readonly detail?: string;
}

export function desktopDisplayError(reason: unknown, key: DesktopDisplayError["key"]): DesktopDisplayError {
  return { key, ...(reason instanceof Error ? { detail: reason.message } : {}) };
}
