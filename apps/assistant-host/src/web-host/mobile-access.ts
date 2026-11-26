import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { handleRequest, type Controller } from "@wanex/assistant-ui";
import type { SurfaceClient } from "@wanex/assistant/surface";
import type { JsonValue } from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";
import type { LocalAudioTranscriptionPort } from "../provider/audio-transcription.js";
import type { LocalAudioSpeechPort } from "../provider/audio-speech.js";
import type { LocalAttachmentUploadPort } from "../resources/attachment.js";
import type { ResourceDeliveryPort } from "../resources/delivery.js";
import {
  CLIENT_SCRIPT_PATH,
  DIAGRAM_SCRIPT_PATH,
  STYLESHEET_PATH,
  renderDocument,
} from "./browser-client.js";
import {
  createWebEventStream,
  parseWebEventStreamCursor,
  type WebEventStreamConnection,
} from "./event-stream.js";
import { normalizeHttpError } from "./http-error.js";
import {
  PWA_APPLE_TOUCH_ICON_PATH,
  PWA_ICON_SVG_PATH,
  PWA_MANIFEST_PATH,
} from "./pwa-assets.js";
import { readJsonBody } from "./request-body.js";
import { handleResourceDelivery, handleResourceDeliveryPrepare } from "./resource-delivery.js";
import {
  sendCardSandboxDocument,
  sendCss,
  sendDiagramDocument,
  sendDiagramScript,
  sendHtml,
  sendJavascript,
  sendJson,
  sendTerminalCss,
  sendTerminalDocument,
} from "./response.js";
import { handleAttachmentUpload, normalizeMaxAttachmentBytes } from "./routes/attachment.js";
import {
  handleAudioTranscription,
  handleAudioTranscriptionConfigRead,
} from "./routes/audio-transcription.js";
import {
  handleAudioSpeechConfigRead,
  handleAudioSpeechSynthesize,
} from "./routes/audio-speech.js";
import { tryServePwaAsset } from "./router.js";
import { requireWebHostSessionToken, webHostSessionCookie } from "./session-token.js";
import type { WebBrowserAssets } from "./types.js";

export const MOBILE_ACCESS_CONFIG_KEY = "assistant.mobile_access.config.v1";
export const MOBILE_ACCESS_DEVICES_KEY = "assistant.mobile_access.devices.v1";
export const DEFAULT_MOBILE_ACCESS_PORT = 18790;

const MOBILE_DEVICE_COOKIE_NAME = "wanex_mobile_device";
const MOBILE_DEVICE_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const PAIRING_TTL_MS = 5 * 60 * 1000;
const PAIRING_MAX_ATTEMPTS = 5;
const MAX_PAIRED_DEVICES = 32;
const LAST_SEEN_TOUCH_INTERVAL_MS = 60_000;

const REQUEST_PATH = "/wanex/assistant/request";
const ATTACHMENT_PATH = "/wanex/assistant/attachment";
const RESOURCE_DELIVERY_PREPARE_PATH = "/wanex/assistant/resource-delivery/prepare";
const RESOURCE_DELIVERY_PATH = "/wanex/assistant/resource-delivery";
const AUDIO_TRANSCRIPTION_PATH = "/wanex/assistant/audio-transcribe";
const AUDIO_SPEECH_PATH = "/wanex/assistant/audio-speech";
const EVENT_STREAM_PATH = "/wanex/assistant/events";
const PAIR_PAGE_PATH = "/pair";
const PAIR_API_PATH = "/wanex/mobile/pair";
const LOGOUT_API_PATH = "/wanex/mobile/logout";
const PAIR_SCRIPT_PATH = "/assets/pair.js";
const PAIR_STYLE_PATH = "/assets/pair.css";

export interface MobileLanAddress {
  readonly interfaceName: string;
  readonly address: string;
}

export interface MobilePairedDeviceView {
  readonly deviceId: string;
  readonly name: string;
  readonly createdAt: number;
  readonly lastSeenAt: number;
}

export interface MobileAccessState {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly port?: number;
  readonly lanAddresses: readonly MobileLanAddress[];
  readonly urls: readonly string[];
  readonly devices: readonly MobilePairedDeviceView[];
  readonly error?: string;
}

export interface MobilePairingChallenge {
  readonly challengeId: string;
  readonly code: string;
  readonly pairUrl: string;
  readonly originUrl: string;
  readonly expiresAt: number;
}

export interface LocalMobileAccessPort {
  restore(): Promise<MobileAccessState>;
  readState(): Promise<MobileAccessState>;
  setEnabled(enabled: boolean): Promise<MobileAccessState>;
  createPairing(options?: { readonly hostAddress?: string }): Promise<MobilePairingChallenge>;
  revokeDevice(deviceId: string): Promise<MobileAccessState>;
  subscribe(listener: (state: MobileAccessState) => void): () => void;
  close(): Promise<void>;
}

interface StoredMobileConfig {
  readonly enabled: boolean;
  readonly port?: number;
}

