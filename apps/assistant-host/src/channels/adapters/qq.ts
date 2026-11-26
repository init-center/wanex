import {
  downloadBoundedBytes,
  inferDefaultFilename,
  inferMediaType,
  maxBytesForInboundKind,
  sanitizeFilename,
  type ChannelDownloadedMedia,
  type ChannelInboundAttachmentKind,
} from "../media.js";
import { chunkMessageText } from "./wechat-ilink.js";
import {
  defaultWebSocketFactory,
  WS_READY_OPEN,
  wsMessageToText,
  type ChannelWebSocketFactory,
} from "./ws.js";

export const DEFAULT_QQ_AUTH_URL = "https://bots.qq.com/app/getAppAccessToken";
export const DEFAULT_QQ_API_BASE_URL = "https://api.sgroup.qq.com";
/** Official QQ Bot v2 GROUP_AND_C2C_EVENT bitmask (1 << 25). */
export const QQ_INTENT_GROUP_AND_C2C_EVENT = 1 << 25;
const QQ_MAX_CHUNK_CHARS = 1_800;

export interface QqInboundAttachment {
  readonly kind: ChannelInboundAttachmentKind;
  readonly url: string;
  readonly filename?: string;
  readonly mediaType?: string;
  readonly sizeBytes?: number;
}

export interface QqInboundMessage {
  readonly messageId: string;
  readonly targetKind: "c2c" | "group";
  readonly targetId: string;
  readonly senderOpenId: string;
  readonly text: string;
  readonly attachments?: readonly QqInboundAttachment[];
}

export class QqAuthInvalidError extends Error {
  constructor(message = "QQ Bot AppID or AppSecret is invalid.") {
    super(message);
    this.name = "QqAuthInvalidError";
  }
}

export function normalizeQqApiBaseUrl(baseUrl?: string): string {
  const raw = (baseUrl ?? DEFAULT_QQ_API_BASE_URL).trim();
  return raw.length > 0 ? raw.replace(/\/+$/, "") : DEFAULT_QQ_API_BASE_URL;
}

