import { createCipheriv, createDecipheriv, createHash } from "node:crypto";
import type { Shell } from "@wanex/assistant";
import { MAX_CONVERSATION_ATTACHMENT_BYTES } from "@wanex/assistant/attachments";
import type { ResourceKind } from "@wanex/protocol";
import { MAX_AUDIO_TRANSCRIPTION_BYTES } from "../provider/audio-transcription.js";

export const MAX_CHANNEL_INBOUND_ATTACHMENTS = 4;
export const MAX_CHANNEL_OUTBOUND_ATTACHMENTS = 4;
export const MAX_CHANNEL_TEXT_FALLBACK_BYTES = 64 * 1024;
export const DEFAULT_MEDIA_DOWNLOAD_TIMEOUT_MS = 30_000;
const RESOURCE_READ_CHUNK_BYTES = 256 * 1024;

export type ChannelInboundAttachmentKind = "image" | "audio" | "file" | "video";

export interface ChannelDownloadedMedia {
  readonly content: Uint8Array;
  readonly mediaType: string;
  readonly filename?: string;
}

export interface ChannelInboundAttachment {
  readonly kind: ChannelInboundAttachmentKind;
  readonly filename?: string;
  readonly mediaType?: string;
  readonly sizeBytes?: number;
  /** Optional native speech-to-text transcript provided by the platform itself. */
  readonly preTranscribedText?: string;
  /** Lazy authorized media downloader; invoked strictly after peer authorization passes. */
  readonly download?: (signal?: AbortSignal) => Promise<ChannelDownloadedMedia>;
}

export interface ChannelOutboundAttachment {
  readonly resourceId: string;
  readonly sha256: string;
  readonly kind: "image" | "audio" | "video" | "document" | "file";
  readonly mediaType: string;
  readonly filename: string;
  readonly content: Uint8Array;
}

export class ChannelMediaLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelMediaLimitError";
  }
}

export function maxBytesForInboundKind(kind: ChannelInboundAttachmentKind): number {
  return kind === "audio"
    ? Math.max(MAX_CONVERSATION_ATTACHMENT_BYTES, MAX_AUDIO_TRANSCRIPTION_BYTES)
    : MAX_CONVERSATION_ATTACHMENT_BYTES;
}