interface StoredMobileDevice {
  readonly deviceId: string;
  readonly name: string;
  readonly tokenHash: string;
  readonly createdAt: number;
  readonly lastSeenAt: number;
}

interface ActivePairingChallenge {
  readonly challengeId: string;
  readonly token: string;
  readonly code: string;
  readonly expiresAt: number;
  remainingAttempts: number;
}

export interface CreateLocalMobileAccessOptions {
  readonly controller: Controller;
  readonly surfaceEvents: Pick<SurfaceClient, "readSurfaceEvents" | "subscribeSurfaceEvents">;
  readonly attachments: LocalAttachmentUploadPort;
  readonly resourceDeliveries: ResourceDeliveryPort;
  readonly audioTranscription?: LocalAudioTranscriptionPort;
  readonly audioSpeech?: LocalAudioSpeechPort;
  readonly storage: Pick<CoreStore, "getConfigEntry" | "compareAndApplyConfigMutations">;
  readonly browserAssets: WebBrowserAssets;
  readonly maxBodyBytes?: number;
  readonly maxAttachmentBytes?: number;
  /** Override bind hostname (defaults to "0.0.0.0"; tests may bind "127.0.0.1"). */
  readonly bindHostname?: string;
  /** Override default port (defaults to 18790; tests may pass 0). */
  readonly defaultPort?: number;
  /** Override LAN address discovery (for deterministic tests). */
  readonly discoverLanAddresses?: () => readonly MobileLanAddress[];
}

export function discoverLanAddresses(): readonly MobileLanAddress[] {
  const interfaces = networkInterfaces();
  const candidates: MobileLanAddress[] = [];
  for (const [interfaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (entry.address.startsWith("169.254.") || entry.address === "0.0.0.0") continue;
      candidates.push({ interfaceName, address: entry.address });
    }
  }
  candidates.sort((a, b) => lanPriority(a) - lanPriority(b));
  const seen = new Set<string>();
  return candidates.filter((item) => {
    if (seen.has(item.address)) return false;
    seen.add(item.address);
    return true;
  });
}

function lanPriority(item: MobileLanAddress): number {
  let score = 50;
  const name = item.interfaceName.toLowerCase();
  if (/^(en0|en1|wlan|wi-?fi|eth0|ethernet)/.test(name)) score -= 20;
  if (/^(docker|br-|veth|vmnet|utun|tailscale|lo|bridge|awdl|llw)/.test(name)) score += 30;
  if (item.address.startsWith("192.168.")) score -= 15;
  else if (item.address.startsWith("10.")) score -= 10;
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(item.address)) score -= 8;
  return score;
}

