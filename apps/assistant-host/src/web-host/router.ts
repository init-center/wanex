import { sendTerminalDocument, sendTerminalCss } from "./response.js";
import { handleSkillSettings } from "./routes/skills.js";
import type { IncomingMessage, ServerResponse } from "node:http"
import { handleRequest, type Controller } from "@wanex/assistant-ui"
import {
  CLIENT_SCRIPT_PATH,
  DIAGRAM_SCRIPT_PATH,
  STYLESHEET_PATH,
  renderDocument
} from "./browser-client.js"
import {
  createWebEventStream,
  parseWebEventStreamCursor,
  type WebEventStreamConnection
} from "./event-stream.js"
import { normalizeHttpError } from "./http-error.js"
import { handleLocalModelCatalogRefresh } from "./model-catalog-refresh.js"
import { readJsonBody } from "./request-body.js"
import {
  handleResourceDelivery,
  handleResourceDeliveryPrepare
} from "./resource-delivery.js"
import {
  sendCardSandboxDocument,
  sendCss,
  sendDiagramDocument,
  sendDiagramScript,
  sendHtml,
  sendJavascript,
  sendJson,
  sendManifest,
  sendPng,
  sendServiceWorker,
  sendSvg,
} from "./response.js"
import {
  PWA_APPLE_TOUCH_ICON_PATH,
  PWA_ICON_192_PATH,
  PWA_ICON_512_PATH,
  PWA_ICON_SVG,
  PWA_ICON_SVG_PATH,
  PWA_MANIFEST_JSON,
  PWA_MANIFEST_PATH,
  PWA_SERVICE_WORKER_JS,
  PWA_SERVICE_WORKER_PATH,
  getPwaIconPng,
} from "./pwa-assets.js"
import {
  requireWebHostSessionToken,
  webHostSessionCookie
} from "./session-token.js"
import type { WebNodeRequestHandlerOptions } from "./types.js"
import { handleAttachmentUpload } from "./routes/attachment.js"
import {
  handleAudioTranscription,
  handleAudioTranscriptionConfigRead,
  handleAudioTranscriptionConfigSave,
} from "./routes/audio-transcription.js"
import {
  handleAudioSpeechConfigRead,
  handleAudioSpeechConfigSave,
  handleAudioSpeechSynthesize,
} from "./routes/audio-speech.js"
import { handleCapabilitySetup } from "./routes/capability.js"
import { handleProviderManagement } from "./routes/providers.js"
import {
  handleLocalProviderDiscovery,
  handleProviderModelDiscovery,
} from "./routes/provider-models.js"
import { handleMcpSettings } from "./routes/mcp.js"
import { handleChannelSettings } from "./routes/channels.js"

export interface WebRequestContext {
  readonly controller: Controller
  readonly surfaceEvents: WebNodeRequestHandlerOptions["surfaceEvents"]
  readonly attachments: WebNodeRequestHandlerOptions["attachments"]
  readonly resourceDeliveries: WebNodeRequestHandlerOptions["resourceDeliveries"]
  readonly providers?: WebNodeRequestHandlerOptions["providers"]
  readonly modelCatalog?: WebNodeRequestHandlerOptions["modelCatalog"]
  readonly capabilitySetup?: WebNodeRequestHandlerOptions["capabilitySetup"]
  readonly skillLibrary?: WebNodeRequestHandlerOptions["skillLibrary"]
  readonly skillSettingsPath?: string
  readonly mcpSettings?: WebNodeRequestHandlerOptions["mcpSettings"]
  readonly audioTranscription?: WebNodeRequestHandlerOptions["audioTranscription"]
  readonly audioSpeech?: WebNodeRequestHandlerOptions["audioSpeech"]
  readonly channels?: WebNodeRequestHandlerOptions["channels"]
  readonly browserAssets: NonNullable<
    WebNodeRequestHandlerOptions["browserAssets"]
  >
  readonly requestPath: string
  readonly maxBodyBytes: number
  readonly attachmentPath: string
  readonly resourceDeliveryPreparePath: string
  readonly resourceDeliveryPath: string
  readonly resourceDeliveryAudience: string
  readonly eventStreamPath: string
  readonly providerManagementPath?: string
  readonly modelCatalogRefreshPath?: string
  readonly capabilitySetupPath?: string
  readonly mcpSettingsPath?: string
  readonly audioTranscriptionPath?: string
  readonly audioSpeechPath?: string
  readonly channelSettingsPath?: string
  readonly maxAttachmentBytes: number
  readonly hostSessionToken: string
  readonly windowChrome: NonNullable<
    WebNodeRequestHandlerOptions["windowChrome"]
  >
  readonly activeStreams: Set<WebEventStreamConnection>
  readonly request: IncomingMessage
  readonly response: ServerResponse
}

