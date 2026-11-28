import { sendTerminalDocument, sendTerminalCss } from "./response.js";
import { handleSkillSettings } from "./routes/skills.js";
import type { IncomingMessage, ServerResponse } from "node:http"
import { handleRequest, type Controller } from "@wanex/assistant-ui"
import {
  CLIENT_SCRIPT_PATH,
  DIAGRAM_SCRIPT_PATH,
  STYLESHEET_PATH,
  TREE_QR_SCRIPT_PATH,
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
    if (
      await tryRouteAssistantCoreEndpoints({
        path,
        controller: request.controller,
        surfaceEvents: request.surfaceEvents,
        attachments: request.attachments,
        resourceDeliveries: request.resourceDeliveries,
        ...(request.audioTranscription === undefined
          ? {}
          : { audioTranscription: request.audioTranscription }),
        ...(request.audioSpeech === undefined ? {} : { audioSpeech: request.audioSpeech }),
        requestPath: request.requestPath,
        attachmentPath: request.attachmentPath,
        resourceDeliveryPreparePath: request.resourceDeliveryPreparePath,
        resourceDeliveryPath: request.resourceDeliveryPath,
        resourceDeliveryAudience: request.resourceDeliveryAudience,
        eventStreamPath: request.eventStreamPath,
        ...(request.audioTranscriptionPath === undefined
          ? {}
          : { audioTranscriptionPath: request.audioTranscriptionPath }),
        ...(request.audioSpeechPath === undefined
          ? {}
          : { audioSpeechPath: request.audioSpeechPath }),
        maxBodyBytes: request.maxBodyBytes,
        maxAttachmentBytes: request.maxAttachmentBytes,
        hostSessionToken: request.hostSessionToken,
        allowAudioConfigWrite: true,
        registerStream: (connection) => {
          request.activeStreams.add(connection)
          void connection.closed.then(() => {
            request.activeStreams.delete(connection)
          })
        },
        request: request.request,
        response: request.response,
      })
    ) {
      return
    }
    const adminRoutes: readonly {
      readonly match: boolean
      readonly methods: readonly string[]
      readonly methodError: string
      readonly handle: () => Promise<void>
    }[] = [
      {
        match:
          request.providerManagementPath !== undefined &&
          path === `${request.providerManagementPath}/local`,
        methods: ["GET"],
        methodError: "assistant local provider discovery endpoint requires GET",
        handle: () => handleLocalProviderDiscovery(request),
      },
      {
        match:
          request.providerManagementPath !== undefined &&
          path === `${request.providerManagementPath}/models`,
        methods: ["POST"],
        methodError: "assistant provider model discovery endpoint requires POST",
        handle: () => handleProviderModelDiscovery(request),
      },
      {
        match:
          request.providerManagementPath !== undefined &&
          path === request.providerManagementPath,
        methods: ["GET", "POST", "DELETE"],
        methodError: "assistant provider management endpoint requires GET, POST, or DELETE",
        handle: () => handleProviderManagement(request),
      },
      {
        match: request.skillSettingsPath !== undefined && path === request.skillSettingsPath,
        methods: ["POST"],
        methodError: "Skill settings requires POST",
        handle: () =>
          handleSkillSettings({
            ...(request.skillLibrary === undefined ? {} : { library: request.skillLibrary }),
            request: request.request,
            response: request.response,
          }),
      },
      {
        match: request.mcpSettingsPath !== undefined && path === request.mcpSettingsPath,
        methods: ["GET", "POST"],
        methodError: "MCP settings endpoint requires GET or POST",
        handle: () =>
          handleMcpSettings({
            ...(request.mcpSettings === undefined ? {} : { settings: request.mcpSettings }),
            maxBodyBytes: request.maxBodyBytes,
            request: request.request,
            response: request.response,
          }),
      },
      {
        match: request.channelSettingsPath !== undefined && path === request.channelSettingsPath,
        methods: ["GET", "POST"],
        methodError: "Channel settings endpoint requires GET or POST",
        handle: () =>
          handleChannelSettings({
            ...(request.channels === undefined ? {} : { channels: request.channels }),
            maxBodyBytes: request.maxBodyBytes,
            request: request.request,
            response: request.response,
          }),
      },
      {
        match:
          request.modelCatalogRefreshPath !== undefined &&
          path === request.modelCatalogRefreshPath,
        methods: ["GET", "POST"],
        methodError: "assistant model catalog endpoint requires GET or POST",
        handle: async () => {
          if (request.modelCatalog === undefined) {
            throw new Error("model catalog refresh route is missing its commands")
          }
          await handleLocalModelCatalogRefresh({
            controller: request.controller,
            commands: request.modelCatalog,
            maxBodyBytes: request.maxBodyBytes,
            request: request.request,
            response: request.response,
          })
        },
      },
      {
        match: request.capabilitySetupPath !== undefined && path === request.capabilitySetupPath,
        methods: ["POST"],
        methodError: "assistant capability setup endpoint requires POST",
        handle: () => handleCapabilitySetup(request),
      },
    ]

    for (const route of adminRoutes) {
      if (!route.match) continue
      if (!route.methods.includes(request.request.method ?? "")) {
        methodNotAllowed(request.response, route.methodError)
        return
      }
      requireHostSession(request)
      await route.handle()
      return
    }
    sendJson(request.response, 404, {
      ok: false,
      error: {
        code: "not_found",
        message: "web application route was not found"
      }
    })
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

export interface AssistantCoreRouteOptions {
  readonly path: string
  readonly controller: Controller
  readonly surfaceEvents: WebNodeRequestHandlerOptions["surfaceEvents"]
  readonly attachments: WebNodeRequestHandlerOptions["attachments"]
  readonly resourceDeliveries: WebNodeRequestHandlerOptions["resourceDeliveries"]
  readonly audioTranscription?: WebNodeRequestHandlerOptions["audioTranscription"]
  readonly audioSpeech?: WebNodeRequestHandlerOptions["audioSpeech"]
  readonly requestPath: string
  readonly attachmentPath: string
  readonly resourceDeliveryPreparePath: string
  readonly resourceDeliveryPath: string
  readonly resourceDeliveryAudience: string
  readonly eventStreamPath: string
  readonly audioTranscriptionPath?: string
  readonly audioSpeechPath?: string
  readonly maxBodyBytes: number
  readonly maxAttachmentBytes: number
  readonly hostSessionToken: string
  readonly allowAudioConfigWrite: boolean
  readonly registerStream: (connection: WebEventStreamConnection) => void
  readonly request: IncomingMessage
  readonly response: ServerResponse
}

/**
 * Shared authenticated assistant endpoints composed by both the desktop/web host
 * (`routeWebRequest`) and LAN mobile access (`mobile-access.ts`).
 */
export async function tryRouteAssistantCoreEndpoints(
  options: AssistantCoreRouteOptions
): Promise<boolean> {
  const { path, request, response } = options
  const requireSession = (): void => {
    requireWebHostSessionToken({ request, expected: options.hostSessionToken })
  }

  if (path === options.eventStreamPath) {
    if (request.method !== "GET") {
      methodNotAllowed(response, "assistant event stream endpoint requires GET")
      return true
    }
    requireSession()
    const cursor = parseWebEventStreamCursor(request.headers["last-event-id"])
    if (!cursor.ok) {
      sendJson(response, 400, {
        ok: false,
        error: { code: "invalid_event_cursor", message: cursor.message },
      })
      return true
    }
    const connection = createWebEventStream({
      source: options.surfaceEvents,
      request,
      response,
      ...(cursor.cursor === undefined ? {} : { cursor: cursor.cursor }),
    })
    options.registerStream(connection)
    return true
  }

  if (path === options.attachmentPath) {
    if (request.method !== "POST") {
      methodNotAllowed(response, "assistant attachment endpoint requires POST")
      return true
    }
    requireSession()
    await handleAttachmentUpload({
      controller: options.controller,
      attachments: options.attachments,
      maxAttachmentBytes: options.maxAttachmentBytes,
      request,
      response,
    })
    return true
  }

  if (
    options.audioTranscriptionPath !== undefined &&
    path === options.audioTranscriptionPath
  ) {
    return await routeAudioEndpoint({
      request,
      response,
      requireSession,
      allowConfigWrite: options.allowAudioConfigWrite,
      port: options.audioTranscription,
      missingPortMessage: "audio transcription route is missing its port",
      methodError: "assistant audio transcription endpoint requires GET, PUT, or POST",
      mobileForbiddenMessage: "Voice input settings can only be changed on Desktop.",
      onRead: (port) => handleAudioTranscriptionConfigRead({ audioTranscription: port, response }),
      onSave: (port) =>
        handleAudioTranscriptionConfigSave({
          audioTranscription: port,
          maxBodyBytes: options.maxBodyBytes,
          request,
          response,
        }),
      onPost: (port) =>
        handleAudioTranscription({ audioTranscription: port, request, response }),
    })
  }

  if (options.audioSpeechPath !== undefined && path === options.audioSpeechPath) {
    return await routeAudioEndpoint({
      request,
      response,
      requireSession,
      allowConfigWrite: options.allowAudioConfigWrite,
      port: options.audioSpeech,
      missingPortMessage: "audio speech route is missing its port",
      methodError: "assistant audio speech endpoint requires GET, PUT, or POST",
      mobileForbiddenMessage: "Voice output settings can only be changed on Desktop.",
      onRead: (port) => handleAudioSpeechConfigRead({ audioSpeech: port, response }),
      onSave: (port) =>
        handleAudioSpeechConfigSave({
          audioSpeech: port,
          maxBodyBytes: options.maxBodyBytes,
          request,
          response,
        }),
      onPost: (port) =>
        handleAudioSpeechSynthesize({
          audioSpeech: port,
          maxBodyBytes: options.maxBodyBytes,
          request,
          response,
        }),
    })
  }

  if (path === options.resourceDeliveryPreparePath) {
    if (request.method !== "POST") {
      methodNotAllowed(
        response,
        "assistant resource delivery prepare endpoint requires POST"
      )
      return true
    }
    requireSession()
    await handleResourceDeliveryPrepare({
      deliveries: options.resourceDeliveries,
      audience: options.resourceDeliveryAudience,
      deliveryPath: options.resourceDeliveryPath,
      maxBodyBytes: options.maxBodyBytes,
      request,
      response,
    })
    return true
  }

  if (path === options.resourceDeliveryPath) {
    if (
      request.method !== "GET" &&
      request.method !== "HEAD" &&
      request.method !== "DELETE"
    ) {
      methodNotAllowed(
        response,
        "assistant resource delivery endpoint requires GET, HEAD, or DELETE"
      )
      return true
    }
    await handleResourceDelivery({
      deliveries: options.resourceDeliveries,
      expectedHostSessionToken: options.hostSessionToken,
      request,
      response,
    })
    return true
  }

  if (path === options.requestPath) {
    if (request.method !== "POST") {
      methodNotAllowed(response, "web application request endpoint requires POST")
      return true
    }
    requireSession()
    const body = await readJsonBody(request, options.maxBodyBytes)
    const result = await handleRequest(options.controller, body)
    sendJson(response, 200, result)
    return true
  }

  return false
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
  if (path === TREE_QR_SCRIPT_PATH) {
    const content = browserAssets.readAsset?.(path) ?? browserAssets.treeQrScript
    if (content !== null && content !== undefined && content.length > 0) {
      sendJavascript(response, content)
      return true
    }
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

async function routeAudioEndpoint<TPort>(options: {
  readonly request: IncomingMessage
  readonly response: ServerResponse
  readonly requireSession: () => void
  readonly allowConfigWrite: boolean
  readonly port: TPort | undefined
  readonly missingPortMessage: string
  readonly methodError: string
  readonly mobileForbiddenMessage: string
  readonly onRead: (port: TPort) => Promise<void>
  readonly onSave: (port: TPort) => Promise<void>
  readonly onPost: (port: TPort) => Promise<void>
}): Promise<boolean> {
  const { request, response, port } = options
  if (!options.allowConfigWrite) {
    if (port === undefined) return false
    if (request.method === "GET") {
      options.requireSession()
      await options.onRead(port)
      return true
    }
    if (request.method === "POST") {
      options.requireSession()
      await options.onPost(port)
      return true
    }
    sendJson(response, 403, {
      ok: false,
      error: {
        code: "mobile_admin_forbidden",
        message: options.mobileForbiddenMessage,
      },
    })
    return true
  }
  if (
    request.method !== "GET" &&
    request.method !== "PUT" &&
    request.method !== "POST"
  ) {
    methodNotAllowed(response, options.methodError)
    return true
  }
  options.requireSession()
  if (port === undefined) {
    throw new Error(options.missingPortMessage)
  }
  if (request.method === "GET") {
    await options.onRead(port)
  } else if (request.method === "PUT") {
    await options.onSave(port)
  } else {
    await options.onPost(port)
  }
  return true
}