export function createLocalMobileAccessPort(
  options: CreateLocalMobileAccessOptions,
): LocalMobileAccessPort {
  const bindHostname = options.bindHostname ?? "0.0.0.0";
  const defaultPort = options.defaultPort ?? DEFAULT_MOBILE_ACCESS_PORT;
  const maxBodyBytes = options.maxBodyBytes ?? 64 * 1024;
  const maxAttachmentBytes = normalizeMaxAttachmentBytes(options.maxAttachmentBytes);
  const getLanAddresses = options.discoverLanAddresses ?? discoverLanAddresses;
  const csrfSecret = randomBytes(32);

  let server: Server | undefined;
  let boundPort: number | undefined;
  let lastError: string | undefined;
  let activeChallenge: ActivePairingChallenge | undefined;
  let cachedDevices: readonly StoredMobileDevice[] = [];
  let closed = false;
  const activeStreamsByDevice = new Map<string, Set<WebEventStreamConnection>>();
  const listeners = new Set<(state: MobileAccessState) => void>();
  const lastTouchWriteByDevice = new Map<string, number>();

  async function readStoredConfig(): Promise<{
    readonly config: StoredMobileConfig;
    readonly revision: number | null;
  }> {
    const entry = await options.storage.getConfigEntry(MOBILE_ACCESS_CONFIG_KEY);
    if (entry === null) {
      return { config: { enabled: false }, revision: null };
    }
    return { config: parseStoredConfig(entry.value), revision: entry.revision };
  }

  async function writeStoredConfig(next: StoredMobileConfig): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { revision } = await readStoredConfig();
      const persisted: JsonValue = {
        enabled: next.enabled,
        ...(next.port === undefined ? {} : { port: next.port }),
      };
      const result = await options.storage.compareAndApplyConfigMutations({
        conditions: [{ key: MOBILE_ACCESS_CONFIG_KEY, expectedRevision: revision }],
        puts: [{ key: MOBILE_ACCESS_CONFIG_KEY, value: persisted }],
        deletes: [],
      });
      if (result.kind === "applied") return;
    }
    throw new Error("Mobile access configuration changed concurrently.");
  }

  async function readStoredDevices(): Promise<{
    readonly devices: readonly StoredMobileDevice[];
    readonly revision: number | null;
  }> {
    const entry = await options.storage.getConfigEntry(MOBILE_ACCESS_DEVICES_KEY);
    if (entry === null) {
      cachedDevices = [];
      return { devices: [], revision: null };
    }
    const parsed = parseStoredDevices(entry.value);
    cachedDevices = parsed;
    return { devices: parsed, revision: entry.revision };
  }

  async function mutateDevices(
    transform: (current: readonly StoredMobileDevice[]) => readonly StoredMobileDevice[],
  ): Promise<readonly StoredMobileDevice[]> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const { devices, revision } = await readStoredDevices();
      const next = transform(devices);
      const persisted: JsonValue = {
        devices: next.map((device) => ({
          deviceId: device.deviceId,
          name: device.name,
          tokenHash: device.tokenHash,
          createdAt: device.createdAt,
          lastSeenAt: device.lastSeenAt,
        })),
      };
      const result = await options.storage.compareAndApplyConfigMutations({
        conditions: [{ key: MOBILE_ACCESS_DEVICES_KEY, expectedRevision: revision }],
        puts: [{ key: MOBILE_ACCESS_DEVICES_KEY, value: persisted }],
        deletes: [],
      });
      if (result.kind === "applied") {
        cachedDevices = next;
        return next;
      }
    }
    throw new Error("Mobile devices list changed concurrently.");
  }

  function deriveDeviceCsrfToken(tokenHash: string): string {
    return createHmac("sha256", csrfSecret).update(tokenHash).digest("base64url");
  }

  function authenticateDeviceCookie(request: IncomingMessage): StoredMobileDevice | undefined {
    const rawToken = readCookieValue(request.headers.cookie, MOBILE_DEVICE_COOKIE_NAME);
    if (rawToken === undefined || rawToken.length < 16 || rawToken.length > 256) {
      return undefined;
    }
    const receivedHash = Buffer.from(sha256Hex(rawToken), "utf8");
    for (const device of cachedDevices) {
      const expectedHash = Buffer.from(device.tokenHash, "utf8");
      if (
        receivedHash.byteLength === expectedHash.byteLength &&
        timingSafeEqual(receivedHash, expectedHash)
      ) {
        return device;
      }
    }
    return undefined;
  }

  function touchDeviceLastSeen(deviceId: string): void {
    const now = Date.now();
    const prev = lastTouchWriteByDevice.get(deviceId) ?? 0;
    if (now - prev < LAST_SEEN_TOUCH_INTERVAL_MS) return;
    lastTouchWriteByDevice.set(deviceId, now);
    void mutateDevices((current) =>
      current.map((item) =>
        item.deviceId === deviceId ? { ...item, lastSeenAt: now } : item,
      ),
    ).catch(() => {});
  }

  function closeDeviceStreams(deviceId: string): void {
    const streams = activeStreamsByDevice.get(deviceId);
    if (!streams) return;
    for (const stream of streams) stream.close();
    streams.clear();
    activeStreamsByDevice.delete(deviceId);
  }

  function closeAllStreams(): void {
    for (const deviceId of [...activeStreamsByDevice.keys()]) {
      closeDeviceStreams(deviceId);
    }
  }

  function buildState(enabled: boolean): MobileAccessState {
    const lanAddresses = getLanAddresses();
    const running = server !== undefined && boundPort !== undefined;
    const urls =
      running && boundPort !== undefined
        ? lanAddresses.length > 0
          ? lanAddresses.map((entry) => `http://${entry.address}:${boundPort}`)
          : [`http://127.0.0.1:${boundPort}`]
        : [];
    return {
      enabled,
      running,
      ...(boundPort === undefined ? {} : { port: boundPort }),
      lanAddresses,
      urls,
      devices: cachedDevices.map((item) => ({
        deviceId: item.deviceId,
        name: item.name,
        createdAt: item.createdAt,
        lastSeenAt: item.lastSeenAt,
      })),
      ...(lastError === undefined ? {} : { error: lastError }),
    };
  }

  function notifyListeners(state: MobileAccessState): void {
    for (const listener of listeners) {
      try {
        listener(state);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  async function startListener(preferredPort?: number): Promise<number> {
    if (server !== undefined && boundPort !== undefined) {
      return boundPort;
    }
    const candidatePort = preferredPort ?? defaultPort;
    const nextServer = createServer((req, res) => {
      void handleMobileRequest(req, res);
    });
    const tryListen = async (portToTry: number): Promise<number> =>
      await new Promise<number>((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          nextServer.off("listening", onListening);
          reject(err);
        };
        const onListening = () => {
          nextServer.off("error", onError);
          const addr = nextServer.address();
          if (addr === null || typeof addr === "string") {
            reject(new Error("Mobile access listener failed to bind TCP port."));
            return;
          }
          resolve(addr.port);
        };
        nextServer.once("error", onError);
        nextServer.once("listening", onListening);
        nextServer.listen(portToTry, bindHostname);
      });

    try {
      const actualPort = await tryListen(candidatePort).catch(async (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && candidatePort !== 0) {
          return await tryListen(0);
        }
        throw err;
      });
      server = nextServer;
      boundPort = actualPort;
      lastError = undefined;
      return actualPort;
    } catch (error) {
      nextServer.close();
      lastError = error instanceof Error ? error.message : "Failed to start mobile listener.";
      throw error;
    }
  }

  async function stopListener(): Promise<void> {
    activeChallenge = undefined;
    closeAllStreams();
    const current = server;
    server = undefined;
    boundPort = undefined;
    if (current === undefined) return;
    await new Promise<void>((resolve) => {
      current.close(() => resolve());
      current.closeAllConnections();
    });
  }

  async function handlePairPost(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await readJsonBody(request, 8 * 1024);
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      sendJson(response, 400, {
        ok: false,
        error: { code: "invalid_request", message: "Invalid pairing payload." },
      });
      return;
    }
    const record = body as Record<string, unknown>;
    const tokenInput = typeof record.token === "string" ? record.token.trim() : "";
    const codeInput =
      typeof record.code === "string" ? record.code.replace(/[\s-]+/g, "").trim() : "";
    const deviceNameInput =
      typeof record.deviceName === "string" ? record.deviceName.trim() : "";

    const challenge = activeChallenge;
    if (challenge === undefined || Date.now() > challenge.expiresAt) {
      activeChallenge = undefined;
      sendJson(response, 401, {
        ok: false,
        error: { code: "pairing_expired", message: "Pairing code expired. Request a new one on Desktop." },
      });
      return;
    }

    const tokenMatches =
      tokenInput.length > 0 && constantTimeEquals(tokenInput, challenge.token);
    const codeMatches =
      codeInput.length > 0 && constantTimeEquals(codeInput, challenge.code);

    if (!tokenMatches && !codeMatches) {
      challenge.remainingAttempts -= 1;
      if (challenge.remainingAttempts <= 0) {
        activeChallenge = undefined;
      }
      sendJson(response, 401, {
        ok: false,
        error: {
          code: "invalid_pairing_code",
          message: "Invalid pairing code.",
        },
      });
      return;
    }

    // Consume single-use challenge immediately before any async work.
    activeChallenge = undefined;

    const { devices } = await readStoredDevices();
    if (devices.length >= MAX_PAIRED_DEVICES) {
      sendJson(response, 409, {
        ok: false,
        error: {
          code: "device_limit_reached",
          message: "Maximum paired devices reached. Revoke an unused device on Desktop first.",
        },
      });
      return;
    }

    const deviceSecret = randomBytes(32).toString("base64url");
    const tokenHash = sha256Hex(deviceSecret);
    const now = Date.now();
    const device: StoredMobileDevice = {
      deviceId: `dev_${randomUUID()}`,
      name: formatDeviceName(deviceNameInput, request.headers["user-agent"]),
      tokenHash,
      createdAt: now,
      lastSeenAt: now,
    };

    await mutateDevices((current) => [...current, device]);
    const csrfToken = deriveDeviceCsrfToken(device.tokenHash);
    response.setHeader("set-cookie", [
      `${MOBILE_DEVICE_COOKIE_NAME}=${deviceSecret}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${MOBILE_DEVICE_COOKIE_MAX_AGE_SECONDS}`,
      webHostSessionCookie(csrfToken),
    ]);
    sendJson(response, 200, {
      ok: true,
      device: {
        deviceId: device.deviceId,
        name: device.name,
        createdAt: device.createdAt,
        lastSeenAt: device.lastSeenAt,
      },
    });
    notifyListeners(buildState(true));
  }

  async function handleMobileRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const parsedUrl = new URL(request.url ?? "/", "http://127.0.0.1");
    const path = parsedUrl.pathname;

    try {
      // Public PWA assets & pairing page assets (never contain user data or tokens).
      if (request.method === "GET" && tryServePwaAsset(path, response)) {
        return;
      }
      if (request.method === "GET" && path === PAIR_SCRIPT_PATH) {
        sendJavascript(response, PAIR_PAGE_JS);
        return;
      }
      if (request.method === "GET" && path === PAIR_STYLE_PATH) {
        sendCss(response, PAIR_PAGE_CSS);
        return;
      }
      if (request.method === "GET" && path === PAIR_PAGE_PATH) {
        sendHtml(response, renderPairPageHtml());
        return;
      }
      if (path === PAIR_API_PATH) {
        if (request.method !== "POST") {
          sendJson(response, 405, {
            ok: false,
            error: { code: "method_not_allowed", message: "Pairing requires POST." },
          });
          return;
        }
        await handlePairPost(request, response);
        return;
      }

      // Static frontend bundle assets (no user data, required by authenticated shell).
      if (request.method === "GET" && path === CLIENT_SCRIPT_PATH) {
        sendJavascript(response, options.browserAssets.clientScript);
        return;
      }
      if (request.method === "GET" && path === STYLESHEET_PATH) {
        sendCss(response, options.browserAssets.stylesheet);
        return;
      }
      if (request.method === "GET" && path === DIAGRAM_SCRIPT_PATH) {
        sendDiagramScript(response, options.browserAssets.diagramScript);
        return;
      }
      if (request.method === "GET" && path === "/assets/diagram.html") {
        sendDiagramDocument(response);
        return;
      }
      if (request.method === "GET" && path === "/assets/card-sandbox.html") {
        sendCardSandboxDocument(response);
        return;
      }
      if (request.method === "GET" && options.browserAssets.terminalFrame) {
        const frame = options.browserAssets.terminalFrame;
        if (path === "/assets/terminal.html") {
          sendTerminalDocument(response);
          return;
        }
        if (path === "/assets/terminal.js") {
          sendDiagramScript(response, frame.script);
          return;
        }
        if (path === "/assets/terminal.css") {
          sendTerminalCss(response, frame.stylesheet);
          return;
        }
      }

      // Authenticate live paired device cookie on every non-public route.
      const device = authenticateDeviceCookie(request);
      if (device === undefined) {
        if (request.method === "GET" && path === "/") {
          sendHtml(response, renderPairPageHtml());
          return;
        }
        sendJson(response, 401, {
          ok: false,
          error: {
            code: "mobile_pairing_required",
            message: "This device is not paired with Wanex.",
          },
        });
        return;
      }

      touchDeviceLastSeen(device.deviceId);
      const deviceCsrfToken = deriveDeviceCsrfToken(device.tokenHash);
      const resourceDeliveryAudience = createHash("sha256")
        .update(deviceCsrfToken)
        .digest("hex");

      if (path === LOGOUT_API_PATH) {
        if (request.method !== "POST") {
          sendJson(response, 405, {
            ok: false,
            error: { code: "method_not_allowed", message: "Logout requires POST." },
          });
          return;
        }
        requireWebHostSessionToken({ request, expected: deviceCsrfToken });
        closeDeviceStreams(device.deviceId);
        await mutateDevices((current) =>
          current.filter((item) => item.deviceId !== device.deviceId),
        );
        response.setHeader("set-cookie", [
          `${MOBILE_DEVICE_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
        ]);
        sendJson(response, 200, { ok: true });
        notifyListeners(buildState(server !== undefined));
        return;
      }

      if (request.method === "GET" && path === "/") {
        response.setHeader("set-cookie", webHostSessionCookie(deviceCsrfToken));
        sendHtml(
          response,
          renderDocument({
            requestPath: REQUEST_PATH,
            eventStreamPath: EVENT_STREAM_PATH,
            attachmentPath: ATTACHMENT_PATH,
            resourceDeliveryPreparePath: RESOURCE_DELIVERY_PREPARE_PATH,
            ...(options.audioTranscription === undefined
              ? {}
              : { audioTranscriptionPath: AUDIO_TRANSCRIPTION_PATH }),
            ...(options.audioSpeech === undefined
              ? {}
              : { audioSpeechPath: AUDIO_SPEECH_PATH }),
            // Least privilege: omit host-admin provider, skill, MCP, and catalog routes on LAN mobile.
            hostSessionToken: deviceCsrfToken,
            windowChrome: "standard",
          }),
        );
        return;
      }

      if (path === EVENT_STREAM_PATH) {
        if (request.method !== "GET") {
          sendJson(response, 405, {
            ok: false,
            error: { code: "method_not_allowed", message: "Event stream requires GET." },
          });
          return;
        }
        requireWebHostSessionToken({ request, expected: deviceCsrfToken });
        const cursor = parseWebEventStreamCursor(request.headers["last-event-id"]);
        if (!cursor.ok) {
          sendJson(response, 400, {
            ok: false,
            error: { code: "invalid_event_cursor", message: cursor.message },
          });
          return;
        }
        const connection = createWebEventStream({
          source: options.surfaceEvents,
          request,
          response,
          ...(cursor.cursor === undefined ? {} : { cursor: cursor.cursor }),
        });
        let deviceStreams = activeStreamsByDevice.get(device.deviceId);
        if (!deviceStreams) {
          deviceStreams = new Set();
          activeStreamsByDevice.set(device.deviceId, deviceStreams);
        }
        deviceStreams.add(connection);
        void connection.closed.then(() => {
          deviceStreams?.delete(connection);
          if (deviceStreams?.size === 0) activeStreamsByDevice.delete(device.deviceId);
        });
        return;
      }

      if (path === ATTACHMENT_PATH) {
        if (request.method !== "POST") {
          sendJson(response, 405, {
            ok: false,
            error: { code: "method_not_allowed", message: "Attachment upload requires POST." },
          });
          return;
        }
        requireWebHostSessionToken({ request, expected: deviceCsrfToken });
        await handleAttachmentUpload({
          controller: options.controller,
          attachments: options.attachments,
          maxAttachmentBytes,
          request,
          response,
        });
        return;
      }

      if (path === AUDIO_TRANSCRIPTION_PATH && options.audioTranscription !== undefined) {
        if (request.method === "GET") {
          requireWebHostSessionToken({ request, expected: deviceCsrfToken });
          await handleAudioTranscriptionConfigRead({
            audioTranscription: options.audioTranscription,
            response,
          });
          return;
        }
        if (request.method === "POST") {
          requireWebHostSessionToken({ request, expected: deviceCsrfToken });
          await handleAudioTranscription({
            audioTranscription: options.audioTranscription,
            request,
            response,
          });
          return;
        }
        // Least privilege: mobile cannot mutate host STT credentials/endpoints via PUT.
        sendJson(response, 403, {
          ok: false,
          error: {
            code: "mobile_admin_forbidden",
            message: "Voice input settings can only be changed on Desktop.",
          },
        });
        return;
      }

      if (path === AUDIO_SPEECH_PATH && options.audioSpeech !== undefined) {
        if (request.method === "GET") {
          requireWebHostSessionToken({ request, expected: deviceCsrfToken });
          await handleAudioSpeechConfigRead({
            audioSpeech: options.audioSpeech,
            response,
          });
          return;
        }
        if (request.method === "POST") {
          requireWebHostSessionToken({ request, expected: deviceCsrfToken });
          await handleAudioSpeechSynthesize({
            audioSpeech: options.audioSpeech,
            maxBodyBytes,
            request,
            response,
          });
          return;
        }
        // Least privilege: mobile cannot mutate host TTS credentials/endpoints via PUT.
        sendJson(response, 403, {
          ok: false,
          error: {
            code: "mobile_admin_forbidden",
            message: "Voice output settings can only be changed on Desktop.",
          },
        });
        return;
      }

      if (path === RESOURCE_DELIVERY_PREPARE_PATH) {
        if (request.method !== "POST") {
          sendJson(response, 405, {
            ok: false,
            error: { code: "method_not_allowed", message: "Resource delivery prepare requires POST." },
          });
          return;
        }
        requireWebHostSessionToken({ request, expected: deviceCsrfToken });
        await handleResourceDeliveryPrepare({
          deliveries: options.resourceDeliveries,
          audience: resourceDeliveryAudience,
          deliveryPath: RESOURCE_DELIVERY_PATH,
          maxBodyBytes,
          request,
          response,
        });
        return;
      }

      if (path === RESOURCE_DELIVERY_PATH) {
        if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "DELETE") {
          sendJson(response, 405, {
            ok: false,
            error: { code: "method_not_allowed", message: "Resource delivery requires GET, HEAD, or DELETE." },
          });
          return;
        }
        await handleResourceDelivery({
          deliveries: options.resourceDeliveries,
          expectedHostSessionToken: deviceCsrfToken,
          request,
          response,
        });
        return;
      }

      if (path === REQUEST_PATH) {
        if (request.method !== "POST") {
          sendJson(response, 405, {
            ok: false,
            error: { code: "method_not_allowed", message: "Web request endpoint requires POST." },
          });
          return;
        }
        requireWebHostSessionToken({ request, expected: deviceCsrfToken });
        const body = await readJsonBody(request, maxBodyBytes);
        const result = await handleRequest(options.controller, body);
        sendJson(response, 200, result);
        return;
      }

      sendJson(response, 404, {
        ok: false,
        error: { code: "not_found", message: "Route not found." },
      });
    } catch (error) {
      const normalized = normalizeHttpError(error);
      if (normalized.totalSizeBytes !== undefined) {
        response.setHeader("content-range", `bytes */${normalized.totalSizeBytes}`);
      }
      sendJson(response, normalized.statusCode, {
        ok: false,
        error: { code: normalized.code, message: normalized.message },
      });
    }
  }

  return {
    async restore() {
      const [{ config }] = await Promise.all([readStoredConfig(), readStoredDevices()]);
      if (config.enabled && !closed) {
        try {
          await startListener(config.port);
        } catch {
          // Keep state readable with error message rather than blocking host startup.
        }
      }
      return buildState(config.enabled);
    },

    async readState() {
      const [{ config }] = await Promise.all([readStoredConfig(), readStoredDevices()]);
      return buildState(config.enabled);
    },

    async setEnabled(enabled) {
      if (closed) throw new Error("Mobile access manager is closed.");
      const { config } = await readStoredConfig();
      await readStoredDevices();
      if (enabled) {
        const port = await startListener(config.port);
        await writeStoredConfig({ enabled: true, port });
        const next = buildState(true);
        notifyListeners(next);
        return next;
      }
      await stopListener();
      await writeStoredConfig({ enabled: false, ...(config.port === undefined ? {} : { port: config.port }) });
      const next = buildState(false);
      notifyListeners(next);
      return next;
    },

    async createPairing(pairingOptions) {
      if (closed) throw new Error("Mobile access manager is closed.");
      if (server === undefined || boundPort === undefined) {
        throw new Error("Enable mobile access before pairing a phone.");
      }
      const lanAddresses = getLanAddresses();
      const requested = pairingOptions?.hostAddress?.trim();
      const selectedHost =
        requested && lanAddresses.some((item) => item.address === requested)
          ? requested
          : lanAddresses[0]?.address ?? "127.0.0.1";
      const challenge: ActivePairingChallenge = {
        challengeId: randomUUID(),
        token: randomBytes(24).toString("base64url"),
        code: randomInt(0, 1_000_000).toString().padStart(6, "0"),
        expiresAt: Date.now() + PAIRING_TTL_MS,
        remainingAttempts: PAIRING_MAX_ATTEMPTS,
      };
      activeChallenge = challenge;
      const originUrl = `http://${selectedHost}:${boundPort}`;
      return {
        challengeId: challenge.challengeId,
        code: challenge.code,
        originUrl,
        pairUrl: `${originUrl}${PAIR_PAGE_PATH}#${challenge.token}`,
        expiresAt: challenge.expiresAt,
      };
    },

    async revokeDevice(deviceId) {
      if (typeof deviceId !== "string" || deviceId.trim().length === 0) {
        throw new Error("Device ID is required.");
      }
      closeDeviceStreams(deviceId);
      await mutateDevices((current) => current.filter((item) => item.deviceId !== deviceId));
      const { config } = await readStoredConfig();
      const next = buildState(config.enabled);
      notifyListeners(next);
      return next;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async close() {
      closed = true;
      listeners.clear();
      await stopListener();
    },
  };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.byteLength === bufB.byteLength && timingSafeEqual(bufA, bufB);
}

function readCookieValue(header: string | undefined, name: string): string | undefined {
  if (typeof header !== "string") return undefined;
  const prefix = `${name}=`;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length);
    }
  }
  return undefined;
}

