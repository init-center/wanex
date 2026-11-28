import "@wanex/assistant-ui/styles.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import {
  createHttpClient,
  installScrollReveal,
  type Client as AssistantClient,
} from "@wanex/assistant-ui/client";
import type { DesktopServerRendererBridge } from "../server/bridge.js";
import type { DesktopMobileAccessRendererBridge } from "../mobile/bridge.js";
import type { DesktopAssistantRendererBridge } from "../assistant/bridge.js";
import type { DesktopLocalizationBridge } from "../localization/bridge.js";
import { CARD_POPOUT_QUERY_PARAM, type DesktopCardsRendererBridge } from "../cards/bridge.js";
import {
  QUICK_ASK_QUERY_PARAM,
  REGION_CAPTURE_QUERY_PARAM,
  type DesktopQuickAskRendererBridge,
  type DesktopRegionCaptureRendererBridge,
} from "../quick-ask/bridge.js";
import { resolveLocale, type AppLocale } from "@wanex/assistant-ui/localization";
import {
  markDesktopRendererBootstrap,
  observeDesktopInitialSnapshot,
} from "./startup.js";

markDesktopRendererBootstrap();
installScrollReveal();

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
    ...(script.dataset.audioTranscriptionPath === undefined
      ? {}
      : { audioTranscriptionPath: script.dataset.audioTranscriptionPath }),
    ...(script.dataset.audioSpeechPath === undefined
      ? {}
      : { audioSpeechPath: script.dataset.audioSpeechPath }),
    ...(script.dataset.channelSettingsPath === undefined
      ? {}
      : { channelSettingsPath: script.dataset.channelSettingsPath }),
  }));
  return bridge === undefined ? client : {
    ...client,
    async openExternalUrl(url) {
      await bridge.openExternalUrl(url);
    },
  };
};
const serverProfileClient = readServerBridge();
const mobileAccessClient = readMobileBridge();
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
  const searchParams = new URLSearchParams(window.location.search);
  const popoutId = searchParams.get(CARD_POPOUT_QUERY_PARAM);
  const cardsBridge = readCardsBridge();
  if (popoutId && cardsBridge) {
    const { CardPopoutView } = await import("./cards/popout-view.js");
    createRoot(root!).render(
      <CardPopoutView
        windowId={popoutId}
        cardsBridge={cardsBridge}
        createLocalAssistantClient={createLocalAssistantClient}
        locale={initialLocale}
      />,
    );
    return;
  }
  const regionCaptureBridge = readRegionCaptureBridge();
  if (searchParams.get(REGION_CAPTURE_QUERY_PARAM) === "1" && regionCaptureBridge) {
    const { RegionCaptureView } = await import("./quick-ask/region-capture-view.js");
    createRoot(root!).render(
      <RegionCaptureView
        bridge={regionCaptureBridge}
        locale={initialLocale}
      />,
    );
    return;
  }
  const quickAskBridge = readQuickAskBridge();
  if (searchParams.get(QUICK_ASK_QUERY_PARAM) === "1" && quickAskBridge) {
    const { QuickAskView } = await import("./quick-ask/quick-ask-view.js");
    createRoot(root!).render(
      <QuickAskView
        quickAskBridge={quickAskBridge}
        createLocalAssistantClient={createLocalAssistantClient}
        locale={initialLocale}
      />,
    );
    return;
  }
  const { ProductRenderer } = await import("./product.js");
  createRoot(root!).render(
    <ProductRenderer
      createLocalAssistantClient={createLocalAssistantClient}
      assistantLocationClient={assistantLocationClient}
      serverProfileClient={serverProfileClient}
      mobileAccessClient={mobileAccessClient}
      localizationClient={localizationClient}
      initialLocale={initialLocale}
      clientLanguages={clientLanguages}
      onLanguageChange={onLanguageChange}
    />,
  );
  if (
    serverProfileClient === undefined &&
    "serviceWorker" in navigator &&
    (window.location.protocol === "http:" || window.location.protocol === "https:")
  ) {
    void navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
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

function readMobileBridge(): DesktopMobileAccessRendererBridge | undefined {
  return (globalThis as typeof globalThis & {
    wanexMobile?: DesktopMobileAccessRendererBridge;
  }).wanexMobile;
}

function readCardsBridge(): DesktopCardsRendererBridge | undefined {
  return (globalThis as typeof globalThis & {
    wanexCards?: DesktopCardsRendererBridge;
  }).wanexCards;
}

function readQuickAskBridge(): DesktopQuickAskRendererBridge | undefined {
  return (globalThis as typeof globalThis & {
    wanexQuickAsk?: DesktopQuickAskRendererBridge;
  }).wanexQuickAsk;
}

function readRegionCaptureBridge(): DesktopRegionCaptureRendererBridge | undefined {
  return (globalThis as typeof globalThis & {
    wanexRegionCapture?: DesktopRegionCaptureRendererBridge;
  }).wanexRegionCapture;
}

function requiredDataset(element: HTMLScriptElement, key: string): string {
  const value = element.dataset[key];
  if (value === undefined || value.length === 0) {
    throw new Error(`Desktop renderer dataset ${key} is missing`);
  }
  return value;
}
