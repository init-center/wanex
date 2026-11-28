import type { SkillLibraryPort } from "@wanex/assistant/skills";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Controller } from "@wanex/assistant-ui";
import type { SurfaceClient } from "@wanex/assistant/surface";
import type { LocalAttachmentUploadPort } from "../resources/attachment.js";
import type { ResourceDeliveryPort } from "../resources/delivery.js";
import type { LocalMcpSettingsPort } from "../mcp/settings/model.js";
import type { LocalAudioTranscriptionPort } from "../provider/audio-transcription.js";
import type { LocalAudioSpeechPort } from "../provider/audio-speech.js";
import type { LocalChannelPort } from "../channels/model.js";
import type {
  LocalCapabilitySetupCommands,
  LocalModelCatalogCommands,
  LocalProviderCommands,
} from "../model.js";
import type { WebWindowChrome } from "./window-chrome.js";

export type { WebWindowChrome } from "./window-chrome.js";

export interface WebBrowserAssets {
  readonly clientScript: string;
  readonly stylesheet: string;
  readonly diagramScript: string;
  /** Optional lazy ES module bundle for 3D WebGPU/WebGL2 MagicTreeQr rendering (`/assets/tree-qr.js`). */
  readonly treeQrScript?: string;
  /** When true, the HTML document loads `/assets/app.js` as an ES module (supporting code-split chunks). */
  readonly scriptModule?: boolean;
  /** Optional lazy disk/ASAR asset reader for `/assets/*` and `/assets/chunks/*.js`. */
  readonly readAsset?: (assetPath: string) => string | null;
  readonly terminalFrame?: { readonly script: string; readonly stylesheet: string };
}

export interface WebNodeRequestHandlerOptions {
  readonly controller: Controller;
  readonly surfaceEvents: Pick<
    SurfaceClient,
    "readSurfaceEvents" | "subscribeSurfaceEvents"
  >;
  readonly attachments: LocalAttachmentUploadPort;
  readonly resourceDeliveries: ResourceDeliveryPort;
  /** Present only for the trusted local Assistant composition. */
  readonly providers?: LocalProviderCommands;
  /** Separate trusted media-provider management; never merged into chat setup. */
  /** Fixed-source metadata refresh, owned by the trusted local Host. */
  readonly modelCatalog?: LocalModelCatalogCommands;
  /** Present only for trusted local capability setup and linked continuation. */
  readonly capabilitySetup?: LocalCapabilitySetupCommands;
  /** Constrained MCP settings commands owned by the trusted local Host. */
  readonly skillLibrary?: SkillLibraryPort;
  readonly mcpSettings?: LocalMcpSettingsPort;
  readonly audioTranscription?: LocalAudioTranscriptionPort;
  readonly audioSpeech?: LocalAudioSpeechPort;
  readonly channels?: LocalChannelPort;
  /** Fixed generated browser assets supplied by a trusted composition owner. */
  readonly browserAssets: WebBrowserAssets;
  readonly windowChrome?: WebWindowChrome;
  readonly requestPath?: string;
  readonly maxBodyBytes?: number;
  readonly attachmentPath?: string;
  readonly audioTranscriptionPath?: string;
  readonly audioSpeechPath?: string;
  readonly channelSettingsPath?: string;
  readonly resourceDeliveryPreparePath?: string;
  readonly resourceDeliveryPath?: string;
  readonly eventStreamPath?: string;
  readonly maxAttachmentBytes?: number;
}

export interface WebNodeRequestHandler {
  (request: IncomingMessage, response: ServerResponse): void;
  closeActiveStreams(): void;
}

export interface ListenWebNodeHostOptions extends WebNodeRequestHandlerOptions {
  readonly hostname?: string;
  readonly port?: number;
}

export interface WebNodeHostServer {
  readonly server: Server;
  readonly url: string;
  close(): Promise<void>;
}