function formatDeviceName(explicitName: string, userAgentHeader: string | undefined): string {
  const cleaned = explicitName.replace(/[\x00-\x1f\x7f]/g, "").trim();
  if (cleaned.length > 0) return cleaned.slice(0, 64);
  const ua = userAgentHeader ?? "";
  const os = /iPhone/i.test(ua)
    ? "iPhone"
    : /iPad/i.test(ua)
      ? "iPad"
      : /Android/i.test(ua)
        ? "Android"
        : /Macintosh/i.test(ua)
          ? "Mac"
          : /Windows/i.test(ua)
            ? "Windows"
            : "Mobile device";
  const browser = /CriOS|Chrome/i.test(ua)
    ? "Chrome"
    : /FxiOS|Firefox/i.test(ua)
      ? "Firefox"
      : /Edg/i.test(ua)
        ? "Edge"
        : /Safari/i.test(ua)
          ? "Safari"
          : "";
  return browser ? `${os} · ${browser}` : os;
}

function parseStoredConfig(value: JsonValue): StoredMobileConfig {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { enabled: false };
  }
  const record = value as Record<string, JsonValue>;
  const enabled = record.enabled === true;
  const port =
    typeof record.port === "number" &&
    Number.isInteger(record.port) &&
    record.port >= 1024 &&
    record.port <= 65535
      ? record.port
      : undefined;
  return { enabled, ...(port === undefined ? {} : { port }) };
}

