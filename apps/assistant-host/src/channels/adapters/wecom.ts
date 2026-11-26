import { createHash, randomUUID } from "node:crypto";
import {
  decryptWecomAesCbc,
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
  type ChannelWebSocket,
  type ChannelWebSocketFactory,
} from "./ws.js";

export const DEFAULT_WECOM_AIBOT_WS_URL = "wss://openws.work.weixin.qq.com";
const WECOM_PING_INTERVAL_MS = 30_000;
const WECOM_MAX_CHUNK_CHARS = 4_000;
export const WECOM_MAX_INLINE_IMAGE_BYTES = 2 * 1024 * 1024;

export interface WecomInboundAttachment {
  readonly kind: ChannelInboundAttachmentKind;
  readonly url?: string;
  readonly aesKey?: string;
  readonly filename?: string;
  readonly preTranscribedText?: string;
}

export interface WecomInboundMessage {
  readonly msgId: string;
  readonly reqId: string;
  readonly chatId: string;
  readonly chatType: "single" | "group";
  readonly fromUserId: string;
  readonly text: string;
  readonly attachments?: readonly WecomInboundAttachment[];
}

export interface WecomStreamImageItem {
  readonly base64: string;
  readonly md5: string;
}

export interface WecomStreamResponder {
  sendStream(
    streamId: string,
    content: string,
    finish: boolean,
    images?: readonly WecomStreamImageItem[],
  ): void;
}

export interface WecomLiveHandle {
  sendProactiveMarkdown(chatId: string, content: string): void;
}

export class WecomAuthInvalidError extends Error {
  constructor(message = "WeCom Bot ID or Secret is invalid.") {
    super(message);
    this.name = "WecomAuthInvalidError";
  }
}

export function normalizeWecomWsUrl(wsUrl?: string): string {
  const raw = (wsUrl ?? DEFAULT_WECOM_AIBOT_WS_URL).trim();
  return raw.length > 0 ? raw : DEFAULT_WECOM_AIBOT_WS_URL;
}

export function encodeWecomStreamImage(content: Uint8Array): WecomStreamImageItem | undefined {
  if (content.byteLength === 0 || content.byteLength > WECOM_MAX_INLINE_IMAGE_BYTES) {
    return undefined;
  }
  const md5 = createHash("md5").update(content).digest("hex");
  return {
    base64: Buffer.from(content).toString("base64"),
    md5,
  };
}

