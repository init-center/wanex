import {
  downloadBoundedBytes,
  inferDefaultFilename,
  inferMediaType,
  maxBytesForInboundKind,
  sanitizeFilename,
  type ChannelDownloadedMedia,
  type ChannelInboundAttachmentKind,
} from "../media.js";
import {
  decodePbbp2Frame,
  encodePbbp2Frame,
  FRAME_TYPE_CONTROL,
  FRAME_TYPE_DATA,
  getPbbp2Header,
  type Pbbp2Frame,
} from "./feishu-pbbp2.js";
import { chunkMessageText } from "./wechat-ilink.js";
import {
  defaultWebSocketFactory,
  WS_READY_OPEN,
  wsMessageToBytes,
  type ChannelWebSocketFactory,
} from "./ws.js";

export type FeishuDomain = "feishu" | "lark";

export const FEISHU_OPEN_BASE_URL = "https://open.feishu.cn";
export const LARK_OPEN_BASE_URL = "https://open.larksuite.com";
const FEISHU_MAX_CHUNK_CHARS = 4_000;
const FEISHU_DEFAULT_PING_INTERVAL_SEC = 120;
const MAX_SEEN_EVENT_IDS = 256;

export interface FeishuInboundAttachment {
  readonly kind: ChannelInboundAttachmentKind;
  readonly fileKey: string;
  readonly resourceType: "image" | "file";
  readonly filename?: string;
}

export interface FeishuInboundMessage {
  readonly eventId: string;
  readonly messageId: string;
  readonly chatId: string;
  readonly chatType: "p2p" | "group";
  readonly senderOpenId: string;
  readonly text: string;
  readonly hasMentions: boolean;
  readonly attachments?: readonly FeishuInboundAttachment[];
}

export class FeishuAuthInvalidError extends Error {
  constructor(message = "Feishu/Lark App ID or App Secret is invalid.") {
    super(message);
    this.name = "FeishuAuthInvalidError";
  }
}

export function resolveFeishuBaseUrl(domain?: FeishuDomain, baseUrl?: string): string {
  if (baseUrl && baseUrl.trim().length > 0) {
    return baseUrl.trim().replace(/\/+$/, "");
  }
  return domain === "lark" ? LARK_OPEN_BASE_URL : FEISHU_OPEN_BASE_URL;
}