function parseStoredDevices(value: JsonValue): readonly StoredMobileDevice[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [];
  const rawList = (value as Record<string, JsonValue>).devices;
  if (!Array.isArray(rawList)) return [];
  const devices: StoredMobileDevice[] = [];
  for (const item of rawList) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, JsonValue>;
    if (
      typeof record.deviceId === "string" &&
      typeof record.name === "string" &&
      typeof record.tokenHash === "string" &&
      /^[0-9a-f]{64}$/.test(record.tokenHash) &&
      typeof record.createdAt === "number" &&
      typeof record.lastSeenAt === "number"
    ) {
      devices.push({
        deviceId: record.deviceId,
        name: record.name,
        tokenHash: record.tokenHash,
        createdAt: record.createdAt,
        lastSeenAt: record.lastSeenAt,
      });
    }
  }
  return devices.slice(0, MAX_PAIRED_DEVICES);
}

function renderPairPageHtml(): string {
  return [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="theme-color" content="#f6f5f1" media="(prefers-color-scheme: light)">',
    '<meta name="theme-color" content="#141413" media="(prefers-color-scheme: dark)">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-title" content="Wanex">',
    "<title>Wanex</title>",
    `<link rel="manifest" href="${PWA_MANIFEST_PATH}">`,
    `<link rel="icon" type="image/svg+xml" href="${PWA_ICON_SVG_PATH}">`,
    `<link rel="apple-touch-icon" sizes="180x180" href="${PWA_APPLE_TOUCH_ICON_PATH}">`,
    `<link rel="stylesheet" href="${PAIR_STYLE_PATH}">`,
    "</head>",
    "<body>",
    '<main class="pair-shell">',
    `<img class="pair-logo" src="${PWA_ICON_SVG_PATH}" alt="Wanex" width="52" height="52">`,
    '<h1 data-pair-title>配对此设备</h1>',
    '<p class="pair-sub" data-pair-sub>输入电脑端 Wanex 显示的 6 位配对码</p>',
    '<form class="pair-form" data-pair-form>',
    '<input class="pair-input" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000 000" aria-label="Pairing code" required>',
    '<p class="pair-error" data-pair-error role="alert" hidden></p>',
    '<button class="pair-btn" type="submit" data-pair-submit>配对设备</button>',
    "</form>",
    "</main>",
    `<script src="${PAIR_SCRIPT_PATH}" defer></script>`,
    "</body>",
    "</html>",
  ].join("");
}

