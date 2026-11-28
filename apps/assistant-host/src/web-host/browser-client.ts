import {
  PWA_APPLE_TOUCH_ICON_PATH,
  PWA_ICON_SVG_PATH,
  PWA_MANIFEST_PATH,
} from "./pwa-assets.js";
import type { WebWindowChrome } from "./window-chrome.js";

export const CLIENT_SCRIPT_PATH = "/assets/app.js";
export const STYLESHEET_PATH = "/assets/app.css";
export const DIAGRAM_SCRIPT_PATH = "/assets/diagram.js";
export const TREE_QR_SCRIPT_PATH = "/assets/tree-qr.js";

export interface DocumentOptions {
  readonly requestPath: string;
  readonly eventStreamPath: string;
  readonly attachmentPath?: string;
  readonly resourceDeliveryPreparePath?: string;
  readonly providerManagementPath?: string;
  readonly modelCatalogRefreshPath?: string;
  readonly capabilitySetupPath?: string;
  readonly skillSettingsPath?: string;
  readonly mcpSettingsPath?: string;
  readonly audioTranscriptionPath?: string;
  readonly audioSpeechPath?: string;
  readonly channelSettingsPath?: string;
  readonly hostSessionToken: string;
  readonly windowChrome: WebWindowChrome;
  readonly scriptModule?: boolean;
}

export function renderDocument(
  options: DocumentOptions,
): string {
  return [
    "<!doctype html>",
    `<html lang="en"${windowChromeAttribute(options.windowChrome)}>`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="theme-color" content="#f6f5f1" media="(prefers-color-scheme: light)">',
    '<meta name="theme-color" content="#141413" media="(prefers-color-scheme: dark)">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-status-bar-style" content="default">',
    '<meta name="apple-mobile-web-app-title" content="Wanex">',
    "<title>Wanex</title>",
    `<link rel="manifest" href="${PWA_MANIFEST_PATH}">`,
    `<link rel="icon" type="image/svg+xml" href="${PWA_ICON_SVG_PATH}">`,
    `<link rel="apple-touch-icon" sizes="180x180" href="${PWA_APPLE_TOUCH_ICON_PATH}">`,
    `<link rel="stylesheet" href="${STYLESHEET_PATH}">`,
    "</head>",
    "<body>",
    `<div data-app-root></div>`,
    `<script${options.scriptModule ? ' type="module"' : ""} src="${CLIENT_SCRIPT_PATH}" data-app-client data-request-path="${escapeAttribute(options.requestPath)}" data-event-stream-path="${escapeAttribute(options.eventStreamPath)}"${optionalDataAttribute("attachment-path", options.attachmentPath)}${optionalDataAttribute("resource-delivery-prepare-path", options.resourceDeliveryPreparePath)}${optionalDataAttribute("provider-management-path", options.providerManagementPath)}${optionalDataAttribute("model-catalog-refresh-path", options.modelCatalogRefreshPath)}${optionalDataAttribute("capability-setup-path", options.capabilitySetupPath)}${optionalDataAttribute("mcp-settings-path", options.mcpSettingsPath)}${optionalDataAttribute("skill-settings-path", options.skillSettingsPath)}${optionalDataAttribute("audio-transcription-path", options.audioTranscriptionPath)}${optionalDataAttribute("audio-speech-path", options.audioSpeechPath)}${optionalDataAttribute("channel-settings-path", options.channelSettingsPath)} data-host-session-token="${escapeAttribute(options.hostSessionToken)}"></script>`,
    "</body>",
    "</html>",
  ].join("");
}

function windowChromeAttribute(windowChrome: WebWindowChrome): string {
  return windowChrome === "standard"
    ? ""
    : ` data-window-chrome="${escapeAttribute(windowChrome)}"`;
}

function optionalDataAttribute(name: string, value: string | undefined): string {
  return value === undefined
    ? ""
    : ` data-${name}="${escapeAttribute(value)}"`;
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