export async function routeWebRequest(request: WebRequestContext): Promise<void> {
  const path = new URL(
    request.request.url ?? "/",
    "http://127.0.0.1"
  ).pathname
  try {
    if (request.request.method === "GET" && path === "/") {
      request.response.setHeader(
        "set-cookie",
        webHostSessionCookie(request.hostSessionToken)
      )
      sendHtml(
        request.response,
        renderDocument({
          requestPath: request.requestPath,
          eventStreamPath: request.eventStreamPath,
          attachmentPath: request.attachmentPath,
          resourceDeliveryPreparePath: request.resourceDeliveryPreparePath,
          ...(request.providerManagementPath === undefined
            ? {}
            : { providerManagementPath: request.providerManagementPath }),
          ...(request.modelCatalogRefreshPath === undefined
            ? {}
            : { modelCatalogRefreshPath: request.modelCatalogRefreshPath }),
          ...(request.capabilitySetupPath === undefined
            ? {}
            : { capabilitySetupPath: request.capabilitySetupPath }),
          ...(request.skillSettingsPath === undefined ? {} : { skillSettingsPath: request.skillSettingsPath }),
          ...(request.mcpSettingsPath === undefined
            ? {}
            : { mcpSettingsPath: request.mcpSettingsPath }),
          ...(request.audioTranscriptionPath === undefined
            ? {}
            : { audioTranscriptionPath: request.audioTranscriptionPath }),
          ...(request.audioSpeechPath === undefined
            ? {}
            : { audioSpeechPath: request.audioSpeechPath }),
          ...(request.channelSettingsPath === undefined
            ? {}
            : { channelSettingsPath: request.channelSettingsPath }),
          hostSessionToken: request.hostSessionToken,
          windowChrome: request.windowChrome,
          ...(request.browserAssets.scriptModule ? { scriptModule: true } : {})
        })
      )
      return
    }
    if (request.request.method === "GET" && tryServePwaAsset(path, request.response)) {
      return
    }
    if (request.request.method === "GET" && tryServeBrowserAsset(path, request.browserAssets, request.response)) {
      return
    }
    if (path === request.eventStreamPath) {
      if (request.request.method !== "GET") {
        methodNotAllowed(
          request.response,
          "assistant event stream endpoint requires GET"
        )
        return
      }
      requireHostSession(request)
      const cursor = parseWebEventStreamCursor(
        request.request.headers["last-event-id"]
      )
      if (!cursor.ok) {
        sendJson(request.response, 400, {
          ok: false,
          error: {
            code: "invalid_event_cursor",
            message: cursor.message
          }
        })
        return
      }
      const connection = createWebEventStream({
        source: request.surfaceEvents,
        request: request.request,
        response: request.response,
        ...(cursor.cursor === undefined ? {} : { cursor: cursor.cursor })
      })
      request.activeStreams.add(connection)
      void connection.closed.then(() => {
        request.activeStreams.delete(connection)
      })
      return
    }
    if (
      request.providerManagementPath !== undefined &&
      path === `${request.providerManagementPath}/local`
    ) {
      if (request.request.method !== "GET") {
        methodNotAllowed(request.response, "assistant local provider discovery endpoint requires GET")
        return
      }
      requireHostSession(request)
      await handleLocalProviderDiscovery(request)
      return
    }
    if (
      request.providerManagementPath !== undefined &&
      path === `${request.providerManagementPath}/models`
    ) {
      if (request.request.method !== "POST") {
        methodNotAllowed(request.response, "assistant provider model discovery endpoint requires POST")
        return
      }
      requireHostSession(request)
      await handleProviderModelDiscovery(request)
      return
    }
    if (
      request.providerManagementPath !== undefined &&
      path === request.providerManagementPath
    ) {
      if (
        request.request.method !== "GET" &&
        request.request.method !== "POST" &&
        request.request.method !== "DELETE"
      ) {
        methodNotAllowed(
          request.response,
          "assistant provider management endpoint requires GET, POST, or DELETE"
        )
        return
      }
      requireHostSession(request)
      await handleProviderManagement(request)
      return
    }
    if (request.skillSettingsPath !== undefined && path === request.skillSettingsPath) {
      if (request.request.method !== "POST") { methodNotAllowed(request.response, "Skill settings requires POST"); return; }
      requireHostSession(request);
      await handleSkillSettings({ ...(request.skillLibrary === undefined ? {} : { library: request.skillLibrary }), request: request.request, response: request.response });
      return;
    }
    if (
      request.mcpSettingsPath !== undefined &&
      path === request.mcpSettingsPath
    ) {
      if (
        request.request.method !== "GET" &&
        request.request.method !== "POST"
      ) {
        methodNotAllowed(
          request.response,
          "MCP settings endpoint requires GET or POST"
        )
        return
      }
      requireHostSession(request)
      await handleMcpSettings({
        ...(request.mcpSettings === undefined
          ? {}
          : { settings: request.mcpSettings }),
        maxBodyBytes: request.maxBodyBytes,
        request: request.request,
        response: request.response,
      })
      return
    }
    if (
      request.channelSettingsPath !== undefined &&
      path === request.channelSettingsPath
    ) {
      if (
        request.request.method !== "GET" &&
        request.request.method !== "POST"
      ) {
        methodNotAllowed(
          request.response,
          "Channel settings endpoint requires GET or POST"
        )
        return
      }
      requireHostSession(request)
      await handleChannelSettings({
        ...(request.channels === undefined ? {} : { channels: request.channels }),
        maxBodyBytes: request.maxBodyBytes,
        request: request.request,
        response: request.response,
      })
      return
    }
    if (
      request.modelCatalogRefreshPath !== undefined &&
      path === request.modelCatalogRefreshPath
    ) {
      if (request.request.method !== "POST" && request.request.method !== "GET") {
        methodNotAllowed(
          request.response,
          "assistant model catalog endpoint requires GET or POST"
        )
        return
      }
      requireHostSession(request)
      if (request.modelCatalog === undefined) {
        throw new Error("model catalog refresh route is missing its commands")
      }
      await handleLocalModelCatalogRefresh({
        controller: request.controller,
        commands: request.modelCatalog,
        maxBodyBytes: request.maxBodyBytes,
        request: request.request,
        response: request.response
      })
      return
    }
    if (
      request.capabilitySetupPath !== undefined &&
      path === request.capabilitySetupPath
    ) {
      if (request.request.method !== "POST") {
        methodNotAllowed(
          request.response,
          "assistant capability setup endpoint requires POST"
        )
        return
      }
      requireHostSession(request)
      await handleCapabilitySetup(request)
      return
    }
    if (path === request.attachmentPath) {
      if (request.request.method !== "POST") {
        methodNotAllowed(
          request.response,
          "assistant attachment endpoint requires POST"
        )
        return
      }
      requireHostSession(request)
      await handleAttachmentUpload(request)
      return
    }
    if (
      request.audioTranscriptionPath !== undefined &&
      path === request.audioTranscriptionPath
    ) {
      if (
        request.request.method !== "GET" &&
        request.request.method !== "PUT" &&
        request.request.method !== "POST"
      ) {
        methodNotAllowed(
          request.response,
          "assistant audio transcription endpoint requires GET, PUT, or POST"
        )
        return
      }
      requireHostSession(request)
      if (request.audioTranscription === undefined) {
        throw new Error("audio transcription route is missing its port")
      }
      if (request.request.method === "GET") {
        await handleAudioTranscriptionConfigRead({
          audioTranscription: request.audioTranscription,
          response: request.response,
        })
        return
      }
      if (request.request.method === "PUT") {
        await handleAudioTranscriptionConfigSave({
          audioTranscription: request.audioTranscription,
          maxBodyBytes: request.maxBodyBytes,
          request: request.request,
          response: request.response,
        })
        return
      }
      await handleAudioTranscription({
        audioTranscription: request.audioTranscription,
        request: request.request,
        response: request.response,
      })
      return
    }
    if (
      request.audioSpeechPath !== undefined &&
      path === request.audioSpeechPath
    ) {
      if (
        request.request.method !== "GET" &&
        request.request.method !== "PUT" &&
        request.request.method !== "POST"
      ) {
        methodNotAllowed(
          request.response,
          "assistant audio speech endpoint requires GET, PUT, or POST"
        )
        return
      }
      requireHostSession(request)
      if (request.audioSpeech === undefined) {
        throw new Error("audio speech route is missing its port")
      }
      if (request.request.method === "GET") {
        await handleAudioSpeechConfigRead({
          audioSpeech: request.audioSpeech,
          response: request.response,
        })
        return
      }
      if (request.request.method === "PUT") {
        await handleAudioSpeechConfigSave({
          audioSpeech: request.audioSpeech,
          maxBodyBytes: request.maxBodyBytes,
          request: request.request,
          response: request.response,
        })
        return
      }
      await handleAudioSpeechSynthesize({
        audioSpeech: request.audioSpeech,
        maxBodyBytes: request.maxBodyBytes,
        request: request.request,
        response: request.response,
      })
      return
    }
    if (path === request.resourceDeliveryPreparePath) {
      if (request.request.method !== "POST") {
        methodNotAllowed(
          request.response,
          "assistant resource delivery prepare endpoint requires POST"
        )
        return
      }
      requireHostSession(request)
      await handleResourceDeliveryPrepare({
        deliveries: request.resourceDeliveries,
        audience: request.resourceDeliveryAudience,
        deliveryPath: request.resourceDeliveryPath,
        maxBodyBytes: request.maxBodyBytes,
        request: request.request,
        response: request.response
      })
      return
    }
    if (path === request.resourceDeliveryPath) {
      if (
        request.request.method !== "GET" &&
        request.request.method !== "HEAD" &&
        request.request.method !== "DELETE"
      ) {
        methodNotAllowed(
          request.response,
          "assistant resource delivery endpoint requires GET, HEAD, or DELETE"
        )
        return
      }
      await handleResourceDelivery({
        deliveries: request.resourceDeliveries,
        expectedHostSessionToken: request.hostSessionToken,
        request: request.request,
        response: request.response
      })
      return
    }
    if (path === request.requestPath && request.request.method !== "POST") {
      methodNotAllowed(
        request.response,
        "web application request endpoint requires POST"
      )
      return
    }
    if (path !== request.requestPath) {
      sendJson(request.response, 404, {
        ok: false,
        error: {
          code: "not_found",
          message: "web application route was not found"
        }
      })
      return
    }

    requireHostSession(request)
    const body = await readJsonBody(request.request, request.maxBodyBytes)
    const response = await handleRequest(request.controller, body)
    sendJson(request.response, 200, response)
  } catch (error) {
    const normalized = normalizeHttpError(error)
    if (normalized.totalSizeBytes !== undefined) {
      request.response.setHeader(
        "content-range",
        `bytes */${normalized.totalSizeBytes}`
      )
    }
    sendJson(request.response, normalized.statusCode, {
      ok: false,
      error: {
        code: normalized.code,
        message: normalized.message
      }
    })
  }
}

