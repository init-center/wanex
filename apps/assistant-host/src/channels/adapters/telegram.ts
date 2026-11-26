import {
  ChannelMediaLimitError,
  downloadBoundedBytes,
  inferDefaultFilename,
  inferMediaType,
  maxBytesForInboundKind,
  sanitizeFilename,
  type ChannelDownloadedMedia,
  type ChannelInboundAttachmentKind,
} from "../media.js";
import { chunkMessageText } from "./wechat-ilink.js";

export const DEFAULT_TELEGRAM_API_BASE_URL = "https://api.telegram.org";
const TELEGRAM_MAX_CHUNK_CHARS = 4_000;
const TELEGRAM_MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export interface TelegramBotProfile {
  readonly id: string;
  readonly username: string;
  readonly firstName: string;
}

export interface TelegramInboundAttachment {
  readonly kind: ChannelInboundAttachmentKind;
  readonly fileId: string;
  readonly filename?: string;
  readonly mediaType?: string;
  readonly sizeBytes?: number;
}

export interface TelegramInboundMessage {
  readonly kind: "message";
  readonly updateId: number;
  readonly messageId: number;
  readonly chatId: string;
  readonly chatType: "private" | "group" | "supergroup" | "channel";
  readonly fromUserId: string;
  readonly fromLabel: string;
  readonly text: string;
  readonly attachments?: readonly TelegramInboundAttachment[];
}

export interface TelegramCallbackQuery {
  readonly kind: "callback_query";
  readonly updateId: number;
  readonly callbackQueryId: string;
  readonly chatId: string;
  readonly messageId?: number;
  readonly fromUserId: string;
  readonly fromLabel: string;
  readonly data: string;
}

export type TelegramUpdateEvent = TelegramInboundMessage | TelegramCallbackQuery;

export interface TelegramInlineButton {
  readonly text: string;
  readonly callback_data: string;
}

export class TelegramAuthInvalidError extends Error {
  constructor(message = "Telegram bot token is invalid or revoked.") {
    super(message);
    this.name = "TelegramAuthInvalidError";
  }
}

export class TelegramConflictError extends Error {
  constructor(message = "Another instance is already polling this Telegram bot.") {
    super(message);
    this.name = "TelegramConflictError";
  }
}

export function normalizeTelegramBaseUrl(baseUrl?: string): string {
  const raw = (baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL).trim();
  if (raw.length === 0) return DEFAULT_TELEGRAM_API_BASE_URL;
  return raw.replace(/\/+$/, "");
}