export async function downloadWecomMedia(options: {
  readonly url: string;
  readonly aesKey?: string;
  readonly filename?: string;
  readonly fallbackKind?: ChannelInboundAttachmentKind;
  readonly maxBytes?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<ChannelDownloadedMedia> {
  const maxBytes = options.maxBytes ?? maxBytesForInboundKind(options.fallbackKind ?? "file");
  const downloaded = await downloadBoundedBytes({
    url: options.url,
    maxBytes,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const content =
    options.aesKey && options.aesKey.trim().length > 0
      ? decryptWecomAesCbc(downloaded.content, options.aesKey)
      : downloaded.content;
  const rawName = options.filename ?? downloaded.contentDispositionFilename;
  const mediaType = inferMediaType({
    content,
    ...(downloaded.contentType === undefined ? {} : { declaredMediaType: downloaded.contentType }),
    ...(rawName === undefined ? {} : { filename: rawName }),
    ...(options.fallbackKind === undefined ? {} : { fallbackKind: options.fallbackKind }),
  });
  const filename = sanitizeFilename(rawName, inferDefaultFilename(mediaType, "wecom"));
  return { content, mediaType, filename };
}

export async function verifyWecomCredentials(options: {
  readonly wsUrl?: string;
  readonly botId: string;
  readonly secret: string;
  readonly wsFactory?: ChannelWebSocketFactory;
  readonly timeoutMs?: number;
}): Promise<void> {
  const wsFactory = options.wsFactory ?? defaultWebSocketFactory;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const reqId = `sub_${randomUUID().slice(0, 12)}`;

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const socket = wsFactory(normalizeWecomWsUrl(options.wsUrl));
    const timer = setTimeout(() => {
      finishReject(new Error("WeCom connection timed out."));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      try {
        socket.close(1000, "verified");
      } catch {
        // Ignore close errors.
      }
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
      reject(err instanceof Error ? err : new Error("WeCom verification failed."));
    };

    socket.addEventListener("open", () => {
      socket.send(
        JSON.stringify({
          cmd: "aibot_subscribe",
          headers: { req_id: reqId },
          body: { bot_id: options.botId, secret: options.secret },
        }),
      );
    });

    socket.addEventListener("message", (event) => {
      void (async () => {
        const text = await wsMessageToText(event.data);
        const frame = parseJsonRecord(text);
        if (!frame) return;
        const headers = parseRecord(frame.headers);
        if (headers?.req_id !== reqId && frame.cmd !== "aibot_subscribe") return;
        const errcode = typeof frame.errcode === "number" ? frame.errcode : 0;
        if (errcode !== 0) {
          finishReject(
            new WecomAuthInvalidError(
              typeof frame.errmsg === "string" && frame.errmsg.length > 0
                ? frame.errmsg
                : `WeCom authentication rejected (errcode ${errcode}).`,
            ),
          );
          return;
        }
        finishResolve();
      })();
    });

    socket.addEventListener("error", () => {
      finishReject(new Error("Could not connect to WeCom WebSocket gateway."));
    });
    socket.addEventListener("close", () => {
      if (!settled) finishReject(new Error("WeCom closed connection before auth completed."));
    });
  });
}

export async function runWecomWsSession(options: {
  readonly wsUrl?: string;
  readonly botId: string;
  readonly secret: string;
  readonly signal: AbortSignal;
  readonly wsFactory?: ChannelWebSocketFactory;
  readonly pingIntervalMs?: number;
  readonly onReady: (handle: WecomLiveHandle) => void;
  readonly onMessage: (msg: WecomInboundMessage, responder: WecomStreamResponder) => void;
}): Promise<void> {
  const wsFactory = options.wsFactory ?? defaultWebSocketFactory;
  const pingIntervalMs = options.pingIntervalMs ?? WECOM_PING_INTERVAL_MS;
  const subReqId = `sub_${randomUUID().slice(0, 12)}`;

  await new Promise<void>((resolve, reject) => {
    if (options.signal.aborted) {
      resolve();
      return;
    }
    let settled = false;
    let authenticated = false;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    const socket: ChannelWebSocket = wsFactory(normalizeWecomWsUrl(options.wsUrl));

    const cleanup = () => {
      if (pingTimer !== undefined) {
        clearInterval(pingTimer);
        pingTimer = undefined;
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
      reject(err instanceof Error ? err : new Error("WeCom WebSocket error."));
    };
    const onAbort = () => {
      try {
        socket.close(1000, "shutdown");
      } catch {
        // Ignore close errors during shutdown.
      }
      finishResolve();
    };
    options.signal.addEventListener("abort", onAbort, { once: true });

    const liveHandle: WecomLiveHandle = {
      sendProactiveMarkdown(chatId: string, content: string) {
        if (socket.readyState !== WS_READY_OPEN) {
          throw new Error("WeCom connection is not online.");
        }
        const chunks = chunkMessageText(content, WECOM_MAX_CHUNK_CHARS);
        for (const chunk of chunks) {
          socket.send(
            JSON.stringify({
              cmd: "aibot_send_msg",
              headers: { req_id: `send_${randomUUID().slice(0, 12)}` },
              body: {
                chatid: chatId,
                msgtype: "markdown",
                markdown: { content: chunk },
              },
            }),
          );
        }
      },
    };

    socket.addEventListener("open", () => {
      socket.send(
        JSON.stringify({
          cmd: "aibot_subscribe",
          headers: { req_id: subReqId },
          body: { bot_id: options.botId, secret: options.secret },
        }),
      );
    });

    socket.addEventListener("message", (event) => {
      void (async () => {
        const text = await wsMessageToText(event.data);
        const frame = parseJsonRecord(text);
        if (!frame) return;
        const headers = parseRecord(frame.headers);
        const cmd = typeof frame.cmd === "string" ? frame.cmd : "";

        // Subscribe ack
        if (!authenticated && (headers?.req_id === subReqId || cmd === "aibot_subscribe")) {
          const errcode = typeof frame.errcode === "number" ? frame.errcode : 0;
          if (errcode !== 0) {
            finishReject(
              new WecomAuthInvalidError(
                typeof frame.errmsg === "string" && frame.errmsg.length > 0
                  ? frame.errmsg
                  : `WeCom authentication rejected (errcode ${errcode}).`,
              ),
            );
            return;
          }
          authenticated = true;
          options.onReady(liveHandle);
          pingTimer = setInterval(() => {
            if (socket.readyState === WS_READY_OPEN) {
              try {
                socket.send(
                  JSON.stringify({
                    cmd: "ping",
                    headers: { req_id: `ping_${Date.now()}` },
                  }),
                );
              } catch {
                // Close event triggers reconnect.
              }
            }
          }, pingIntervalMs);
          return;
        }

        if (cmd === "aibot_msg_callback") {
          const inbound = parseWecomMessage(frame);
          if (!inbound) return;
          const responder: WecomStreamResponder = {
            sendStream(
              streamId: string,
              content: string,
              finish: boolean,
              images?: readonly WecomStreamImageItem[],
            ) {
              if (socket.readyState !== WS_READY_OPEN) return;
              const clipped =
                content.length > WECOM_MAX_CHUNK_CHARS
                  ? `${content.slice(0, WECOM_MAX_CHUNK_CHARS - 1)}…`
                  : content;
              const msgItems =
                images && images.length > 0
                  ? images.map((img) => ({
                      msgtype: "image",
                      image: { base64: img.base64, md5: img.md5 },
                    }))
                  : undefined;
              socket.send(
                JSON.stringify({
                  cmd: "aibot_respond_msg",
                  headers: { req_id: inbound.reqId },
                  body: {
                    msgid: inbound.msgId,
                    msgtype: "stream",
                    stream: {
                      id: streamId,
                      finish,
                      content: clipped,
                      ...(msgItems === undefined ? {} : { msg_item: msgItems }),
                    },
                  },
                }),
              );
            },
          };
          options.onMessage(inbound, responder);
        }
      })();
    });

    socket.addEventListener("close", () => {
      if (options.signal.aborted) finishResolve();
      else finishReject(new Error("WeCom WebSocket closed."));
    });
    socket.addEventListener("error", () => {
      finishReject(new Error("WeCom WebSocket connection failed."));
    });
  });
}

function parseWecomMessage(frame: Record<string, unknown>): WecomInboundMessage | undefined {
  const headers = parseRecord(frame.headers);
  const body = parseRecord(frame.body);
  if (!body) return undefined;
  const from = parseRecord(body.from);
  const fromUserId = typeof from?.userid === "string" ? from.userid.trim() : "";
  const msgId = typeof body.msgid === "string" ? body.msgid.trim() : "";
  const reqId =
    typeof headers?.req_id === "string" && headers.req_id.trim().length > 0
      ? headers.req_id.trim()
      : msgId || `req_${randomUUID().slice(0, 8)}`;
  const chatType = body.chattype === "group" ? "group" : "single";
  const chatId =
    typeof body.chatid === "string" && body.chatid.trim().length > 0
      ? body.chatid.trim()
      : fromUserId;
  if (!fromUserId || !chatId) return undefined;

  let text = "";
  const attachments: WecomInboundAttachment[] = [];
  if (body.msgtype === "text") {
    const textObj = parseRecord(body.text);
    if (typeof textObj?.content === "string") text = textObj.content;
  } else if (body.msgtype === "image") {
    const imgObj = parseRecord(body.image);
    const url = typeof imgObj?.url === "string" ? imgObj.url.trim() : "";
    const aesKey = typeof imgObj?.aeskey === "string" ? imgObj.aeskey.trim() : undefined;
    if (url.length > 0) {
      attachments.push({
        kind: "image",
        url,
        ...(aesKey ? { aesKey } : {}),
      });
    }
  } else if (body.msgtype === "voice") {
    const voiceObj = parseRecord(body.voice);
    const nativeText =
      typeof voiceObj?.content === "string" && voiceObj.content.trim().length > 0
        ? voiceObj.content.trim()
        : undefined;
    const url = typeof voiceObj?.url === "string" ? voiceObj.url.trim() : undefined;
    const aesKey = typeof voiceObj?.aeskey === "string" ? voiceObj.aeskey.trim() : undefined;
    if (nativeText || url) {
      attachments.push({
        kind: "audio",
        ...(url ? { url } : {}),
        ...(aesKey ? { aesKey } : {}),
        ...(nativeText ? { preTranscribedText: nativeText } : {}),
        filename: "voice.ogg",
      });
    }
  } else if (body.msgtype === "file") {
    const fileObj = parseRecord(body.file);
    const url = typeof fileObj?.url === "string" ? fileObj.url.trim() : "";
    const aesKey = typeof fileObj?.aeskey === "string" ? fileObj.aeskey.trim() : undefined;
    const filename =
      typeof fileObj?.filename === "string" && fileObj.filename.trim().length > 0
        ? fileObj.filename.trim()
        : typeof fileObj?.name === "string" && fileObj.name.trim().length > 0
          ? fileObj.name.trim()
          : undefined;
    if (url.length > 0) {
      attachments.push({
        kind: "file",
        url,
        ...(aesKey ? { aesKey } : {}),
        ...(filename === undefined ? {} : { filename }),
      });
    }
  } else if (body.msgtype === "mixed") {
    const mixed = parseRecord(body.mixed);
    const items = Array.isArray(mixed?.msg_item) ? mixed.msg_item : [];
    const parts: string[] = [];
    for (const item of items) {
      const rec = parseRecord(item);
      if (rec?.msgtype === "text") {
        const textObj = parseRecord(rec.text);
        if (typeof textObj?.content === "string" && textObj.content.trim().length > 0) {
          parts.push(textObj.content.trim());
        }
      } else if (rec?.msgtype === "image") {
        const imgObj = parseRecord(rec.image);
        const url = typeof imgObj?.url === "string" ? imgObj.url.trim() : "";
        const aesKey = typeof imgObj?.aeskey === "string" ? imgObj.aeskey.trim() : undefined;
        if (url.length > 0) {
          attachments.push({
            kind: "image",
            url,
            ...(aesKey ? { aesKey } : {}),
          });
        }
      }
    }
    text = parts.join("\n");
  }
  // Strip leading @BotName mentions in group messages.
  if (chatType === "group") {
    text = text.replace(/^@\S+\s*/u, "");
  }
  text = text.trim();
  if (text.length === 0 && attachments.length === 0) return undefined;

  return {
    msgId: msgId || reqId,
    reqId,
    chatId,
    chatType,
    fromUserId,
    text,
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