function requireHostSession(request: WebRequestContext): void {
  requireWebHostSessionToken({
    request: request.request,
    expected: request.hostSessionToken
  })
}

const SAFE_CHUNK_PATH = /^\/assets\/chunks\/[A-Za-z0-9._-]+\.js$/

export function tryServeBrowserAsset(
  path: string,
  browserAssets: WebRequestContext["browserAssets"],
  response: ServerResponse,
): boolean {
  if (path === CLIENT_SCRIPT_PATH) {
    const content = browserAssets.readAsset?.(path) ?? browserAssets.clientScript
    sendJavascript(response, content)
    return true
  }
  if (path === STYLESHEET_PATH) {
    const content = browserAssets.readAsset?.(path) ?? browserAssets.stylesheet
    sendCss(response, content)
    return true
  }
  if (path === DIAGRAM_SCRIPT_PATH) {
    const content = browserAssets.readAsset?.(path) ?? browserAssets.diagramScript
    sendDiagramScript(response, content)
    return true
  }
  if (SAFE_CHUNK_PATH.test(path) && browserAssets.readAsset !== undefined) {
    const content = browserAssets.readAsset(path)
    if (content !== null) {
      sendJavascript(response, content)
      return true
    }
  }
  if (path === "/assets/diagram.html") {
    sendDiagramDocument(response)
    return true
  }
  if (path === "/assets/card-sandbox.html") {
    sendCardSandboxDocument(response)
    return true
  }
  if (browserAssets.terminalFrame) {
    const frame = browserAssets.terminalFrame
    if (path === "/assets/terminal.html") {
      sendTerminalDocument(response)
      return true
    }
    if (path === "/assets/terminal.js") {
      const content = browserAssets.readAsset?.(path) ?? frame.script
      sendDiagramScript(response, content)
      return true
    }
    if (path === "/assets/terminal.css") {
      const content = browserAssets.readAsset?.(path) ?? frame.stylesheet
      sendTerminalCss(response, content)
      return true
    }
  }
  return false
}

export function tryServePwaAsset(path: string, response: ServerResponse): boolean {
  if (path === PWA_MANIFEST_PATH) {
    sendManifest(response, PWA_MANIFEST_JSON)
    return true
  }
  if (path === PWA_SERVICE_WORKER_PATH) {
    sendServiceWorker(response, PWA_SERVICE_WORKER_JS)
    return true
  }
  if (path === PWA_ICON_SVG_PATH) {
    sendSvg(response, PWA_ICON_SVG)
    return true
  }
  if (path === PWA_APPLE_TOUCH_ICON_PATH) {
    sendPng(response, getPwaIconPng(180))
    return true
  }
  if (path === PWA_ICON_192_PATH) {
    sendPng(response, getPwaIconPng(192))
    return true
  }
  if (path === PWA_ICON_512_PATH) {
    sendPng(response, getPwaIconPng(512))
    return true
  }
  return false
}

function methodNotAllowed(response: ServerResponse, message: string): void {
  sendJson(response, 405, {
    ok: false,
    error: { code: "method_not_allowed", message }
  })
}
