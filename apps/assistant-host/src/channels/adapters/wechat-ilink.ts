import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  decryptWechatAesEcb,
  downloadBoundedBytes,
  encryptWechatAesEcb,
  inferDefaultFilename,
  inferMediaType,
  maxBytesForInboundKind,
  sanitizeFilename,
  type ChannelDownloadedMedia,
  type ChannelInboundAttachmentKind,
} from "../media.js";

export const DEFAULT_WECHAT_ILINK_BASE_URL = "https://ilinkai.weixin.qq.com";
export const DEFAULT_WECHAT_CDN_BASE_URL = "https://novac2c.cdn.weixin.qq.com/c2c";
export const WECHAT_ILINK_CHANNEL_VERSION = "1.0.2";
const WECHAT_ILINK_BOT_TYPE = "3";
const WECHAT_MAX_CHUNK_CHARS = 2_000;
const WECHAT_SESSION_EXPIRED_CODE = -14;

export interface WechatQrCodeResponse {
  readonly qrcode: string;
  readonly qrcodeImgContent: string;
}

export interface WechatQrStatusResponse {
  readonly status: "wait" | "scanned" | "confirmed" | "expired";
  readonly botToken?: string;
  readonly ilinkBotId?: string;
  readonly ilinkUserId?: string;
  readonly baseUrl?: string;
}

export interface WechatInboundAttachment {
  readonly kind: ChannelInboundAttachmentKind;
  readonly encryptQueryParam?: string;
  readonly fullUrl?: string;
  readonly aesKey?: string;
  readonly filename?: string;
  readonly preTranscribedText?: string;
}

export interface WechatInboundMessage {
  readonly messageId: string;
  readonly fromUserId: string;
  readonly text: string;
  readonly contextToken: string;
  readonly attachments?: readonly WechatInboundAttachment[];
}

export interface WechatGetUpdatesResult {
  readonly nextBuf: string;
  readonly messages: readonly WechatInboundMessage[];
}

export class WechatSessionExpiredError extends Error {
  constructor(message = "WeChat session expired; scan the QR code again.") {
    super(message);
    this.name = "WechatSessionExpiredError";
  }
}

export function normalizeWechatBaseUrl(baseUrl?: string): string {
  const raw = (baseUrl ?? DEFAULT_WECHAT_ILINK_BASE_URL).trim();
  if (raw.length === 0) return DEFAULT_WECHAT_ILINK_BASE_URL;
  return raw.replace(/\/+$/, "");
}

export function createWechatUinHeader(): string {
  const value = randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(value), "utf8").toString("base64");
}

function authHeaders(botToken: string): Record<string, string> {
  return {
    "content-type": "application/json",
    authorizationtype: "ilink_bot_token",
    authorization: `Bearer ${botToken}`,
    "x-wechat-uin": createWechatUinHeader(),
  };
}

