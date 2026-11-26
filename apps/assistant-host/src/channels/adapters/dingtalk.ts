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

export const DEFAULT_DINGTALK_API_BASE_URL = "https://api.dingtalk.com";
export const DEFAULT_DINGTALK_OAPI_BASE_URL = "https://oapi.dingtalk.com";
export const DINGTALK_BOT_CALLBACK_TOPIC = "/v1.0/im/bot/messages/get";
const DINGTALK_MAX_CHUNK_CHARS = 4_000;

export interface DingTalkInboundAttachment {
  readonly kind: ChannelInboundAttachmentKind;
  readonly downloadCode?: string;
  readonly filename?: string;
  readonly preTranscribedText?: string;
}

export interface DingTalkInboundMessage {
  readonly messageId: string;
  readonly conversationId: string;
  readonly chatType: "dm" | "group";
  readonly senderId: string;
  readonly senderLabel: string;
  readonly robotCode?: string;
  readonly text: string;
  readonly sessionWebhook: string;
  readonly sessionWebhookExpiredTime?: number;
  readonly attachments?: readonly DingTalkInboundAttachment[];
}

export class DingTalkAuthInvalidError extends Error {
  constructor(message = "DingTalk Client ID or Client Secret is invalid.") {
    super(message);
    this.name = "DingTalkAuthInvalidError";
  }
}

export function normalizeDingTalkBaseUrl(baseUrl?: string): string {
  const raw = (baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL).trim();
  return raw.length > 0 ? raw.replace(/\/+$/, "") : DEFAULT_DINGTALK_API_BASE_URL;
}