const PAIR_PAGE_CSS = `
:root { color-scheme: light dark; --bg: #f6f5f1; --card: #ffffff; --well: #ecebe6; --text: #1a1a18; --muted: #6f6e69; --ink: #1a1a18; --on-ink: #f6f5f1; --bad: #c93b2b; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #141413; --card: #1e1e1c; --well: #292926; --text: #ecebe7; --muted: #9a9992; --ink: #ecebe7; --on-ink: #141413; --bad: #f06d5e; }
}
* { box-sizing: border-box; }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: max(24px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom)); background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
.pair-shell { width: min(360px, 100%); display: flex; flex-direction: column; align-items: center; text-align: center; padding: 28px 24px; border-radius: 22px; background: var(--card); }
.pair-logo { display: block; border-radius: 14px; margin-bottom: 16px; }
h1 { margin: 0 0 6px; font-size: 20px; font-weight: 600; letter-spacing: -0.015em; }
.pair-sub { margin: 0 0 22px; font-size: 14px; line-height: 1.45; color: var(--muted); }
.pair-form { width: 100%; display: flex; flex-direction: column; gap: 12px; }
.pair-input { width: 100%; height: 48px; border: 0; border-radius: 14px; background: var(--well); color: var(--text); font-size: 22px; font-weight: 600; letter-spacing: 0.16em; text-align: center; font-variant-numeric: tabular-nums; outline: none; }
.pair-input:focus-visible { box-shadow: inset 0 0 0 2px var(--ink); }
.pair-error { margin: 0; font-size: 13px; color: var(--bad); }
.pair-btn { width: 100%; height: 44px; border: 0; border-radius: 999px; background: var(--ink); color: var(--on-ink); font-size: 15px; font-weight: 500; cursor: pointer; }
.pair-btn:disabled { opacity: 0.5; cursor: default; }
`;

