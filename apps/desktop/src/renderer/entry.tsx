import "@wanex/assistant-ui/styles.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import {
  createHttpClient,
  type Client as AssistantClient,
} from "@wanex/assistant-ui/client";
import type { DesktopServerRendererBridge } from "../server/bridge.js";
import type { DesktopAssistantRendererBridge } from "../assistant/bridge.js";
import type { DesktopLocalizationBridge } from "../localization/bridge.js";
import { resolveLocale, type AppLocale } from "@wanex/assistant-ui/localization";
import { ProductRenderer } from "./product.js";
import {
  markDesktopRendererBootstrap,
  observeDesktopInitialSnapshot,
} from "./startup.js";

markDesktopRendererBootstrap();

const root = document.querySelector<HTMLElement>("[data-app-root]");
const script = document.querySelector<HTMLScriptElement>(
  "script[data-app-client]",
);
if (root === null || script === null) {
  throw new Error("Desktop renderer bootstrap elements are missing");
}

const createLocalAssistantClient = (): AssistantClient => {
  const bridge = readAssistantBridge();
  const client = observeDesktopInitialSnapshot(createHttpClient({
    requestPath: requiredDataset(script, "requestPath"),
    hostSessionToken: requiredDataset(script, "hostSessionToken"),
    ...(script.dataset.eventStreamPath === undefined
      ? {}
      : { eventStreamPath: script.dataset.eventStreamPath }),
    ...(script.dataset.attachmentPath === undefined
      ? {}
      : { attachmentPath: script.dataset.attachmentPath }),
    ...(script.dataset.resourceDeliveryPreparePath === undefined
      ? {}
      : { resourceDeliveryPreparePath: script.dataset.resourceDeliveryPreparePath }),
    ...(script.dataset.providerManagementPath === undefined
      ? {}
      : { providerManagementPath: script.dataset.providerManagementPath }),
    ...(script.dataset.modelCatalogRefreshPath === undefined
      ? {}
      : { modelCatalogRefreshPath: script.dataset.modelCatalogRefreshPath }),
    ...(script.dataset.capabilitySetupPath === undefined
      ? {}
      : { capabilitySetupPath: script.dataset.capabilitySetupPath }),
    ...(script.dataset.mcpSettingsPath === undefined
      ? {}
      : { mcpSettingsPath: script.dataset.mcpSettingsPath }),
    ...(script.dataset.skillSettingsPath === undefined
      ? {}
      : { skillSettingsPath: script.dataset.skillSettingsPath }),
  }));
  return bridge === undefined ? client : {
    ...client,
    async openExternalUrl(url) {
      await bridge.openExternalUrl(url);
    },
  };
};
const serverProfileClient = readServerBridge();
const assistantLocationClient = readAssistantBridge();
const localizationClient = (globalThis as typeof globalThis & {
  wanexLocalization?: DesktopLocalizationBridge;
}).wanexLocalization;

void bootstrap();

async function bootstrap(): Promise<void> {
  const state = await localizationClient?.readState().catch(() => undefined);
  const clientLanguages = state?.clientLanguages ?? navigator.languages;
  const initialLocale = state?.locale ?? resolveLocale(undefined, clientLanguages);
  const onLanguageChange = (locale: AppLocale): void => {
    document.documentElement.lang = locale;
    root!.lang = locale;
  };
  onLanguageChange(initialLocale);
  createRoot(root!).render(
    <ProductRenderer
      createLocalAssistantClient={createLocalAssistantClient}
      assistantLocationClient={assistantLocationClient}
      serverProfileClient={serverProfileClient}
      localizationClient={localizationClient}
      initialLocale={initialLocale}
      clientLanguages={clientLanguages}
      onLanguageChange={onLanguageChange}
    />,
  );
}

function readAssistantBridge(): DesktopAssistantRendererBridge | undefined {
  return (globalThis as typeof globalThis & {
    wanexAssistant?: DesktopAssistantRendererBridge;
  }).wanexAssistant;
}

function readServerBridge(): DesktopServerRendererBridge | undefined {
  const value = (globalThis as typeof globalThis & {
    wanexServer?: DesktopServerRendererBridge;
  }).wanexServer;
  return value;
}

function requiredDataset(element: HTMLScriptElement, key: string): string {
  const value = element.dataset[key];
  if (value === undefined || value.length === 0) {
    throw new Error(`Desktop renderer dataset ${key} is missing`);
  }
  return value;
}