export async function fetchFeishuTenantAccessToken(options: {
  readonly baseUrl: string;
  readonly appId: string;
  readonly appSecret: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<{ readonly token: string; readonly expireSeconds: number }> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(
    `${options.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
    {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        app_id: options.appId,
        app_secret: options.appSecret,
      }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  );
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.status === 401 || response.status === 403 || (typeof body.code === "number" && body.code !== 0)) {
    const code = typeof body.code === "number" ? body.code : response.status;
    const msg = typeof body.msg === "string" ? body.msg : `error ${code}`;
    if (code === 10003 || code === 10014 || code === 20001 || response.status === 401 || response.status === 403) {
      throw new FeishuAuthInvalidError(msg);
    }
    throw new FeishuAuthInvalidError(`Feishu auth failed: ${msg}`);
  }
  const token = typeof body.tenant_access_token === "string" ? body.tenant_access_token.trim() : "";
  if (token.length === 0) {
    throw new FeishuAuthInvalidError("Feishu did not return a tenant access token.");
  }
  const expireSeconds =
    typeof body.expire === "number" && body.expire > 0 ? body.expire : 7_200;
  return { token, expireSeconds };
}

export async function fetchFeishuWsEndpoint(options: {
  readonly baseUrl: string;
  readonly appId: string;
  readonly appSecret: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<{
  readonly url: string;
  readonly pingIntervalSeconds: number;
  readonly serviceId: number;
}> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(`${options.baseUrl}/callback/ws/endpoint`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      locale: "zh",
    },
    body: JSON.stringify({
      AppID: options.appId,
      AppSecret: options.appSecret,
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const code = typeof body.code === "number" ? body.code : 0;
  if (response.status === 401 || response.status === 403 || code === 1 || code === 1000040343) {
    throw new FeishuAuthInvalidError(
      typeof body.msg === "string" ? body.msg : "Feishu long-connection auth rejected.",
    );
  }
  const data =
    typeof body.data === "object" && body.data !== null && !Array.isArray(body.data)
      ? (body.data as Record<string, unknown>)
      : body;
  const url = typeof data.URL === "string" ? data.URL.trim() : typeof data.url === "string" ? data.url.trim() : "";
  if (!response.ok || code !== 0 || url.length === 0) {
    throw new Error(
      typeof body.msg === "string" && body.msg.length > 0
        ? body.msg
        : `Feishu WebSocket endpoint handshake failed (HTTP ${response.status}).`,
    );
  }
  const cfg =
    typeof data.ClientConfig === "object" && data.ClientConfig !== null && !Array.isArray(data.ClientConfig)
      ? (data.ClientConfig as Record<string, unknown>)
      : {};
  const pingIntervalSeconds =
    typeof cfg.PingInterval === "number" && cfg.PingInterval > 0
      ? cfg.PingInterval
      : FEISHU_DEFAULT_PING_INTERVAL_SEC;
  let serviceId = 0;
  try {
    const parsedUrl = new URL(url);
    const sid = Number(parsedUrl.searchParams.get("service_id"));
    if (Number.isSafeInteger(sid)) serviceId = sid;
  } catch {
    serviceId = 0;
  }
  return { url, pingIntervalSeconds, serviceId };
}

export async function sendFeishuTextMessage(options: {
  readonly baseUrl: string;
  readonly tenantAccessToken: string;
  readonly receiveIdType: "chat_id" | "open_id";
  readonly receiveId: string;
  readonly text: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const chunks = chunkMessageText(options.text, FEISHU_MAX_CHUNK_CHARS);
  for (const chunk of chunks) {
    const response = await fetchFn(
      `${options.baseUrl}/open-apis/im/v1/messages?receive_id_type=${encodeURIComponent(options.receiveIdType)}`,
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json; charset=utf-8",
          authorization: `Bearer ${options.tenantAccessToken}`,
        },
        body: JSON.stringify({
          receive_id: options.receiveId,
          msg_type: "text",
          content: JSON.stringify({ text: chunk }),
        }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
    );
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || (typeof body.code === "number" && body.code !== 0)) {
      throw new Error(
        typeof body.msg === "string" && body.msg.length > 0
          ? `Feishu send message failed: ${body.msg}`
          : `Feishu send message failed with HTTP ${response.status}.`,
      );
    }
  }
}

export async function downloadFeishuMessageResource(options: {
  readonly baseUrl: string;
  readonly tenantAccessToken: string;
  readonly messageId: string;
  readonly fileKey: string;
  readonly resourceType: "image" | "file";
  readonly filename?: string;
  readonly fallbackKind?: ChannelInboundAttachmentKind;
  readonly maxBytes?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<ChannelDownloadedMedia> {
  const maxBytes = options.maxBytes ?? maxBytesForInboundKind(options.fallbackKind ?? "file");
  const url = `${options.baseUrl}/open-apis/im/v1/messages/${encodeURIComponent(options.messageId)}/resources/${encodeURIComponent(options.fileKey)}?type=${encodeURIComponent(options.resourceType)}`;
  const downloaded = await downloadBoundedBytes({
    url,
    headers: {
      authorization: `Bearer ${options.tenantAccessToken}`,
    },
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
  const filename = sanitizeFilename(rawName, inferDefaultFilename(mediaType, "feishu"));
  return { content: downloaded.content, mediaType, filename };
}

export async function sendFeishuMediaMessage(options: {
  readonly baseUrl: string;
  readonly tenantAccessToken: string;
  readonly receiveIdType: "chat_id" | "open_id";
  readonly receiveId: string;
  readonly kind: "image" | "audio" | "video" | "document" | "file";
  readonly content: Uint8Array;
  readonly mediaType: string;
  readonly filename: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const safeBytes = new Uint8Array(options.content.byteLength);
  safeBytes.set(options.content);
  const uploadAsImage =
    options.kind === "image" &&
    (options.mediaType === "image/png" ||
      options.mediaType === "image/jpeg" ||
      options.mediaType === "image/gif" ||
      options.mediaType === "image/webp");

  let msgType: "image" | "file";
  let msgContent: Record<string, string>;

  if (uploadAsImage) {
    const form = new FormData();
    form.append("image_type", "message");
    form.append("image", new Blob([safeBytes], { type: options.mediaType }), options.filename);
    const upRes = await fetchFn(`${options.baseUrl}/open-apis/im/v1/images`, {
      method: "POST",
      headers: { authorization: `Bearer ${options.tenantAccessToken}` },
      body: form,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const upBody = (await upRes.json().catch(() => ({}))) as Record<string, unknown>;
    const upData = asRecord(upBody.data);
    const imageKey = typeof upData?.image_key === "string" ? upData.image_key.trim() : "";
    if (!upRes.ok || (typeof upBody.code === "number" && upBody.code !== 0) || !imageKey) {
      throw new Error(
        typeof upBody.msg === "string" && upBody.msg.length > 0
          ? `Feishu image upload failed: ${upBody.msg}`
          : `Feishu image upload failed with HTTP ${upRes.status}.`,
      );
    }
    msgType = "image";
    msgContent = { image_key: imageKey };
  } else {
    const form = new FormData();
    form.append("file_type", "stream");
    form.append("file_name", options.filename);
    form.append("file", new Blob([safeBytes], { type: options.mediaType }), options.filename);
    const upRes = await fetchFn(`${options.baseUrl}/open-apis/im/v1/files`, {
      method: "POST",
      headers: { authorization: `Bearer ${options.tenantAccessToken}` },
      body: form,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const upBody = (await upRes.json().catch(() => ({}))) as Record<string, unknown>;
    const upData = asRecord(upBody.data);
    const fileKey = typeof upData?.file_key === "string" ? upData.file_key.trim() : "";
    if (!upRes.ok || (typeof upBody.code === "number" && upBody.code !== 0) || !fileKey) {
      throw new Error(
        typeof upBody.msg === "string" && upBody.msg.length > 0
          ? `Feishu file upload failed: ${upBody.msg}`
          : `Feishu file upload failed with HTTP ${upRes.status}.`,
      );
    }
    msgType = "file";
    msgContent = { file_key: fileKey };
  }

  const sendRes = await fetchFn(
    `${options.baseUrl}/open-apis/im/v1/messages?receive_id_type=${encodeURIComponent(options.receiveIdType)}`,
    {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json; charset=utf-8",
        authorization: `Bearer ${options.tenantAccessToken}`,
      },
      body: JSON.stringify({
        receive_id: options.receiveId,
        msg_type: msgType,
        content: JSON.stringify(msgContent),
      }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  );
  const sendBody = (await sendRes.json().catch(() => ({}))) as Record<string, unknown>;
  if (!sendRes.ok || (typeof sendBody.code === "number" && sendBody.code !== 0)) {
    throw new Error(
      typeof sendBody.msg === "string" && sendBody.msg.length > 0
        ? `Feishu send media failed: ${sendBody.msg}`
        : `Feishu send media failed with HTTP ${sendRes.status}.`,
    );
  }
}

export function parseFeishuEventPayload(payload: Uint8Array): FeishuInboundMessage | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const envelope = raw as Record<string, unknown>;
  const header = asRecord(envelope.header);
  const event = asRecord(envelope.event);
  if (!header || !event) return undefined;
  if (header.event_type !== "im.message.receive_v1") return undefined;

  const sender = asRecord(event.sender);
  const senderId = asRecord(sender?.sender_id);
  const message = asRecord(event.message);
  if (!sender || !senderId || !message) return undefined;
  if (sender.sender_type === "app") return undefined;

  const eventId = typeof header.event_id === "string" ? header.event_id : "";
  const messageId = typeof message.message_id === "string" ? message.message_id : "";
  const chatId = typeof message.chat_id === "string" ? message.chat_id : "";
  const senderOpenId = typeof senderId.open_id === "string" ? senderId.open_id : "";
  const chatType = message.chat_type === "group" ? "group" : "p2p";
  if (!messageId || !chatId || !senderOpenId) return undefined;

  const msgType = typeof message.message_type === "string" ? message.message_type : "";
  let parsedContent: Record<string, unknown> | undefined;
  if (typeof message.content === "string") {
    try {
      parsedContent = asRecord(JSON.parse(message.content));
    } catch {
      parsedContent = undefined;
    }
  }

  let text = "";
  const attachments: FeishuInboundAttachment[] = [];

  if (msgType === "text") {
    if (typeof parsedContent?.text === "string") text = parsedContent.text;
    else if (typeof message.content === "string") text = message.content;
  } else if (msgType === "image") {
    const key = typeof parsedContent?.image_key === "string" ? parsedContent.image_key.trim() : "";
    if (key) attachments.push({ kind: "image", fileKey: key, resourceType: "image" });
  } else if (msgType === "file") {
    const key = typeof parsedContent?.file_key === "string" ? parsedContent.file_key.trim() : "";
    const fileName =
      typeof parsedContent?.file_name === "string" && parsedContent.file_name.trim().length > 0
        ? parsedContent.file_name.trim()
        : undefined;
    if (key) {
      attachments.push({
        kind: "file",
        fileKey: key,
        resourceType: "file",
        ...(fileName === undefined ? {} : { filename: fileName }),
      });
    }
  } else if (msgType === "audio") {
    const key = typeof parsedContent?.file_key === "string" ? parsedContent.file_key.trim() : "";
    if (key) {
      attachments.push({
        kind: "audio",
        fileKey: key,
        resourceType: "file",
        filename: "voice.ogg",
      });
    }
  } else if (msgType === "media") {
    const key = typeof parsedContent?.file_key === "string" ? parsedContent.file_key.trim() : "";
    const fileName =
      typeof parsedContent?.file_name === "string" && parsedContent.file_name.trim().length > 0
        ? parsedContent.file_name.trim()
        : "video.mp4";
    if (key) {
      attachments.push({
        kind: "video",
        fileKey: key,
        resourceType: "file",
        filename: fileName,
      });
    }
  } else if (msgType === "post" && parsedContent) {
    const postBody = resolveFeishuPostLocale(parsedContent);
    const title = typeof postBody?.title === "string" ? postBody.title.trim() : "";
    const lines: string[] = [];
    if (title.length > 0) lines.push(title);
    const rows = Array.isArray(postBody?.content) ? postBody.content : [];
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const lineParts: string[] = [];
      for (const node of row) {
        const rec = asRecord(node);
        if (!rec) continue;
        if (rec.tag === "text" && typeof rec.text === "string") {
          lineParts.push(rec.text);
        } else if (rec.tag === "a" && typeof rec.text === "string") {
          lineParts.push(rec.text);
        } else if (rec.tag === "img" && typeof rec.image_key === "string" && rec.image_key.trim()) {
          attachments.push({
            kind: "image",
            fileKey: rec.image_key.trim(),
            resourceType: "image",
          });
        }
      }
      const line = lineParts.join("").trim();
      if (line.length > 0) lines.push(line);
    }
    text = lines.join("\n");
  } else {
    return undefined;
  }

  const mentions = Array.isArray(message.mentions) ? message.mentions : [];
  for (const mention of mentions) {
    const rec = asRecord(mention);
    if (typeof rec?.key === "string" && rec.key.length > 0) {
      text = text.replaceAll(rec.key, "");
    }
  }
  text = text.trim();
  if (text.length === 0 && attachments.length === 0) return undefined;

  return {
    eventId: eventId || messageId,
    messageId,
    chatId,
    chatType,
    senderOpenId,
    text,
    hasMentions: mentions.length > 0,
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

function resolveFeishuPostLocale(
  parsed: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (Array.isArray(parsed.content)) return parsed;
  for (const key of ["zh_cn", "en_us", "ja_jp"]) {
    const nested = asRecord(parsed[key]);
    if (nested && Array.isArray(nested.content)) return nested;
  }
  for (const value of Object.values(parsed)) {
    const nested = asRecord(value);
    if (nested && Array.isArray(nested.content)) return nested;
  }
  return undefined;
}

export class FeishuFragmentAssembler {
  readonly #buckets = new Map<
    string,
    { readonly parts: Array<Uint8Array | undefined>; readonly sum: number; readonly createdAt: number }
  >();

  combine(messageId: string, sum: number, seq: number, chunk: Uint8Array): Uint8Array | undefined {
    if (sum <= 1) return chunk;
    this.#prune();
    let bucket = this.#buckets.get(messageId);
    if (!bucket || bucket.sum !== sum) {
      bucket = {
        parts: Array.from({ length: sum }, () => undefined),
        sum,
        createdAt: Date.now(),
      };
      this.#buckets.set(messageId, bucket);
    }
    if (seq >= 0 && seq < sum) {
      bucket.parts[seq] = chunk;
    }
    if (bucket.parts.some((p) => p === undefined)) return undefined;
    this.#buckets.delete(messageId);
    let total = 0;
    for (const part of bucket.parts) total += part!.byteLength;
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const part of bucket.parts) {
      merged.set(part!, offset);
      offset += part!.byteLength;
    }
    return merged;
  }

  #prune(): void {
    const cutoff = Date.now() - 30_000;
    for (const [id, bucket] of this.#buckets) {
      if (bucket.createdAt < cutoff) this.#buckets.delete(id);
    }
  }
}

export async function runFeishuWsSession(options: {
  readonly url: string;
  readonly serviceId: number;
  readonly pingIntervalSeconds: number;
  readonly signal: AbortSignal;
  readonly wsFactory?: ChannelWebSocketFactory;
  readonly onReady: () => void;
  readonly onMessage: (msg: FeishuInboundMessage) => void;
}): Promise<void> {
  const wsFactory = options.wsFactory ?? defaultWebSocketFactory;
  const assembler = new FeishuFragmentAssembler();
  const seenEvents: string[] = [];
  const seenEventSet = new Set<string>();
  let pingSeq = 1n;

  await new Promise<void>((resolve, reject) => {
    if (options.signal.aborted) {
      resolve();
      return;
    }
    let settled = false;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    const socket = wsFactory(options.url);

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
      reject(err instanceof Error ? err : new Error("Feishu WebSocket error."));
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

    const sendPing = () => {
      if (socket.readyState !== WS_READY_OPEN) return;
      const frame: Pbbp2Frame = {
        seqId: pingSeq++,
        logId: 0n,
        service: options.serviceId,
        method: FRAME_TYPE_CONTROL,
        headers: [{ key: "type", value: "ping" }],
      };
      try {
        socket.send(encodePbbp2Frame(frame));
      } catch {
        // Socket close handler triggers reconnect.
      }
    };

    socket.addEventListener("open", () => {
      options.onReady();
      sendPing();
      pingTimer = setInterval(sendPing, Math.max(10, options.pingIntervalSeconds) * 1_000);
    });

    socket.addEventListener("message", (event) => {
      void (async () => {
        const startedAt = Date.now();
        const rawBytes = await wsMessageToBytes(event.data);
        if (rawBytes.byteLength === 0) return;
        let frame: Pbbp2Frame;
        try {
          frame = decodePbbp2Frame(rawBytes);
        } catch {
          return;
        }
        const msgType = getPbbp2Header(frame.headers, "type");
        if (frame.method === FRAME_TYPE_CONTROL) {
          return;
        }
        if (frame.method !== FRAME_TYPE_DATA || msgType !== "event") {
          return;
        }

        // Immediately send binary ACK within Feishu's 3-second deadline.
        if (socket.readyState === WS_READY_OPEN) {
          const ackFrame: Pbbp2Frame = {
            ...frame,
            headers: [
              ...frame.headers,
              { key: "biz_rt", value: String(Date.now() - startedAt) },
            ],
            payload: new TextEncoder().encode(JSON.stringify({ code: 200 })),
          };
          try {
            socket.send(encodePbbp2Frame(ackFrame));
          } catch {
            // Ignore ACK send error if socket closed concurrently.
          }
        }

        if (!frame.payload || frame.payload.byteLength === 0) return;
        const messageId = getPbbp2Header(frame.headers, "message_id") ?? String(frame.seqId);
        const sum = Number(getPbbp2Header(frame.headers, "sum") ?? "1") || 1;
        const seq = Number(getPbbp2Header(frame.headers, "seq") ?? "0") || 0;
        const assembled = assembler.combine(messageId, sum, seq, frame.payload);
        if (!assembled) return;

        const inbound = parseFeishuEventPayload(assembled);
        if (!inbound) return;
        if (seenEventSet.has(inbound.eventId)) return;
        seenEventSet.add(inbound.eventId);
        seenEvents.push(inbound.eventId);
        if (seenEvents.length > MAX_SEEN_EVENT_IDS) {
          const oldest = seenEvents.shift();
          if (oldest !== undefined) seenEventSet.delete(oldest);
        }
        options.onMessage(inbound);
      })();
    });

    socket.addEventListener("close", () => {
      if (options.signal.aborted) finishResolve();
      else finishReject(new Error("Feishu WebSocket closed."));
    });
    socket.addEventListener("error", () => {
      finishReject(new Error("Feishu WebSocket connection failed."));
    });
  });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