export async function startWechatQrLogin(options: {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<WechatQrCodeResponse> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeWechatBaseUrl(options.baseUrl);
  const response = await fetchFn(
    `${base}/ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(WECHAT_ILINK_BOT_TYPE)}`,
    {
      method: "GET",
      headers: { accept: "application/json" },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  );
  if (!response.ok) {
    throw new Error(`WeChat QR request failed with HTTP ${response.status}.`);
  }
  const body = (await response.json()) as Record<string, unknown>;
  const qrcode = typeof body.qrcode === "string" ? body.qrcode.trim() : "";
  const content =
    typeof body.qrcode_img_content === "string" ? body.qrcode_img_content.trim() : "";
  if (qrcode.length === 0 || content.length === 0) {
    throw new Error("WeChat QR response did not include a valid QR code.");
  }
  return { qrcode, qrcodeImgContent: content };
}

export async function pollWechatQrStatus(options: {
  readonly baseUrl?: string;
  readonly qrcode: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<WechatQrStatusResponse> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeWechatBaseUrl(options.baseUrl);
  const response = await fetchFn(
    `${base}/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(options.qrcode)}`,
    {
      method: "GET",
      headers: {
        accept: "application/json",
        "ilink-app-clientversion": "1",
      },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  );
  if (!response.ok) {
    throw new Error(`WeChat QR status check failed with HTTP ${response.status}.`);
  }
  const body = (await response.json()) as Record<string, unknown>;
  const rawStatus = typeof body.status === "string" ? body.status.toLowerCase() : "wait";
  if (rawStatus === "confirmed") {
    const botToken = typeof body.bot_token === "string" ? body.bot_token.trim() : "";
    if (botToken.length === 0) {
      throw new Error("WeChat login confirmed without returning a bot token.");
    }
    return {
      status: "confirmed",
      botToken,
      ...(typeof body.ilink_bot_id === "string" && body.ilink_bot_id.trim().length > 0
        ? { ilinkBotId: body.ilink_bot_id.trim() }
        : {}),
      ...(typeof body.ilink_user_id === "string" && body.ilink_user_id.trim().length > 0
        ? { ilinkUserId: body.ilink_user_id.trim() }
        : {}),
      ...(typeof body.baseurl === "string" && body.baseurl.trim().length > 0
        ? { baseUrl: normalizeWechatBaseUrl(body.baseurl) }
        : {}),
    };
  }
  if (rawStatus === "scaned" || rawStatus === "scanned") {
    return { status: "scanned" };
  }
  if (rawStatus === "expired") {
    return { status: "expired" };
  }
  return { status: "wait" };
}

export async function pollWechatUpdates(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly getUpdatesBuf: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<WechatGetUpdatesResult> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeWechatBaseUrl(options.baseUrl);
  const response = await fetchFn(`${base}/ilink/bot/getupdates`, {
    method: "POST",
    headers: authHeaders(options.botToken),
    body: JSON.stringify({
      get_updates_buf: options.getUpdatesBuf,
      base_info: { channel_version: WECHAT_ILINK_CHANNEL_VERSION },
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  if (response.status === 401 || response.status === 403) {
    throw new WechatSessionExpiredError();
  }
  if (!response.ok) {
    throw new Error(`WeChat getupdates failed with HTTP ${response.status}.`);
  }
  const body = (await response.json()) as Record<string, unknown>;
  const code =
    typeof body.errcode === "number"
      ? body.errcode
      : typeof body.ret === "number"
        ? body.ret
        : 0;
  if (code === WECHAT_SESSION_EXPIRED_CODE) {
    throw new WechatSessionExpiredError();
  }
  if (code !== 0) {
    const errMsg = typeof body.errmsg === "string" ? body.errmsg : `error code ${code}`;
    throw new Error(`WeChat getupdates rejected: ${errMsg}`);
  }
  const nextBuf =
    typeof body.get_updates_buf === "string" ? body.get_updates_buf : options.getUpdatesBuf;
  const rawMsgs = Array.isArray(body.msgs) ? body.msgs : [];
  const messages: WechatInboundMessage[] = [];
  for (let i = 0; i < rawMsgs.length; i += 1) {
    const raw = rawMsgs[i];
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const msg = raw as Record<string, unknown>;
    // message_type 1 = user message; ignore bot echo (2) or system frames.
    if (msg.message_type !== undefined && msg.message_type !== 1) continue;
    const fromUserId = typeof msg.from_user_id === "string" ? msg.from_user_id.trim() : "";
    const contextToken =
      typeof msg.context_token === "string" ? msg.context_token.trim() : "";
    if (fromUserId.length === 0 || contextToken.length === 0) continue;
    const extracted = extractWechatItems(msg.item_list);
    if (extracted.text.length === 0 && extracted.attachments.length === 0) continue;
    const messageId =
      typeof msg.message_id === "string" || typeof msg.message_id === "number"
        ? String(msg.message_id)
        : typeof msg.msg_id === "string" || typeof msg.msg_id === "number"
          ? String(msg.msg_id)
          : `${fromUserId}:${contextToken}:${i}`;
    messages.push({
      messageId,
      fromUserId,
      text: extracted.text,
      contextToken,
      ...(extracted.attachments.length > 0 ? { attachments: extracted.attachments } : {}),
    });
  }
  return { nextBuf, messages };
}

export async function sendWechatTextMessage(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly toUserId: string;
  readonly contextToken: string;
  readonly text: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeWechatBaseUrl(options.baseUrl);
  const chunks = chunkMessageText(options.text, WECHAT_MAX_CHUNK_CHARS);
  for (const chunk of chunks) {
    const response = await fetchFn(`${base}/ilink/bot/sendmessage`, {
      method: "POST",
      headers: authHeaders(options.botToken),
      body: JSON.stringify({
        msg: {
          from_user_id: "",
          to_user_id: options.toUserId,
          client_id: `wanex-${randomUUID()}`,
          message_type: 2,
          message_state: 2,
          context_token: options.contextToken,
          item_list: [{ type: 1, text_item: { text: chunk } }],
        },
        base_info: { channel_version: WECHAT_ILINK_CHANNEL_VERSION },
      }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (response.status === 401 || response.status === 403) {
      throw new WechatSessionExpiredError();
    }
    if (!response.ok) {
      throw new Error(`WeChat sendmessage failed with HTTP ${response.status}.`);
    }
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const code =
      typeof body.errcode === "number"
        ? body.errcode
        : typeof body.ret === "number"
          ? body.ret
          : 0;
    if (code === WECHAT_SESSION_EXPIRED_CODE) {
      throw new WechatSessionExpiredError();
    }
    if (code !== 0) {
      const errMsg = typeof body.errmsg === "string" ? body.errmsg : `error code ${code}`;
      throw new Error(`WeChat sendmessage rejected: ${errMsg}`);
    }
  }
}

export async function downloadWechatCdnMedia(options: {
  readonly cdnBaseUrl?: string;
  readonly encryptQueryParam?: string;
  readonly fullUrl?: string;
  readonly aesKey?: string;
  readonly filename?: string;
  readonly fallbackKind?: ChannelInboundAttachmentKind;
  readonly maxBytes?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<ChannelDownloadedMedia> {
  const cdnBase = (options.cdnBaseUrl ?? DEFAULT_WECHAT_CDN_BASE_URL).replace(/\/+$/, "");
  const downloadUrl =
    options.fullUrl && options.fullUrl.trim().length > 0
      ? options.fullUrl.trim()
      : options.encryptQueryParam && options.encryptQueryParam.trim().length > 0
        ? `${cdnBase}/download?encrypted_query_param=${encodeURIComponent(options.encryptQueryParam.trim())}`
        : "";
  if (downloadUrl.length === 0) {
    throw new Error("WeChat media item did not contain a download handle.");
  }
  const maxBytes = options.maxBytes ?? maxBytesForInboundKind(options.fallbackKind ?? "file");
  const downloaded = await downloadBoundedBytes({
    url: downloadUrl,
    maxBytes,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const content =
    options.aesKey && options.aesKey.trim().length > 0
      ? decryptWechatAesEcb(downloaded.content, options.aesKey)
      : downloaded.content;
  const rawName = options.filename ?? downloaded.contentDispositionFilename;
  const mediaType = inferMediaType({
    content,
    ...(downloaded.contentType === undefined ? {} : { declaredMediaType: downloaded.contentType }),
    ...(rawName === undefined ? {} : { filename: rawName }),
    ...(options.fallbackKind === undefined ? {} : { fallbackKind: options.fallbackKind }),
  });
  const filename = sanitizeFilename(rawName, inferDefaultFilename(mediaType, "wechat"));
  return { content, mediaType, filename };
}

export async function sendWechatMediaMessage(options: {
  readonly baseUrl?: string;
  readonly cdnBaseUrl?: string;
  readonly botToken: string;
  readonly toUserId: string;
  readonly contextToken: string;
  readonly kind: "image" | "audio" | "video" | "document" | "file";
  readonly content: Uint8Array;
  readonly mediaType: string;
  readonly filename: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeWechatBaseUrl(options.baseUrl);
  const cdnBase = (options.cdnBaseUrl ?? DEFAULT_WECHAT_CDN_BASE_URL).replace(/\/+$/, "");
  const isImage = options.kind === "image" && options.mediaType.startsWith("image/");
  const aesKey = randomBytes(16);
  const aesKeyHex = aesKey.toString("hex");
  const encrypted = encryptWechatAesEcb(options.content, aesKey);
  const rawMd5 = createHash("md5").update(options.content).digest("hex");
  const filekey = randomBytes(16).toString("hex");

  const uploadUrlRes = await fetchFn(`${base}/ilink/bot/getuploadurl`, {
    method: "POST",
    headers: authHeaders(options.botToken),
    body: JSON.stringify({
      filekey,
      media_type: isImage ? 1 : 3,
      to_user_id: options.toUserId,
      rawsize: options.content.byteLength,
      rawfilemd5: rawMd5,
      filesize: encrypted.byteLength,
      no_need_thumb: true,
      aeskey: aesKeyHex,
      base_info: { channel_version: WECHAT_ILINK_CHANNEL_VERSION },
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  if (uploadUrlRes.status === 401 || uploadUrlRes.status === 403) {
    throw new WechatSessionExpiredError();
  }
  const uploadMeta = (await uploadUrlRes.json().catch(() => ({}))) as Record<string, unknown>;
  const uploadParam =
    typeof uploadMeta.upload_param === "string" ? uploadMeta.upload_param.trim() : "";
  const fullUploadUrl =
    typeof uploadMeta.upload_full_url === "string" ? uploadMeta.upload_full_url.trim() : "";
  if (!uploadUrlRes.ok || (!uploadParam && !fullUploadUrl)) {
    throw new Error(`WeChat getuploadurl failed with HTTP ${uploadUrlRes.status}.`);
  }

  const cdnUploadUrl =
    fullUploadUrl ||
    `${cdnBase}/upload?encrypted_query_param=${encodeURIComponent(uploadParam)}&filekey=${encodeURIComponent(filekey)}`;
  const safeEncrypted = new Uint8Array(encrypted.byteLength);
  safeEncrypted.set(encrypted);
  const cdnRes = await fetchFn(cdnUploadUrl, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: safeEncrypted,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  if (!cdnRes.ok) {
    throw new Error(`WeChat CDN media upload failed with HTTP ${cdnRes.status}.`);
  }
  const downloadParam = cdnRes.headers.get("x-encrypted-param")?.trim() ?? "";
  if (downloadParam.length === 0) {
    throw new Error("WeChat CDN upload did not return x-encrypted-param.");
  }

  const mediaPayload = {
    encrypt_query_param: downloadParam,
    aes_key: Buffer.from(aesKeyHex, "ascii").toString("base64"),
    encrypt_type: 1,
  };
  const item = isImage
    ? {
        type: 2,
        image_item: {
          media: mediaPayload,
          mid_size: encrypted.byteLength,
        },
      }
    : {
        type: 4,
        file_item: {
          media: mediaPayload,
          file_name: options.filename,
          len: String(options.content.byteLength),
        },
      };

  const sendRes = await fetchFn(`${base}/ilink/bot/sendmessage`, {
    method: "POST",
    headers: authHeaders(options.botToken),
    body: JSON.stringify({
      msg: {
        from_user_id: "",
        to_user_id: options.toUserId,
        client_id: `wanex-${randomUUID()}`,
        message_type: 2,
        message_state: 2,
        context_token: options.contextToken,
        item_list: [item],
      },
      base_info: { channel_version: WECHAT_ILINK_CHANNEL_VERSION },
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  if (sendRes.status === 401 || sendRes.status === 403) {
    throw new WechatSessionExpiredError();
  }
  const sendBody = (await sendRes.json().catch(() => ({}))) as Record<string, unknown>;
  const code =
    typeof sendBody.errcode === "number"
      ? sendBody.errcode
      : typeof sendBody.ret === "number"
        ? sendBody.ret
        : 0;
  if (code === WECHAT_SESSION_EXPIRED_CODE) {
    throw new WechatSessionExpiredError();
  }
  if (!sendRes.ok || code !== 0) {
    const errMsg = typeof sendBody.errmsg === "string" ? sendBody.errmsg : `HTTP ${sendRes.status}`;
    throw new Error(`WeChat media sendmessage rejected: ${errMsg}`);
  }
}

function extractWechatItems(itemList: unknown): {
  readonly text: string;
  readonly attachments: readonly WechatInboundAttachment[];
} {
  if (!Array.isArray(itemList)) return { text: "", attachments: [] };
  const parts: string[] = [];
  const attachments: WechatInboundAttachment[] = [];
  for (const item of itemList) {
    const rec = asWechatRecord(item);
    if (!rec) continue;
    const itemType = rec.type;
    if (itemType === 1) {
      const textItem = asWechatRecord(rec.text_item);
      const text = typeof textItem?.text === "string" ? textItem.text.trim() : "";
      const refMsg = asWechatRecord(rec.ref_msg);
      const refTitle = typeof refMsg?.title === "string" ? refMsg.title.trim() : "";
      if (refTitle.length > 0 && text.length > 0) {
        parts.push(`[引用：${refTitle}]\n${text}`);
      } else if (text.length > 0) {
        parts.push(text);
      }
    } else if (itemType === 2) {
      const imgItem = asWechatRecord(rec.image_item);
      const media = asWechatRecord(imgItem?.media);
      const encryptQueryParam =
        typeof media?.encrypt_query_param === "string" && media.encrypt_query_param.trim().length > 0
          ? media.encrypt_query_param.trim()
          : undefined;
      const fullUrl =
        typeof media?.full_url === "string" && media.full_url.trim().length > 0
          ? media.full_url.trim()
          : undefined;
      const aesKey =
        typeof imgItem?.aeskey === "string" && imgItem.aeskey.trim().length > 0
          ? imgItem.aeskey.trim()
          : typeof media?.aes_key === "string" && media.aes_key.trim().length > 0
            ? media.aes_key.trim()
            : undefined;
      if (encryptQueryParam || fullUrl) {
        attachments.push({
          kind: "image",
          ...(encryptQueryParam === undefined ? {} : { encryptQueryParam }),
          ...(fullUrl === undefined ? {} : { fullUrl }),
          ...(aesKey === undefined ? {} : { aesKey }),
          filename: "image.jpg",
        });
      }
    } else if (itemType === 3) {
      const voiceItem = asWechatRecord(rec.voice_item);
      const media = asWechatRecord(voiceItem?.media);
      const nativeText =
        typeof voiceItem?.text === "string" && voiceItem.text.trim().length > 0
          ? voiceItem.text.trim()
          : undefined;
      const encryptQueryParam =
        typeof media?.encrypt_query_param === "string" && media.encrypt_query_param.trim().length > 0
          ? media.encrypt_query_param.trim()
          : undefined;
      const fullUrl =
        typeof media?.full_url === "string" && media.full_url.trim().length > 0
          ? media.full_url.trim()
          : undefined;
      const aesKey =
        typeof media?.aes_key === "string" && media.aes_key.trim().length > 0
          ? media.aes_key.trim()
          : undefined;
      if (nativeText || encryptQueryParam || fullUrl) {
        attachments.push({
          kind: "audio",
          ...(nativeText === undefined ? {} : { preTranscribedText: nativeText }),
          ...(encryptQueryParam === undefined ? {} : { encryptQueryParam }),
          ...(fullUrl === undefined ? {} : { fullUrl }),
          ...(aesKey === undefined ? {} : { aesKey }),
          filename: "voice.silk",
        });
      }
    } else if (itemType === 4) {
      const fileItem = asWechatRecord(rec.file_item);
      const media = asWechatRecord(fileItem?.media);
      const encryptQueryParam =
        typeof media?.encrypt_query_param === "string" && media.encrypt_query_param.trim().length > 0
          ? media.encrypt_query_param.trim()
          : undefined;
      const fullUrl =
        typeof media?.full_url === "string" && media.full_url.trim().length > 0
          ? media.full_url.trim()
          : undefined;
      const aesKey =
        typeof media?.aes_key === "string" && media.aes_key.trim().length > 0
          ? media.aes_key.trim()
          : undefined;
      const filename =
        typeof fileItem?.file_name === "string" && fileItem.file_name.trim().length > 0
          ? fileItem.file_name.trim()
          : undefined;
      if (encryptQueryParam || fullUrl) {
        attachments.push({
          kind: "file",
          ...(encryptQueryParam === undefined ? {} : { encryptQueryParam }),
          ...(fullUrl === undefined ? {} : { fullUrl }),
          ...(aesKey === undefined ? {} : { aesKey }),
          ...(filename === undefined ? {} : { filename }),
        });
      }
    } else if (itemType === 5) {
      const videoItem = asWechatRecord(rec.video_item);
      const media = asWechatRecord(videoItem?.media);
      const encryptQueryParam =
        typeof media?.encrypt_query_param === "string" && media.encrypt_query_param.trim().length > 0
          ? media.encrypt_query_param.trim()
          : undefined;
      const fullUrl =
        typeof media?.full_url === "string" && media.full_url.trim().length > 0
          ? media.full_url.trim()
          : undefined;
      const aesKey =
        typeof media?.aes_key === "string" && media.aes_key.trim().length > 0
          ? media.aes_key.trim()
          : undefined;
      if (encryptQueryParam || fullUrl) {
        attachments.push({
          kind: "video",
          ...(encryptQueryParam === undefined ? {} : { encryptQueryParam }),
          ...(fullUrl === undefined ? {} : { fullUrl }),
          ...(aesKey === undefined ? {} : { aesKey }),
          filename: "video.mp4",
        });
      }
    }
  }
  return { text: parts.join("\n").trim(), attachments };
}

function asWechatRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function chunkMessageText(text: string, maxChars: number): readonly string[] {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];
  if (trimmed.length <= maxChars) return [trimmed];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < trimmed.length) {
    let end = Math.min(cursor + maxChars, trimmed.length);
    if (end < trimmed.length) {
      const breakIdx = trimmed.lastIndexOf("\n", end);
      if (breakIdx > cursor + Math.floor(maxChars * 0.5)) {
        end = breakIdx + 1;
      }
    }
    const slice = trimmed.slice(cursor, end).trim();
    if (slice.length > 0) chunks.push(slice);
    cursor = end;
  }
  return chunks;
}