const PAIR_PAGE_JS = `(function () {
  var isZh = /^zh/i.test(navigator.language || "");
  var copy = isZh
    ? {
        title: "配对此设备",
        sub: "输入电脑端 Wanex 显示的 6 位配对码",
        btn: "配对设备",
        pairing: "正在配对…",
        expired: "配对码已过期，请在电脑端重新获取。",
        invalid: "配对码无效，请检查后重试。",
        failed: "配对失败，请确认与电脑在同一局域网。",
      }
    : {
        title: "Pair this device",
        sub: "Enter the 6-digit code shown in Wanex on your computer",
        btn: "Pair device",
        pairing: "Pairing…",
        expired: "Pairing code expired. Generate a new one on Desktop.",
        invalid: "Invalid pairing code. Please try again.",
        failed: "Pairing failed. Check that you are on the same network.",
      };
  var titleEl = document.querySelector("[data-pair-title]");
  var subEl = document.querySelector("[data-pair-sub]");
  var form = document.querySelector("[data-pair-form]");
  var input = form && form.querySelector("input[name='code']");
  var btn = document.querySelector("[data-pair-submit]");
  var errEl = document.querySelector("[data-pair-error]");
  if (titleEl) titleEl.textContent = copy.title;
  if (subEl) subEl.textContent = copy.sub;
  if (btn) btn.textContent = copy.btn;

  function showError(text) {
    if (!errEl) return;
    errEl.textContent = text;
    errEl.hidden = false;
  }

  function submitPair(payload) {
    if (errEl) errEl.hidden = true;
    if (btn) {
      btn.disabled = true;
      btn.textContent = copy.pairing;
    }
    fetch("${PAIR_API_PATH}", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        if (result.ok && result.data && result.data.ok) {
          location.replace("/");
          return;
        }
        var code = result.data && result.data.error && result.data.error.code;
        showError(code === "pairing_expired" ? copy.expired : copy.invalid);
        if (btn) {
          btn.disabled = false;
          btn.textContent = copy.btn;
        }
      })
      .catch(function () {
        showError(copy.failed);
        if (btn) {
          btn.disabled = false;
          btn.textContent = copy.btn;
        }
      });
  }

  var hashToken = (location.hash || "").replace(/^#/, "").trim();
  if (hashToken.length >= 16) {
    try {
      history.replaceState(null, "", "${PAIR_PAGE_PATH}");
    } catch (_) {}
    submitPair({ token: hashToken });
  }

  if (form) {
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var code = input ? input.value.replace(/[^0-9]/g, "") : "";
      if (code.length !== 6) {
        showError(copy.invalid);
        return;
      }
      submitPair({ code: code });
    });
  }
})();`;
