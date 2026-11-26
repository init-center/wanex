import "../assets/styles.css";
import { createHttpClient } from "./http-client.js";
import { mountClient } from "./mount.js";

const script = document.currentScript instanceof HTMLScriptElement
  ? document.currentScript
  : document.querySelector<HTMLScriptElement>(
      "script[data-app-client]",
    );
const root = document.querySelector<HTMLElement>(
  "[data-app-root]",
);
if (script === null || root === null) {
  throw new Error("Web client bootstrap elements are missing");
}

const requestPath = requiredDataset(script, "requestPath");
const hostSessionToken = requiredDataset(script, "hostSessionToken");
const eventStreamPath = script.dataset.eventStreamPath;
const attachmentPath = script.dataset.attachmentPath;
const resourceDeliveryPreparePath = script.dataset.resourceDeliveryPreparePath;
const providerManagementPath = script.dataset.providerManagementPath;
const modelCatalogRefreshPath = script.dataset.modelCatalogRefreshPath;
const capabilitySetupPath = script.dataset.capabilitySetupPath;
const skillSettingsPath = script.dataset.skillSettingsPath;
const mcpSettingsPath = script.dataset.mcpSettingsPath;
const audioTranscriptionPath = script.dataset.audioTranscriptionPath;
const audioSpeechPath = script.dataset.audioSpeechPath;
const channelSettingsPath = script.dataset.channelSettingsPath;
const client = createHttpClient({
  requestPath,
  hostSessionToken,
  ...(eventStreamPath === undefined ? {} : { eventStreamPath }),
  ...(attachmentPath === undefined ? {} : { attachmentPath }),
  ...(resourceDeliveryPreparePath === undefined
    ? {}
    : { resourceDeliveryPreparePath }),
  ...(providerManagementPath === undefined ? {} : { providerManagementPath }),
  ...(modelCatalogRefreshPath === undefined ? {} : { modelCatalogRefreshPath }),
  ...(capabilitySetupPath === undefined ? {} : { capabilitySetupPath }),
  ...(skillSettingsPath === undefined ? {} : { skillSettingsPath }),
  ...(mcpSettingsPath === undefined ? {} : { mcpSettingsPath }),
  ...(audioTranscriptionPath === undefined ? {} : { audioTranscriptionPath }),
  ...(audioSpeechPath === undefined ? {} : { audioSpeechPath }),
  ...(channelSettingsPath === undefined ? {} : { channelSettingsPath }),
});
mountClient({ root, client, onLanguageChange: locale => { document.documentElement.lang = locale; } });

if (
  typeof window !== "undefined" &&
  typeof navigator !== "undefined" &&
  "serviceWorker" in navigator &&
  (window.location.protocol === "http:" || window.location.protocol === "https:") &&
  !("wanexServer" in window)
) {
  void navigator.serviceWorker.register("/sw.js").catch(() => {});
}

function requiredDataset(element: HTMLScriptElement, key: string): string {
  const value = element.dataset[key];
  if (value === undefined || value.length === 0) {
    throw new Error(`Web client dataset ${key} is missing`);
  }
  return value;
}