export async function fetchQqAccessToken(options: {
  readonly authUrl?: string;
  readonly appId: string;
  readonly clientSecret: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<{ readonly accessToken: string; readonly expiresInSeconds: number }> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(options.authUrl ?? DEFAULT_QQ_AUTH_URL, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      appId: options.appId,
      clientSecret: options.clientSecret,
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const accessToken =
    typeof body.access_token === "string" ? body.access_token.trim() : "";
  if (!response.ok || accessToken.length === 0) {
    throw new QqAuthInvalidError(
      typeof body.message === "string" && body.message.length > 0
        ? body.message
        : `QQ Bot token request failed (HTTP ${response.status}).`,
    );
  }
  const expiresRaw = Number(body.expires_in);
  const expiresInSeconds = Number.isFinite(expiresRaw) && expiresRaw > 0 ? expiresRaw : 7_200;
  return { accessToken, expiresInSeconds };
}

export async function fetchQqGatewayUrl(options: {
  readonly apiBaseUrl?: string;
  readonly accessToken: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<string> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeQqApiBaseUrl(options.apiBaseUrl);
  const response = await fetchFn(`${base}/gateway`, {
    method: "GET",
    headers: {
      accept: "application/json",
      authorization: `QQBot ${options.accessToken}`,
    },
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.status === 401 || response.status === 403) {
    throw new QqAuthInvalidError("QQ Bot gateway rejected the access token.");
  }
  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (!response.ok || url.length === 0) {
    throw new Error(`QQ Bot gateway lookup failed (HTTP ${response.status}).`);
  }
  return url;
}

export async function sendQqReplyMessage(options: {
  readonly apiBaseUrl?: string;
  readonly accessToken: string;
  readonly targetKind: "c2c" | "group";
  readonly targetId: string;
  readonly content: string;
  readonly msgId?: string;
  readonly msgSeqStart?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<number> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeQqApiBaseUrl(options.apiBaseUrl);
  const route =
    options.targetKind === "group"
      ? `${base}/v2/groups/${encodeURIComponent(options.targetId)}/messages`
      : `${base}/v2/users/${encodeURIComponent(options.targetId)}/messages`;
  const chunks = chunkMessageText(options.content, QQ_MAX_CHUNK_CHARS);
  let seq = options.msgSeqStart ?? 1;
  for (const chunk of chunks) {
    const response = await fetchFn(route, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: `QQBot ${options.accessToken}`,
      },
      body: JSON.stringify({
        content: chunk,
        msg_type: 0,
        ...(options.msgId === undefined ? {} : { msg_id: options.msgId, msg_seq: seq }),
      }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (response.status === 401 || response.status === 403) {
      throw new QqAuthInvalidError("QQ Bot send message rejected credentials.");
    }
    if (!response.ok) {
      const errBody = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      throw new Error(
        typeof errBody.message === "string" && errBody.message.length > 0
          ? `QQ send message failed: ${errBody.message}`
          : `QQ send message failed with HTTP ${response.status}.`,
      );
    }
    seq += 1;
  }
  return seq;
}

export async function downloadQqAttachment(options: {
  readonly url: string;
  readonly filename?: string;
  readonly mediaType?: string;
  readonly fallbackKind?: ChannelInboundAttachmentKind;
  readonly maxBytes?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<ChannelDownloadedMedia> {
  const normalizedUrl = options.url.startsWith("//") ? `https:${options.url}` : options.url;
  const maxBytes = options.maxBytes ?? maxBytesForInboundKind(options.fallbackKind ?? "file");
  const downloaded = await downloadBoundedBytes({
    url: normalizedUrl,
    maxBytes,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const rawName = options.filename ?? downloaded.contentDispositionFilename;
  const mediaType = inferMediaType({
    content: downloaded.content,
    ...(options.mediaType ?? downloaded.contentType
      ? { declaredMediaType: options.mediaType ?? downloaded.contentType! }
      : {}),
    ...(rawName === undefined ? {} : { filename: rawName }),
    ...(options.fallbackKind === undefined ? {} : { fallbackKind: options.fallbackKind }),
  });
  const filename = sanitizeFilename(rawName, inferDefaultFilename(mediaType, "qq"));
  return { content: downloaded.content, mediaType, filename };
}

export async function runQqGatewaySession(options: {
  readonly gatewayUrl: string;
  readonly accessToken: string;
  readonly signal: AbortSignal;
  readonly wsFactory?: ChannelWebSocketFactory;
  readonly onReady: (botLabel?: string) => void;
  readonly onMessage: (msg: QqInboundMessage) => void;
}): Promise<void> {
  const wsFactory = options.wsFactory ?? defaultWebSocketFactory;

  await new Promise<void>((resolve, reject) => {
    if (options.signal.aborted) {
      resolve();
      return;
    }
    let settled = false;
    let lastSeq: number | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
    const socket = wsFactory(options.gatewayUrl);

    const cleanup = () => {
      if (heartbeatTimer !== undefined) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = undefined;
      }
      options.signal.removeEventListener("abort", onAbort);
    };
    const finishResolve = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error("QQ Gateway WebSocket error."));
    };
    const onAbort = () => {
      try {
        socket.close(1000, "shutdown");
      } catch {
        // Ignore close errors.
      }
      finishResolve();
    };
    options.signal.addEventListener("abort", onAbort, { once: true });

    socket.addEventListener("message", (event) => {
      void (async () => {
        const text = await wsMessageToText(event.data);
        const frame = parseJsonRecord(text);
        if (!frame) return;
        const op = typeof frame.op === "number" ? frame.op : -1;
        if (typeof frame.s === "number" && Number.isSafeInteger(frame.s)) {
          lastSeq = frame.s;
        }
        const data = parseRecord(frame.d);

        // OpCode 10: Hello -> start heartbeat & send OpCode 2 Identify
        if (op === 10) {
          const intervalMs =
            typeof data?.heartbeat_interval === "number" && data.heartbeat_interval > 0
              ? data.heartbeat_interval
              : 41_250;
          if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
          heartbeatTimer = setInterval(() => {
            if (socket.readyState === WS_READY_OPEN) {
              try {
                socket.send(JSON.stringify({ op: 1, d: lastSeq }));
              } catch {
                // Close handler reconnects.
              }
            }
          }, intervalMs);
          if (socket.readyState === WS_READY_OPEN) {
            socket.send(
              JSON.stringify({
                op: 2,
                d: {
                  token: `QQBot ${options.accessToken}`,
                  intents: QQ_INTENT_GROUP_AND_C2C_EVENT,
                  shard: [0, 1],
                },
              }),
            );
          }
          return;
        }

        // OpCode 7: Reconnect, OpCode 9: Invalid Session
        if (op === 7 || op === 9) {
          try {
            socket.close(1012, "reconnect");
          } catch {
            // Ignore close error.
          }
          finishReject(new Error(`QQ Gateway signaled op ${op}.`));
          return;
        }

        // OpCode 0: Event dispatch
        if (op === 0 && typeof frame.t === "string" && data) {
          if (frame.t === "READY") {
            const user = parseRecord(data.user);
            const username =
              typeof user?.username === "string" && user.username.trim().length > 0
                ? user.username.trim()
                : undefined;
            options.onReady(username);
            return;
          }
          if (frame.t === "C2C_MESSAGE_CREATE") {
            const author = parseRecord(data.author);
            const openId =
              typeof author?.user_openid === "string"
                ? author.user_openid.trim()
                : typeof author?.id === "string"
                  ? author.id.trim()
                  : "";
            const msgId = typeof data.id === "string" ? data.id.trim() : "";
            const content = typeof data.content === "string" ? data.content.trim() : "";
            const attachments = extractQqAttachments(data.attachments);
            if (openId && msgId && (content.length > 0 || attachments.length > 0)) {
              options.onMessage({
                messageId: msgId,
                targetKind: "c2c",
                targetId: openId,
                senderOpenId: openId,
                text: content,
                ...(attachments.length > 0 ? { attachments } : {}),
              });
            }
            return;
          }
          if (frame.t === "GROUP_AT_MESSAGE_CREATE") {
            const author = parseRecord(data.author);
            const openId =
              typeof author?.member_openid === "string"
                ? author.member_openid.trim()
                : typeof author?.id === "string"
                  ? author.id.trim()
                  : "";
            const groupOpenId =
              typeof data.group_openid === "string" ? data.group_openid.trim() : "";
            const msgId = typeof data.id === "string" ? data.id.trim() : "";
            const content = typeof data.content === "string" ? data.content.trim() : "";
            const attachments = extractQqAttachments(data.attachments);
            if (openId && groupOpenId && msgId && (content.length > 0 || attachments.length > 0)) {
              options.onMessage({
                messageId: msgId,
                targetKind: "group",
                targetId: groupOpenId,
                senderOpenId: openId,
                text: content,
                ...(attachments.length > 0 ? { attachments } : {}),
              });
            }
          }
        }
      })();
    });

    socket.addEventListener("close", (evt) => {
      if (options.signal.aborted) {
        finishResolve();
        return;
      }
      if (evt.code === 4004) {
        finishReject(new QqAuthInvalidError("QQ Gateway rejected bot authentication (4004)."));
        return;
      }
      finishReject(new Error(`QQ Gateway closed (${evt.code ?? "unknown"}).`));
    });
    socket.addEventListener("error", () => {
      finishReject(new Error("QQ Gateway WebSocket connection failed."));
    });
  });
}

function extractQqAttachments(raw: unknown): QqInboundAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: QqInboundAttachment[] = [];
  for (const item of raw) {
    const rec = parseRecord(item);
    if (!rec) continue;
    const rawUrl = typeof rec.url === "string" ? rec.url.trim() : "";
    if (rawUrl.length === 0) continue;
    const url = rawUrl.startsWith("//") ? `https:${rawUrl}` : rawUrl;
    const contentType =
      typeof rec.content_type === "string" && rec.content_type.trim().length > 0
        ? rec.content_type.trim().toLowerCase()
        : undefined;
    const filename =
      typeof rec.filename === "string" && rec.filename.trim().length > 0
        ? rec.filename.trim()
        : undefined;
    const kind: ChannelInboundAttachmentKind = contentType?.startsWith("image/")
      ? "image"
      : contentType?.startsWith("audio/") || contentType === "voice"
        ? "audio"
        : contentType?.startsWith("video/")
          ? "video"
          : "file";
    out.push({
      kind,
      url,
      ...(filename === undefined ? {} : { filename }),
      ...(contentType === undefined ? {} : { mediaType: contentType }),
      ...(typeof rec.size === "number" ? { sizeBytes: rec.size } : {}),
    });
  }
  return out;
}

function parseJsonRecord(text: string): Record<string, unknown> | undefined {
  try {
    return parseRecord(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function parseRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