export async function downloadBoundedBytes(options: {
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly maxBytes: number;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<{
  readonly content: Uint8Array;
  readonly contentType?: string;
  readonly contentDispositionFilename?: string;
}> {
  const parsedUrl = parseSafeHttpUrl(options.url);
  if (!parsedUrl) {
    throw new Error("Media download URL is invalid.");
  }
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const timeoutController = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_MEDIA_DOWNLOAD_TIMEOUT_MS;
  const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
  const combinedSignal =
    options.signal === undefined
      ? timeoutController.signal
      : AbortSignal.any([options.signal, timeoutController.signal]);

  try {
    const response = await fetchFn(parsedUrl.toString(), {
      method: "GET",
      ...(options.headers === undefined ? {} : { headers: { ...options.headers } }),
      signal: combinedSignal,
    });
    if (!response.ok) {
      throw new Error(`Media download failed with HTTP ${response.status}.`);
    }

    const rawLength = response.headers.get("content-length");
    if (rawLength !== null) {
      const declared = Number(rawLength);
      if (Number.isFinite(declared) && declared > options.maxBytes) {
        await response.body?.cancel?.().catch(() => {});
        throw new ChannelMediaLimitError(
          `Attachment exceeds maximum allowed size (${formatByteSize(options.maxBytes)}).`,
        );
      }
    }

    const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    const contentDispositionFilename = parseContentDispositionFilename(
      response.headers.get("content-disposition"),
    );

    const content = await readBoundedResponseBody(response, options.maxBytes);
    if (content.byteLength === 0) {
      throw new Error("Downloaded media content was empty.");
    }
    return {
      content,
      ...(contentType && contentType.length > 0 ? { contentType } : {}),
      ...(contentDispositionFilename === undefined ? {} : { contentDispositionFilename }),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function readBoundedResponseBody(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new ChannelMediaLimitError(
            `Attachment exceeds maximum allowed size (${formatByteSize(maxBytes)}).`,
          );
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    if (chunks.length === 1) return chunks[0]!;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  const buf = new Uint8Array(await response.arrayBuffer());
  if (buf.byteLength > maxBytes) {
    throw new ChannelMediaLimitError(
      `Attachment exceeds maximum allowed size (${formatByteSize(maxBytes)}).`,
    );
  }
  return buf;
}

export function parseSafeHttpUrl(raw: string): URL | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 4_096) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
  if (parsed.username.length > 0 || parsed.password.length > 0) return undefined;
  return parsed;
}

export function sanitizeFilename(raw: string | undefined, fallback: string): string {
  const candidate = (raw ?? "").replace(/^.*[/\\]/, "").replace(/[\p{Cc}"<>|:*?]/gu, "").trim();
  if (candidate.length === 0 || candidate === "." || candidate === "..") {
    return fallback;
  }
  return candidate.length > 120 ? candidate.slice(0, 120) : candidate;
}

export function inferMediaType(options: {
  readonly content: Uint8Array;
  readonly declaredMediaType?: string;
  readonly filename?: string;
  readonly fallbackKind?: ChannelInboundAttachmentKind;
}): string {
  const sniffed = sniffMagicMediaType(options.content);
  if (sniffed !== undefined) return sniffed;

  const declared = options.declaredMediaType?.split(";", 1)[0]?.trim().toLowerCase();
  if (
    declared &&
    declared !== "application/octet-stream" &&
    declared !== "binary/octet-stream" &&
    /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(declared)
  ) {
    return declared;
  }

  const byExt = options.filename ? mediaTypeFromFilename(options.filename) : undefined;
  if (byExt !== undefined) return byExt;

  switch (options.fallbackKind) {
    case "image":
      return "image/png";
    case "audio":
      return "audio/ogg";
    case "video":
      return "video/mp4";
    default:
      return "application/octet-stream";
  }
}

export function inferResourceKindFromMediaType(
  mediaType: string,
  fallbackKind?: ChannelInboundAttachmentKind,
): ResourceKind {
  const base = mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (base.startsWith("image/")) return "image";
  if (base.startsWith("audio/")) return "audio";
  if (base.startsWith("video/")) return "video";
  if (
    base.startsWith("text/") ||
    base === "application/pdf" ||
    base === "application/json" ||
    base === "application/xml" ||
    base.includes("document") ||
    base.includes("presentation") ||
    base.includes("spreadsheet")
  ) {
    return "document";
  }
  if (fallbackKind === "image" || fallbackKind === "audio" || fallbackKind === "video") {
    return fallbackKind;
  }
  return "file";
}

export function inferDefaultFilename(mediaType: string, fallbackBase = "attachment"): string {
  const ext = extensionFromMediaType(mediaType);
  return ext ? `${fallbackBase}.${ext}` : fallbackBase;
}

export function extractTextDocumentFallback(
  content: Uint8Array,
  mediaType: string,
  filename?: string,
): string | undefined {
  if (content.byteLength === 0 || content.byteLength > MAX_CHANNEL_TEXT_FALLBACK_BYTES) {
    return undefined;
  }
  const base = mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const ext = filename?.split(".").pop()?.trim().toLowerCase() ?? "";
  const isTextLike =
    base.startsWith("text/") ||
    base === "application/json" ||
    base === "application/xml" ||
    base === "application/javascript" ||
    base === "application/x-yaml" ||
    TEXT_LIKE_EXTENSIONS.has(ext);
  if (!isTextLike) return undefined;
  for (let i = 0; i < content.byteLength; i += 1) {
    if (content[i] === 0) return undefined;
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(content).trim();
    return decoded.length > 0 ? decoded : undefined;
  } catch {
    return undefined;
  }
}

export function parseWechatAesKey(rawKey: string): Buffer {
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{32}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const decoded = Buffer.from(trimmed, "base64");
  if (decoded.byteLength === 16) {
    return decoded;
  }
  if (decoded.byteLength === 32) {
    const ascii = decoded.toString("ascii");
    if (/^[0-9a-fA-F]{32}$/.test(ascii)) {
      return Buffer.from(ascii, "hex");
    }
  }
  throw new Error("WeChat media AES key format is invalid.");
}

export function decryptWechatAesEcb(ciphertext: Uint8Array, rawKey: string): Uint8Array {
  const key = parseWechatAesKey(rawKey);
  const decipher = createDecipheriv("aes-128-ecb", key, null);
  decipher.setAutoPadding(true);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function encryptWechatAesEcb(plaintext: Uint8Array, keyBytes: Buffer): Uint8Array {
  if (keyBytes.byteLength !== 16) {
    throw new Error("WeChat AES-128-ECB encryption requires a 16-byte key.");
  }
  const cipher = createCipheriv("aes-128-ecb", keyBytes, null);
  cipher.setAutoPadding(true);
  return Buffer.concat([cipher.update(plaintext), cipher.final()]);
}

export function decryptWecomAesCbc(ciphertext: Uint8Array, rawAesKey: string): Uint8Array {
  const paddedKey = rawAesKey.trim();
  const normalized = paddedKey.endsWith("=") ? paddedKey : `${paddedKey}=`;
  const key = Buffer.from(normalized, "base64");
  if (key.byteLength !== 32) {
    throw new Error("WeCom AES-256-CBC key must decode to 32 bytes.");
  }
  const iv = key.subarray(0, 16);
  const decipher = createDecipheriv("aes-256-cbc", key, iv);
  decipher.setAutoPadding(false);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  if (plain.byteLength === 0) return plain;
  const pad = plain[plain.byteLength - 1]!;
  if (pad >= 1 && pad <= 32 && pad <= plain.byteLength) {
    let validPad = true;
    for (let i = plain.byteLength - pad; i < plain.byteLength; i += 1) {
      if (plain[i] !== pad) {
        validPad = false;
        break;
      }
    }
    if (validPad) {
      return plain.subarray(0, plain.byteLength - pad);
    }
  }
  return plain;
}

export async function readVerifiedResourceBytes(options: {
  readonly resources: Pick<Shell["trustedResources"], "readResource" | "readResourceContent">;
  readonly resourceId: string;
  readonly expectedSha256: string;
  readonly maxBytes?: number;
  readonly signal?: AbortSignal;
}): Promise<{
  readonly content: Uint8Array;
  readonly mediaType: string;
  readonly kind: "image" | "audio" | "video" | "document" | "file";
  readonly filename: string;
} | undefined> {
  const maxBytes = options.maxBytes ?? MAX_CONVERSATION_ATTACHMENT_BYTES;
  const record = await options.resources.readResource({ resourceId: options.resourceId });
  if (
    record === null ||
    record.state !== "available" ||
    record.sha256 !== options.expectedSha256 ||
    record.sizeBytes <= 0 ||
    record.sizeBytes > maxBytes
  ) {
    return undefined;
  }

  const out = new Uint8Array(record.sizeBytes);
  const hash = createHash("sha256");
  let offset = 0;
  let remaining = record.sizeBytes;
  while (remaining > 0) {
    if (options.signal?.aborted) return undefined;
    const limit = Math.min(RESOURCE_READ_CHUNK_BYTES, remaining);
    const chunk = await options.resources.readResourceContent({
      resourceId: record.id,
      expectedSha256: record.sha256,
      offset,
      limit,
    });
    if (
      chunk === null ||
      chunk.resourceId !== record.id ||
      chunk.sha256 !== record.sha256 ||
      chunk.offset !== offset ||
      chunk.content.byteLength === 0 ||
      chunk.content.byteLength > remaining
    ) {
      return undefined;
    }
    out.set(chunk.content, offset);
    hash.update(chunk.content);
    offset += chunk.content.byteLength;
    remaining -= chunk.content.byteLength;
  }

  if (hash.digest("hex") !== record.sha256) {
    return undefined;
  }

  const mediaType = inferMediaType({
    content: out,
    ...(record.mediaType === undefined ? {} : { declaredMediaType: record.mediaType }),
    ...(record.label === undefined ? {} : { filename: record.label }),
  });
  const kind: ChannelOutboundAttachment["kind"] =
    record.kind === "image" ||
    record.kind === "audio" ||
    record.kind === "video" ||
    record.kind === "document"
      ? record.kind
      : "file";
  const filename = sanitizeFilename(
    record.label,
    inferDefaultFilename(mediaType, kind === "image" ? "image" : "file"),
  );
  return { content: out, mediaType, kind, filename };
}

export function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function sniffMagicMediaType(bytes: Uint8Array): string | undefined {
  if (bytes.byteLength >= 8) {
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return "image/png";
    }
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.byteLength >= 6) {
    const head6 = asciiSlice(bytes, 0, 6);
    if (head6 === "GIF87a" || head6 === "GIF89a") return "image/gif";
  }
  if (bytes.byteLength >= 12) {
    const head4 = asciiSlice(bytes, 0, 4);
    const sub4 = asciiSlice(bytes, 8, 12);
    if (head4 === "RIFF" && sub4 === "WEBP") return "image/webp";
    if (head4 === "RIFF" && sub4 === "WAVE") return "audio/wav";
    if (asciiSlice(bytes, 4, 8) === "ftyp") {
      const brand = asciiSlice(bytes, 8, 12);
      if (brand === "M4A " || brand === "M4B ") return "audio/mp4";
      return "video/mp4";
    }
  }
  if (bytes.byteLength >= 4) {
    const head4 = asciiSlice(bytes, 0, 4);
    if (head4 === "%PDF") return "application/pdf";
    if (head4 === "OggS") return "audio/ogg";
    if (head4 === "fLaC") return "audio/flac";
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
      return "audio/webm";
    }
  }
  if (bytes.byteLength >= 3 && asciiSlice(bytes, 0, 3) === "ID3") {
    return "audio/mpeg";
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) {
    return "audio/mpeg";
  }
  if (bytes.byteLength >= 6 && asciiSlice(bytes, 0, 5) === "#!AMR") {
    return "audio/amr";
  }
  if (
    (bytes.byteLength >= 6 && asciiSlice(bytes, 0, 6) === "#!SILK") ||
    (bytes.byteLength >= 7 && bytes[0] === 0x02 && asciiSlice(bytes, 1, 7) === "#!SILK")
  ) {
    return "audio/silk";
  }
  return undefined;
}

function asciiSlice(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end && i < bytes.byteLength; i += 1) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

function parseContentDispositionFilename(header: string | null): string | undefined {
  if (!header) return undefined;
  const starMatch = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header);
  if (starMatch?.[1]) {
    try {
      return decodeURIComponent(starMatch[1].trim().replace(/^"|"$/g, ""));
    } catch {
      return starMatch[1].trim().replace(/^"|"$/g, "");
    }
  }
  const plainMatch = /filename\s*=\s*"([^"\r\n]+)"|filename\s*=\s*([^;\r\n]+)/i.exec(header);
  const raw = plainMatch?.[1] ?? plainMatch?.[2];
  return raw ? raw.trim() : undefined;
}

const EXTENSION_TO_MEDIA_TYPE: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  xml: "application/xml",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  ts: "text/plain",
  tsx: "text/plain",
  jsx: "text/plain",
  py: "text/plain",
  go: "text/plain",
  rs: "text/plain",
  java: "text/plain",
  yaml: "text/plain",
  yml: "text/plain",
  log: "text/plain",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  flac: "audio/flac",
  webm: "audio/webm",
  amr: "audio/amr",
  silk: "audio/silk",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

const MEDIA_TYPE_TO_EXTENSION: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "application/json": "json",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/mp4": "m4a",
  "audio/flac": "flac",
  "audio/webm": "webm",
  "video/mp4": "mp4",
  "application/zip": "zip",
};

const TEXT_LIKE_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "env",
  "log",
  "sql",
  "sh",
  "bash",
  "zsh",
  "py",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "go",
  "rs",
  "java",
  "kt",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "rb",
  "php",
  "swift",
  "html",
  "htm",
  "css",
  "scss",
]);

function mediaTypeFromFilename(filename: string): string | undefined {
  const dot = filename.lastIndexOf(".");
  if (dot < 0 || dot === filename.length - 1) return undefined;
  const ext = filename.slice(dot + 1).toLowerCase();
  return EXTENSION_TO_MEDIA_TYPE[ext];
}

function extensionFromMediaType(mediaType: string): string | undefined {
  const base = mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return MEDIA_TYPE_TO_EXTENSION[base];
}