export async function openDingTalkStreamConnection(options: {
  readonly baseUrl?: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<{ readonly endpoint: string; readonly ticket: string }> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeDingTalkBaseUrl(options.baseUrl);
  const response = await fetchFn(`${base}/v1.0/gateway/connections/open`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      clientId: options.clientId,
      clientSecret: options.clientSecret,
      subscriptions: [
        { type: "CALLBACK", topic: DINGTALK_BOT_CALLBACK_TOPIC },
      ],
      ua: "wanex/1.0",
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.status === 401 || response.status === 403 || body.code === "InvalidClientIdOrSecret") {
    throw new DingTalkAuthInvalidError(
      typeof body.message === "string" ? body.message : "DingTalk credentials were rejected.",
    );
  }
  const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
  const ticket = typeof body.ticket === "string" ? body.ticket.trim() : "";
  if (!response.ok || endpoint.length === 0 || ticket.length === 0) {
    throw new Error(
      typeof body.message === "string" && body.message.length > 0
        ? body.message
        : `DingTalk Stream handshake failed (HTTP ${response.status}).`,
    );
  }
  return { endpoint, ticket };
}

export async function replyDingTalkSessionWebhook(options: {
  readonly sessionWebhook: string;
  readonly text: string;
  readonly title?: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const chunks = chunkMessageText(options.text, DINGTALK_MAX_CHUNK_CHARS);
  for (const chunk of chunks) {
    const response = await fetchFn(options.sessionWebhook, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        msgtype: "markdown",
        markdown: {
          title: options.title ?? "Wanex",
          text: chunk,
        },
      }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (!response.ok) {
      throw new Error(`DingTalk sessionWebhook reply failed with HTTP ${response.status}.`);
    }
  }
}

export async function fetchDingTalkAccessToken(options: {
  readonly baseUrl?: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<{ readonly accessToken: string; readonly expireInSeconds: number }> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeDingTalkBaseUrl(options.baseUrl);
  const tokenRes = await fetchFn(`${base}/v1.0/oauth2/accessToken`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      appKey: options.clientId,
      appSecret: options.clientSecret,
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const tokenBody = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
  const accessToken =
    typeof tokenBody.accessToken === "string" ? tokenBody.accessToken.trim() : "";
  if (!tokenRes.ok || accessToken.length === 0) {
    throw new DingTalkAuthInvalidError("Could not obtain DingTalk access token.");
  }
  const expireIn =
    typeof tokenBody.expireIn === "number" && tokenBody.expireIn > 0 ? tokenBody.expireIn : 7_200;
  return { accessToken, expireInSeconds: expireIn };
}

export async function downloadDingTalkFile(options: {
  readonly baseUrl?: string;
  readonly accessToken: string;
  readonly downloadCode: string;
  readonly robotCode: string;
  readonly filename?: string;
  readonly fallbackKind?: ChannelInboundAttachmentKind;
  readonly maxBytes?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<ChannelDownloadedMedia> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeDingTalkBaseUrl(options.baseUrl);
  const maxBytes = options.maxBytes ?? maxBytesForInboundKind(options.fallbackKind ?? "file");
  const lookupRes = await fetchFn(`${base}/v1.0/robot/messageFiles/download`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "x-acs-dingtalk-access-token": options.accessToken,
    },
    body: JSON.stringify({
      downloadCode: options.downloadCode,
      robotCode: options.robotCode,
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const lookupBody = (await lookupRes.json().catch(() => ({}))) as Record<string, unknown>;
  const downloadUrl =
    typeof lookupBody.downloadUrl === "string" ? lookupBody.downloadUrl.trim() : "";
  if (!lookupRes.ok || downloadUrl.length === 0) {
    throw new Error(`DingTalk file download lookup failed (HTTP ${lookupRes.status}).`);
  }
  const downloaded = await downloadBoundedBytes({
    url: downloadUrl,
    maxBytes,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const rawName = options.filename ?? downloaded.contentDispositionFilename;
  const mediaType = inferMediaType({
    content: downloaded.content,
    ...(downloaded.contentType === undefined ? {} : { declaredMediaType: downloaded.contentType }),
    ...(rawName === undefined ? {} : { filename: rawName }),
    ...(options.fallbackKind === undefined ? {} : { fallbackKind: options.fallbackKind }),
  });
  const filename = sanitizeFilename(rawName, inferDefaultFilename(mediaType, "dingtalk"));
  return { content: downloaded.content, mediaType, filename };
}

export async function sendDingTalkMediaMessage(options: {
  readonly baseUrl?: string;
  readonly oapiBaseUrl?: string;
  readonly accessToken: string;
  readonly robotCode: string;
  readonly userId: string;
  readonly kind: "image" | "audio" | "video" | "document" | "file";
  readonly content: Uint8Array;
  readonly mediaType: string;
  readonly filename: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeDingTalkBaseUrl(options.baseUrl);
  const oapiBase = (options.oapiBaseUrl ?? DEFAULT_DINGTALK_OAPI_BASE_URL).replace(/\/+$/, "");
  const isImage =
    options.kind === "image" &&
    (options.mediaType === "image/png" ||
      options.mediaType === "image/jpeg" ||
      options.mediaType === "image/gif" ||
      options.mediaType === "image/webp");
  const uploadType = isImage ? "image" : "file";
  const form = new FormData();
  const safeBytes = new Uint8Array(options.content.byteLength);
  safeBytes.set(options.content);
  form.append("media", new Blob([safeBytes], { type: options.mediaType }), options.filename);
  const upRes = await fetchFn(
    `${oapiBase}/media/upload?access_token=${encodeURIComponent(options.accessToken)}&type=${uploadType}`,
    {
      method: "POST",
      body: form,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  );
  const upBody = (await upRes.json().catch(() => ({}))) as Record<string, unknown>;
  const mediaId = typeof upBody.media_id === "string" ? upBody.media_id.trim() : "";
  if (!upRes.ok || (typeof upBody.errcode === "number" && upBody.errcode !== 0) || !mediaId) {
    throw new Error(
      typeof upBody.errmsg === "string" && upBody.errmsg.length > 0
        ? `DingTalk media upload failed: ${upBody.errmsg}`
        : `DingTalk media upload failed with HTTP ${upRes.status}.`,
    );
  }
  const ext = options.filename.split(".").pop()?.toLowerCase() ?? "bin";
  const msgKey = isImage ? "sampleImageMsg" : "sampleFile";
  const msgParam = isImage
    ? JSON.stringify({ photoURL: mediaId })
    : JSON.stringify({ mediaId, fileName: options.filename, fileType: ext });
  const sendRes = await fetchFn(`${base}/v1.0/robot/oToMessages/batchSend`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "x-acs-dingtalk-access-token": options.accessToken,
    },
    body: JSON.stringify({
      robotCode: options.robotCode,
      userIds: [options.userId],
      msgKey,
      msgParam,
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  if (!sendRes.ok) {
    throw new Error(`DingTalk media send failed with HTTP ${sendRes.status}.`);
  }
}

export async function sendDingTalkProactiveMessage(options: {
  readonly baseUrl?: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly robotCode: string;
  readonly userId: string;
  readonly text: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeDingTalkBaseUrl(options.baseUrl);
  const { accessToken } = await fetchDingTalkAccessToken({
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    clientId: options.clientId,
    clientSecret: options.clientSecret,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const chunks = chunkMessageText(options.text, DINGTALK_MAX_CHUNK_CHARS);
  for (const chunk of chunks) {
    const sendRes = await fetchFn(`${base}/v1.0/robot/oToMessages/batchSend`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-acs-dingtalk-access-token": accessToken,
      },
      body: JSON.stringify({
        robotCode: options.robotCode,
        userIds: [options.userId],
        msgKey: "sampleMarkdown",
        msgParam: JSON.stringify({ title: "Wanex", text: chunk }),
      }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (!sendRes.ok) {
      throw new Error(`DingTalk proactive send failed with HTTP ${sendRes.status}.`);
    }
  }
}

export async function runDingTalkWsSession(options: {
  readonly endpoint: string;
  readonly ticket: string;
  readonly signal: AbortSignal;
  readonly wsFactory?: ChannelWebSocketFactory;
  readonly onReady: () => void;
  readonly onMessage: (msg: DingTalkInboundMessage) => void;
}): Promise<void> {
  const wsFactory = options.wsFactory ?? defaultWebSocketFactory;
  const separator = options.endpoint.includes("?") ? "&" : "?";
  const wsUrl = `${options.endpoint}${separator}ticket=${encodeURIComponent(options.ticket)}`;

  await new Promise<void>((resolve, reject) => {
    if (options.signal.aborted) {
      resolve();
      return;
    }
    let settled = false;
    const socket = wsFactory(wsUrl);

    const cleanup = () => {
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
      reject(err instanceof Error ? err : new Error("DingTalk Stream WebSocket error."));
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

    socket.addEventListener("open", () => {
      options.onReady();
    });

    socket.addEventListener("message", (event) => {
      void (async () => {
        const text = await wsMessageToText(event.data);
        const frame = parseJsonRecord(text);
        if (!frame) return;
        const headers = parseRecord(frame.headers);
        const messageId = typeof headers?.messageId === "string" ? headers.messageId : "";
        const topic = typeof headers?.topic === "string" ? headers.topic : "";
        const frameType = typeof frame.type === "string" ? frame.type : "";

        // System ping or disconnect frames
        if (frameType === "SYSTEM") {
          if (topic === "ping" && socket.readyState === WS_READY_OPEN) {
            socket.send(
              JSON.stringify({
                code: 200,
                headers: { contentType: "application/json", messageId },
                message: "OK",
                data: typeof frame.data === "string" ? frame.data : JSON.stringify(frame.data ?? {}),
              }),
            );
          } else if (topic === "disconnect") {
            finishReject(new Error("DingTalk Stream requested reconnect."));
          }
          return;
        }

        if (frameType === "CALLBACK" && topic === DINGTALK_BOT_CALLBACK_TOPIC) {
          // Immediately ACK callback frame so DingTalk does not retry.
          if (socket.readyState === WS_READY_OPEN && messageId.length > 0) {
            socket.send(
              JSON.stringify({
                code: 200,
                headers: { contentType: "application/json", messageId },
                message: "OK",
                data: JSON.stringify({ response: null }),
              }),
            );
          }
          const inbound = parseDingTalkCallbackData(frame.data, messageId);
          if (inbound) options.onMessage(inbound);
        }
      })();
    });

    socket.addEventListener("close", () => {
      if (options.signal.aborted) finishResolve();
      else finishReject(new Error("DingTalk Stream WebSocket closed."));
    });
    socket.addEventListener("error", () => {
      finishReject(new Error("DingTalk Stream WebSocket connection failed."));
    });
  });
}

function parseDingTalkCallbackData(
  rawData: unknown,
  fallbackId: string,
): DingTalkInboundMessage | undefined {
  const data =
    typeof rawData === "string" ? parseJsonRecord(rawData) : parseRecord(rawData);
  if (!data) return undefined;
  const msgType = typeof data.msgtype === "string" ? data.msgtype.trim() : "text";
  const contentObj = parseRecord(data.content);
  const textObj = parseRecord(data.text);
  let text = typeof textObj?.content === "string" ? textObj.content.trim() : "";
  const attachments: DingTalkInboundAttachment[] = [];

  if (msgType === "picture" && contentObj) {
    const downloadCode =
      typeof contentObj.downloadCode === "string" ? contentObj.downloadCode.trim() : "";
    if (downloadCode.length > 0) {
      attachments.push({ kind: "image", downloadCode, filename: "image.jpg" });
    }
  } else if (msgType === "audio" && contentObj) {
    const downloadCode =
      typeof contentObj.downloadCode === "string" ? contentObj.downloadCode.trim() : undefined;
    const recognition =
      typeof contentObj.recognition === "string" && contentObj.recognition.trim().length > 0
        ? contentObj.recognition.trim()
        : undefined;
    if (downloadCode || recognition) {
      attachments.push({
        kind: "audio",
        ...(downloadCode ? { downloadCode } : {}),
        ...(recognition ? { preTranscribedText: recognition } : {}),
        filename: "voice.ogg",
      });
    }
  } else if (msgType === "file" && contentObj) {
    const downloadCode =
      typeof contentObj.downloadCode === "string" ? contentObj.downloadCode.trim() : "";
    const fileName =
      typeof contentObj.fileName === "string" && contentObj.fileName.trim().length > 0
        ? contentObj.fileName.trim()
        : undefined;
    if (downloadCode.length > 0) {
      attachments.push({
        kind: "file",
        downloadCode,
        ...(fileName === undefined ? {} : { filename: fileName }),
      });
    }
  } else if (msgType === "richText" && contentObj) {
    const rich = Array.isArray(contentObj.richText) ? contentObj.richText : [];
    const parts: string[] = [];
    for (const item of rich) {
      const rec = parseRecord(item);
      if (!rec) continue;
      if (typeof rec.text === "string" && rec.text.trim().length > 0) {
        parts.push(rec.text.trim());
      } else if (typeof rec.downloadCode === "string" && rec.downloadCode.trim().length > 0) {
        attachments.push({
          kind: "image",
          downloadCode: rec.downloadCode.trim(),
          filename: "image.jpg",
        });
      }
    }
    if (text.length === 0) text = parts.join("\n").trim();
  }

  const sessionWebhook =
    typeof data.sessionWebhook === "string" ? data.sessionWebhook.trim() : "";
  const conversationId =
    typeof data.conversationId === "string" ? data.conversationId.trim() : "";
  const senderId =
    typeof data.senderStaffId === "string" && data.senderStaffId.trim().length > 0
      ? data.senderStaffId.trim()
      : typeof data.senderId === "string"
        ? data.senderId.trim()
        : "";
  if ((text.length === 0 && attachments.length === 0) || !sessionWebhook || !conversationId || !senderId) {
    return undefined;
  }

  const senderLabel =
    typeof data.senderNick === "string" && data.senderNick.trim().length > 0
      ? data.senderNick.trim()
      : senderId;
  const chatType = data.conversationType === "2" ? "group" : "dm";
  const messageId =
    typeof data.msgId === "string" && data.msgId.trim().length > 0
      ? data.msgId.trim()
      : fallbackId || `${conversationId}:${Date.now()}`;
  const robotCode =
    typeof data.robotCode === "string" && data.robotCode.trim().length > 0
      ? data.robotCode.trim()
      : undefined;
  const sessionWebhookExpiredTime =
    typeof data.sessionWebhookExpiredTime === "number"
      ? data.sessionWebhookExpiredTime
      : undefined;

  return {
    messageId,
    conversationId,
    chatType,
    senderId,
    senderLabel,
    ...(robotCode === undefined ? {} : { robotCode }),
    text,
    sessionWebhook,
    ...(sessionWebhookExpiredTime === undefined ? {} : { sessionWebhookExpiredTime }),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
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
