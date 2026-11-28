import type { JsonValue } from "@wanex/protocol";
import {
  SANDBOX_STRICT_CSP,
  buildSandboxBridgeScript,
  buildSandboxScrollbarCss,
  injectSandboxEnvelope,
  sanitizeSandboxCssValue,
  type SandboxThemeTokens,
} from "./sandbox-bridge.js";

export type { SandboxThemeTokens };

export const MCP_APP_MEDIA_TYPE = "application/vnd.wanex.mcp-app+json" as const;
export const MCP_APP_MAX_BYTES = 256 * 1024;
export const MCP_APP_MAX_HTML_BYTES = 220 * 1024;
export const MCP_APP_PROTOCOL_VERSION = "2026-01-26" as const;
export const MCP_APP_STRICT_CSP = SANDBOX_STRICT_CSP;

export interface McpAppCardDocument {
  readonly protocol: "mcp-app";
  readonly version: "1.0";
  readonly serverId: string;
  readonly toolName: string;
  readonly title: string;
  readonly resourceUri: string;
  readonly html: string;
  readonly toolInput: Record<string, JsonValue>;
  readonly toolResult: JsonValue;
}

export function isMcpAppMediaType(mediaType: string | undefined): boolean {
  if (!mediaType) return false;
  return mediaType.split(";", 1)[0]?.trim().toLowerCase() === MCP_APP_MEDIA_TYPE;
}

export function isValidMcpAppUri(uri: unknown): uri is string {
  return typeof uri === "string" && uri.startsWith("ui://") && uri.length > 5 && uri.length <= 2048;
}

export function parseMcpAppCardDocument(jsonText: string): McpAppCardDocument {
  const bytes = new TextEncoder().encode(jsonText).byteLength;
  if (bytes > MCP_APP_MAX_BYTES) {
    throw new Error(`MCP App bundle exceeds ${MCP_APP_MAX_BYTES} bytes`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new Error("Invalid MCP App bundle JSON");
  }
  if (!isPlainObject(raw)) {
    throw new Error("MCP App bundle must be a JSON object");
  }
  if (raw.protocol !== "mcp-app" || raw.version !== "1.0") {
    throw new Error("Unsupported MCP App bundle version");
  }
  const serverId = requireShortString(raw.serverId, "serverId", 128);
  const toolName = requireShortString(raw.toolName, "toolName", 256);
  const title = requireShortString(raw.title, "title", 160);
  if (!isValidMcpAppUri(raw.resourceUri)) {
    throw new Error("MCP App resourceUri must be a valid ui:// URI");
  }
  if (typeof raw.html !== "string" || raw.html.trim().length === 0) {
    throw new Error("MCP App html payload must be non-empty");
  }
  if (new TextEncoder().encode(raw.html).byteLength > MCP_APP_MAX_HTML_BYTES) {
    throw new Error(`MCP App html exceeds ${MCP_APP_MAX_HTML_BYTES} bytes`);
  }
  const toolInput = isPlainObject(raw.toolInput) ? (raw.toolInput as Record<string, JsonValue>) : {};
  const toolResult = (raw.toolResult ?? null) as JsonValue;
  return {
    protocol: "mcp-app",
    version: "1.0",
    serverId,
    toolName,
    title,
    resourceUri: raw.resourceUri,
    html: raw.html,
    toolInput,
    toolResult,
  };
}

/** Injects a strict zero-network CSP meta tag and read-only Lunar CSS custom properties. */
export function buildMcpAppSrcDoc(html: string, tokens: SandboxThemeTokens): string {
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${MCP_APP_STRICT_CSP}">`;
  const styleTag = `<style data-wanex-theme>${buildMcpAppThemeCss(tokens)}</style>`;
  const hoverScript = buildSandboxBridgeScript({ variant: "mcp-app" });
  return injectSandboxEnvelope(html, `${cspTag}${styleTag}${hoverScript}`);
}

function buildMcpAppThemeCss(tokens: SandboxThemeTokens): string {
  const scrollbarCss = buildSandboxScrollbarCss(tokens.theme);
  return [
    `:root{color-scheme:${tokens.theme};`,
    `--wanex-bg:${sanitizeSandboxCssValue(tokens.bg)};`,
    `--wanex-surface:${sanitizeSandboxCssValue(tokens.surface)};`,
    `--wanex-text:${sanitizeSandboxCssValue(tokens.text)};`,
    `--wanex-text-muted:${sanitizeSandboxCssValue(tokens.textMuted)};`,
    `--wanex-accent:${sanitizeSandboxCssValue(tokens.accent)};`,
    `--wanex-line:${sanitizeSandboxCssValue(tokens.line)};`,
    `--bg:var(--wanex-bg);--surface:var(--wanex-surface);--text:var(--wanex-text);`,
    `--text-2:var(--wanex-text-muted);--accent:var(--wanex-accent);--line:var(--wanex-line);}`,
    `${scrollbarCss}html,body{margin:0;background:var(--wanex-bg);color:var(--wanex-text);`,
    `font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;}`,
  ].join("");
}

export function formatMcpAppTextFallback(doc: McpAppCardDocument): string {
  const lines = [
    `${doc.title} (MCP App · ${doc.serverId}/${doc.toolName})`,
    `UI Resource: ${doc.resourceUri}`,
  ];
  if (doc.toolResult !== null && doc.toolResult !== undefined) {
    const serialized = JSON.stringify(doc.toolResult);
    lines.push(serialized.length > 1500 ? `${serialized.slice(0, 1500)}…` : serialized);
  }
  return lines.join("\n");
}

export function formatMcpAppToolCallMessage(input: {
  readonly appTitle: string;
  readonly serverId: string;
  readonly toolName: string;
  readonly arguments?: Record<string, JsonValue>;
}): string {
  const envelope = JSON.stringify({
    serverId: input.serverId,
    toolName: input.toolName,
    ...(input.arguments !== undefined ? { arguments: input.arguments } : {}),
  });
  const bounded = envelope.length > 3500 ? `${envelope.slice(0, 3500)}…` : envelope;
  return `[MCP App Tool Request: ${input.appTitle} → ${input.toolName}]\nPlease run the requested MCP tool through normal permissions:\n${bounded}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireShortString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`MCP App ${field} must be a non-empty string`);
  }
  return value.trim().slice(0, maxLength);
}