async function telegramApiCall<T>(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly method: string;
  readonly body?: Record<string, unknown>;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<T> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeTelegramBaseUrl(options.baseUrl);
  const url = `${base}/bot${encodeURIComponent(options.botToken)}/${options.method}`;
  const response = await fetchFn(url, {
    method: options.body === undefined ? "GET" : "POST",
    headers: {
      accept: "application/json",
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    readonly ok?: boolean;
    readonly error_code?: number;
    readonly description?: string;
    readonly result?: T;
  };
  if (response.status === 401 || payload.error_code === 401) {
    throw new TelegramAuthInvalidError(payload.description);
  }
  if (response.status === 409 || payload.error_code === 409) {
    throw new TelegramConflictError(payload.description);
  }
  if (!response.ok || payload.ok !== true || payload.result === undefined) {
    throw new Error(
      payload.description ?? `Telegram ${options.method} failed with HTTP ${response.status}.`,
    );
  }
  return payload.result;
}

export async function verifyTelegramBotToken(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<TelegramBotProfile> {
  const result = await telegramApiCall<Record<string, unknown>>({
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    botToken: options.botToken,
    method: "getMe",
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const id = typeof result.id === "number" || typeof result.id === "string" ? String(result.id) : "";
  const username = typeof result.username === "string" ? result.username.trim() : "";
  const firstName =
    typeof result.first_name === "string" && result.first_name.trim().length > 0
      ? result.first_name.trim()
      : username || "Telegram Bot";
  if (id.length === 0 || username.length === 0) {
    throw new TelegramAuthInvalidError("Telegram getMe response was incomplete.");
  }
  return { id, username, firstName };
}

export async function pollTelegramUpdates(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly offset?: number;
  readonly timeoutSeconds?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<{
  readonly nextOffset?: number;
  readonly events: readonly TelegramUpdateEvent[];
}> {
  const rawUpdates = await telegramApiCall<unknown[]>({
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    botToken: options.botToken,
    method: "getUpdates",
    body: {
      ...(options.offset === undefined ? {} : { offset: options.offset }),
      timeout: options.timeoutSeconds ?? 25,
      allowed_updates: ["message", "callback_query"],
    },
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const events: TelegramUpdateEvent[] = [];
  let maxUpdateId: number | undefined;
  for (const raw of rawUpdates) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const update = raw as Record<string, unknown>;
    if (typeof update.update_id !== "number" || !Number.isSafeInteger(update.update_id)) continue;
    if (maxUpdateId === undefined || update.update_id > maxUpdateId) {
      maxUpdateId = update.update_id;
    }
    const callback = parseCallbackQuery(update.update_id, update.callback_query);
    if (callback) {
      events.push(callback);
      continue;
    }
    const message = parseInboundMessage(update.update_id, update.message);
    if (message) {
      events.push(message);
    }
  }
  return {
    ...(maxUpdateId === undefined ? {} : { nextOffset: maxUpdateId + 1 }),
    events,
  };
}

export async function sendTelegramChatAction(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly chatId: string;
  readonly action?: "typing" | "upload_photo" | "upload_document";
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  await telegramApiCall<boolean>({
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    botToken: options.botToken,
    method: "sendChatAction",
    body: {
      chat_id: options.chatId,
      action: options.action ?? "typing",
    },
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}

export async function setTelegramBotCommands(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly commands: readonly { readonly command: string; readonly description: string }[];
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  await telegramApiCall<boolean>({
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    botToken: options.botToken,
    method: "setMyCommands",
    body: {
      commands: options.commands.map((item) => ({
        command: item.command,
        description: item.description,
      })),
    },
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}

export async function downloadTelegramFile(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly fileId: string;
  readonly filename?: string;
  readonly mediaType?: string;
  readonly fallbackKind?: ChannelInboundAttachmentKind;
  readonly maxBytes?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<ChannelDownloadedMedia> {
  const maxBytes = options.maxBytes ?? maxBytesForInboundKind(options.fallbackKind ?? "file");
  const fileInfo = await telegramApiCall<Record<string, unknown>>({
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    botToken: options.botToken,
    method: "getFile",
    body: { file_id: options.fileId },
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const filePath = typeof fileInfo.file_path === "string" ? fileInfo.file_path.trim() : "";
  if (filePath.length === 0) {
    throw new Error("Telegram getFile did not return a file_path.");
  }
  const declaredSize = typeof fileInfo.file_size === "number" ? fileInfo.file_size : undefined;
  if (declaredSize !== undefined && declaredSize > maxBytes) {
    throw new ChannelMediaLimitError("Telegram attachment exceeds maximum allowed size.");
  }
  const base = normalizeTelegramBaseUrl(options.baseUrl);
  const encodedPath = filePath
    .split("/")
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  if (encodedPath.length === 0) {
    throw new Error("Telegram file_path was invalid.");
  }
  const downloadUrl = `${base}/file/bot${encodeURIComponent(options.botToken)}/${encodedPath}`;
  const downloaded = await downloadBoundedBytes({
    url: downloadUrl,
    maxBytes,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const pathFilename = filePath.split("/").pop();
  const rawName = options.filename ?? downloaded.contentDispositionFilename ?? pathFilename;
  const mediaType = inferMediaType({
    content: downloaded.content,
    ...(options.mediaType ?? downloaded.contentType
      ? { declaredMediaType: options.mediaType ?? downloaded.contentType! }
      : {}),
    ...(rawName === undefined ? {} : { filename: rawName }),
    ...(options.fallbackKind === undefined ? {} : { fallbackKind: options.fallbackKind }),
  });
  const filename = sanitizeFilename(rawName, inferDefaultFilename(mediaType, "telegram"));
  return { content: downloaded.content, mediaType, filename };
}

export async function sendTelegramMedia(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly chatId: string;
  readonly kind: "image" | "audio" | "video" | "document" | "file";
  readonly content: Uint8Array;
  readonly mediaType: string;
  readonly filename: string;
  readonly caption?: string;
  readonly replyToMessageId?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = normalizeTelegramBaseUrl(options.baseUrl);
  const sendAsPhoto =
    options.kind === "image" &&
    (options.mediaType === "image/png" ||
      options.mediaType === "image/jpeg" ||
      options.mediaType === "image/webp") &&
    options.content.byteLength <= TELEGRAM_MAX_PHOTO_BYTES;
  const method = sendAsPhoto ? "sendPhoto" : "sendDocument";
  const fieldName = sendAsPhoto ? "photo" : "document";
  const form = new FormData();
  form.append("chat_id", options.chatId);
  if (options.replyToMessageId !== undefined) {
    form.append("reply_to_message_id", String(options.replyToMessageId));
  }
  if (options.caption && options.caption.trim().length > 0) {
    form.append("caption", options.caption.trim().slice(0, 1_024));
  }
  const safeBytes = new Uint8Array(options.content.byteLength);
  safeBytes.set(options.content);
  form.append(fieldName, new Blob([safeBytes], { type: options.mediaType }), options.filename);

  const response = await fetchFn(
    `${base}/bot${encodeURIComponent(options.botToken)}/${method}`,
    {
      method: "POST",
      body: form,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  );
  const payload = (await response.json().catch(() => ({}))) as {
    readonly ok?: boolean;
    readonly error_code?: number;
    readonly description?: string;
  };
  if (response.status === 401 || payload.error_code === 401) {
    throw new TelegramAuthInvalidError(payload.description);
  }
  if (!response.ok || payload.ok !== true) {
    throw new Error(
      payload.description ?? `Telegram ${method} failed with HTTP ${response.status}.`,
    );
  }
}

export async function sendTelegramMessage(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly chatId: string;
  readonly text: string;
  readonly replyToMessageId?: number;
  readonly inlineKeyboard?: readonly (readonly TelegramInlineButton[])[];
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<{ readonly messageId?: number }> {
  const chunks = chunkMessageText(options.text, TELEGRAM_MAX_CHUNK_CHARS);
  let lastMessageId: number | undefined;
  for (let i = 0; i < chunks.length; i += 1) {
    const isLast = i === chunks.length - 1;
    const sent = await telegramApiCall<Record<string, unknown>>({
      ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
      botToken: options.botToken,
      method: "sendMessage",
      body: {
        chat_id: options.chatId,
        text: chunks[i]!,
        ...(i === 0 && options.replyToMessageId !== undefined
          ? { reply_to_message_id: options.replyToMessageId }
          : {}),
        ...(isLast && options.inlineKeyboard !== undefined
          ? { reply_markup: { inline_keyboard: options.inlineKeyboard } }
          : {}),
      },
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (typeof sent.message_id === "number") {
      lastMessageId = sent.message_id;
    }
  }
  return { ...(lastMessageId === undefined ? {} : { messageId: lastMessageId }) };
}

export async function editTelegramMessage(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly chatId: string;
  readonly messageId: number;
  readonly text: string;
  readonly clearInlineKeyboard?: boolean;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const clipped =
    options.text.length > TELEGRAM_MAX_CHUNK_CHARS
      ? `${options.text.slice(0, TELEGRAM_MAX_CHUNK_CHARS - 1)}…`
      : options.text;
  await telegramApiCall<unknown>({
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    botToken: options.botToken,
    method: "editMessageText",
    body: {
      chat_id: options.chatId,
      message_id: options.messageId,
      text: clipped,
      ...(options.clearInlineKeyboard === true ? { reply_markup: { inline_keyboard: [] } } : {}),
    },
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}

export async function answerTelegramCallbackQuery(options: {
  readonly baseUrl?: string;
  readonly botToken: string;
  readonly callbackQueryId: string;
  readonly text?: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<void> {
  await telegramApiCall<boolean>({
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    botToken: options.botToken,
    method: "answerCallbackQuery",
    body: {
      callback_query_id: options.callbackQueryId,
      ...(options.text === undefined ? {} : { text: options.text }),
    },
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}

function parseInboundMessage(
  updateId: number,
  raw: unknown,
): TelegramInboundMessage | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const msg = raw as Record<string, unknown>;
  const chat = asRecord(msg.chat);
  const from = asRecord(msg.from);
  if (!chat || !from || from.is_bot === true) return undefined;
  const chatId = idString(chat.id);
  const fromUserId = idString(from.id);
  const messageId = typeof msg.message_id === "number" ? msg.message_id : 0;
  const rawText =
    typeof msg.text === "string"
      ? msg.text
      : typeof msg.caption === "string"
        ? msg.caption
        : "";
  const text = rawText.trim();
  const attachments = extractTelegramAttachments(msg);
  if (!chatId || !fromUserId || (text.length === 0 && attachments.length === 0)) return undefined;
  const rawType = chat.type;
  const chatType: TelegramInboundMessage["chatType"] =
    rawType === "private" ||
    rawType === "group" ||
    rawType === "supergroup" ||
    rawType === "channel"
      ? rawType
      : "private";
  return {
    kind: "message",
    updateId,
    messageId,
    chatId,
    chatType,
    fromUserId,
    fromLabel: formatTelegramUserLabel(from, fromUserId),
    text,
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

function extractTelegramAttachments(msg: Record<string, unknown>): TelegramInboundAttachment[] {
  const out: TelegramInboundAttachment[] = [];

  if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    let best: Record<string, unknown> | undefined;
    let bestScore = -1;
    for (const item of msg.photo) {
      const rec = asRecord(item);
      if (!rec || typeof rec.file_id !== "string" || rec.file_id.trim().length === 0) continue;
      const score =
        typeof rec.file_size === "number"
          ? rec.file_size
          : (typeof rec.width === "number" ? rec.width : 0) *
            (typeof rec.height === "number" ? rec.height : 0);
      if (score >= bestScore) {
        bestScore = score;
        best = rec;
      }
    }
    if (best && typeof best.file_id === "string") {
      out.push({
        kind: "image",
        fileId: best.file_id.trim(),
        mediaType: "image/jpeg",
        filename: "photo.jpg",
        ...(typeof best.file_size === "number" ? { sizeBytes: best.file_size } : {}),
      });
    }
  }

  const voice = asRecord(msg.voice);
  if (voice && typeof voice.file_id === "string" && voice.file_id.trim().length > 0) {
    out.push({
      kind: "audio",
      fileId: voice.file_id.trim(),
      mediaType: typeof voice.mime_type === "string" ? voice.mime_type.trim() : "audio/ogg",
      filename: "voice.ogg",
      ...(typeof voice.file_size === "number" ? { sizeBytes: voice.file_size } : {}),
    });
  }

  const audio = asRecord(msg.audio);
  if (audio && typeof audio.file_id === "string" && audio.file_id.trim().length > 0) {
    out.push({
      kind: "audio",
      fileId: audio.file_id.trim(),
      ...(typeof audio.mime_type === "string" ? { mediaType: audio.mime_type.trim() } : {}),
      filename:
        typeof audio.file_name === "string" && audio.file_name.trim().length > 0
          ? audio.file_name.trim()
          : "audio.mp3",
      ...(typeof audio.file_size === "number" ? { sizeBytes: audio.file_size } : {}),
    });
  }

  const doc = asRecord(msg.document);
  if (doc && typeof doc.file_id === "string" && doc.file_id.trim().length > 0) {
    const mime = typeof doc.mime_type === "string" ? doc.mime_type.trim().toLowerCase() : undefined;
    const docKind: ChannelInboundAttachmentKind = mime?.startsWith("image/")
      ? "image"
      : mime?.startsWith("audio/")
        ? "audio"
        : mime?.startsWith("video/")
          ? "video"
          : "file";
    out.push({
      kind: docKind,
      fileId: doc.file_id.trim(),
      ...(mime === undefined ? {} : { mediaType: mime }),
      ...(typeof doc.file_name === "string" && doc.file_name.trim().length > 0
        ? { filename: doc.file_name.trim() }
        : {}),
      ...(typeof doc.file_size === "number" ? { sizeBytes: doc.file_size } : {}),
    });
  }

  const video = asRecord(msg.video);
  if (video && typeof video.file_id === "string" && video.file_id.trim().length > 0) {
    out.push({
      kind: "video",
      fileId: video.file_id.trim(),
      mediaType: typeof video.mime_type === "string" ? video.mime_type.trim() : "video/mp4",
      filename:
        typeof video.file_name === "string" && video.file_name.trim().length > 0
          ? video.file_name.trim()
          : "video.mp4",
      ...(typeof video.file_size === "number" ? { sizeBytes: video.file_size } : {}),
    });
  }

  return out;
}

function parseCallbackQuery(
  updateId: number,
  raw: unknown,
): TelegramCallbackQuery | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const query = raw as Record<string, unknown>;
  const from = asRecord(query.from);
  const message = asRecord(query.message);
  const chat = asRecord(message?.chat);
  const callbackQueryId = typeof query.id === "string" ? query.id : "";
  const data = typeof query.data === "string" ? query.data : "";
  const fromUserId = from ? idString(from.id) : undefined;
  const chatId = chat ? idString(chat.id) : fromUserId;
  if (!callbackQueryId || !data || !fromUserId || !chatId) return undefined;
  return {
    kind: "callback_query",
    updateId,
    callbackQueryId,
    chatId,
    ...(typeof message?.message_id === "number" ? { messageId: message.message_id } : {}),
    fromUserId,
    fromLabel: formatTelegramUserLabel(from!, fromUserId),
    data,
  };
}

function formatTelegramUserLabel(from: Record<string, unknown>, fallbackId: string): string {
  if (typeof from.username === "string" && from.username.trim().length > 0) {
    return `@${from.username.trim()}`;
  }
  const first = typeof from.first_name === "string" ? from.first_name.trim() : "";
  const last = typeof from.last_name === "string" ? from.last_name.trim() : "";
  const combined = `${first} ${last}`.trim();
  return combined.length > 0 ? combined : fallbackId;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function idString(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  return undefined;
}
