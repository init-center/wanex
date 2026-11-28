import type { JsonValue } from "@wanex/protocol";
import {
  SANDBOX_STRICT_CSP,
  buildSandboxBridgeScript,
  buildSandboxScrollbarCss,
  injectSandboxEnvelope,
  sanitizeSandboxCssValue,
  serializeSafeJsonForScript,
  type SandboxThemeTokens,
} from "./sandbox-bridge.js";

export const HTML_ARTIFACT_MEDIA_TYPE = "text/html" as const;
export const HTML_ARTIFACT_MAX_BYTES = 256 * 1024;
export const HTML_ARTIFACT_STRICT_CSP = SANDBOX_STRICT_CSP;

export interface ValidatedHtmlArtifactInput {
  readonly title: string;
  readonly subtitle?: string;
  readonly html: string;
}

/** Only artifact-kind text/html resources render as sandboxed HTML cards; document-kind HTML remains a delivered file. */
export function isHtmlArtifactResource(resource: {
  readonly kind?: string;
  readonly mediaType?: string;
}): boolean {
  if (resource.kind !== "artifact") return false;
  return resource.mediaType?.split(";", 1)[0]?.trim().toLowerCase() === HTML_ARTIFACT_MEDIA_TYPE;
}

export function validateHtmlArtifactInput(input: unknown): ValidatedHtmlArtifactInput {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("HTML artifact input must be a JSON object");
  }
  const record = input as Record<string, unknown>;
  if (typeof record.title !== "string" || record.title.trim().length === 0) {
    throw new Error("HTML artifact requires a non-empty title");
  }
  const title = record.title.trim().slice(0, 160);
  const subtitle =
    typeof record.subtitle === "string" && record.subtitle.trim().length > 0
      ? record.subtitle.trim().slice(0, 280)
      : undefined;
  if (typeof record.html !== "string" || record.html.trim().length === 0) {
    throw new Error("HTML artifact requires non-empty html content");
  }
  const byteLength = new TextEncoder().encode(record.html).byteLength;
  if (byteLength > HTML_ARTIFACT_MAX_BYTES) {
    throw new Error(`HTML artifact exceeds ${HTML_ARTIFACT_MAX_BYTES} byte limit`);
  }
  return {
    title,
    ...(subtitle === undefined ? {} : { subtitle }),
    html: record.html,
  };
}

/**
 * Wraps immutable HTML inside a zero-network strict CSP envelope with read-only
 * Lunar CSS custom properties and a minimal frozen `window.wanexCard` bridge.
 * Deliberately exposes ZERO tool invocation or host filesystem APIs.
 */
export function buildHtmlArtifactSrcDoc(
  html: string,
  tokens: SandboxThemeTokens,
  initialState?: JsonValue,
  options?: { readonly scrollable?: boolean },
): string {
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${HTML_ARTIFACT_STRICT_CSP}">`;
  const styleTag = `<style data-wanex-theme>${buildHtmlArtifactThemeCss(tokens)}</style>`;
  const serializedInitialState =
    initialState === undefined ? "null" : serializeSafeJsonForScript(initialState);
  const bridgeScript = buildSandboxBridgeScript({
    variant: "html-artifact",
    serializedInitialState,
    initialScrollable: options?.scrollable === true,
  });
  return injectSandboxEnvelope(html, `${cspTag}${styleTag}${bridgeScript}`);
}

function buildHtmlArtifactThemeCss(tokens: SandboxThemeTokens): string {
  const chartPalette =
    tokens.theme === "dark"
      ? "--c-1:#6b95d6;--c-2:#d69454;--c-3:#54a88f;--c-4:#9c7cc4;--c-5:#d46f6a;"
      : "--c-1:#3d6b9e;--c-2:#b06d2e;--c-3:#367d6c;--c-4:#795c9e;--c-5:#b5504a;";
  const scrollbarCss = buildSandboxScrollbarCss(tokens.theme);
  return [
    `:root{color-scheme:${tokens.theme};`,
    `--bg:${sanitizeSandboxCssValue(tokens.bg)};`,
    `--surface:${sanitizeSandboxCssValue(tokens.surface)};`,
    `--text:${sanitizeSandboxCssValue(tokens.text)};`,
    `--text-2:${sanitizeSandboxCssValue(tokens.textMuted)};`,
    `--accent:${sanitizeSandboxCssValue(tokens.accent)};`,
    `--line:${sanitizeSandboxCssValue(tokens.line)};`,
    `${chartPalette}--r-sm:10px;--r-md:14px;--r-lg:18px;}`,
    `*,*::before,*::after{box-sizing:border-box;}${scrollbarCss}`,
    `html,body{margin:0;padding:0;background:var(--bg);color:var(--text);`,
    `font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Noto Sans CJK SC",sans-serif;`,
    `-webkit-font-smoothing:antialiased;line-height:1.55;}body{display:flow-root;}`,
    `button{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--line);`,
    `border-radius:var(--r-sm);padding:6px 12px;cursor:pointer;transition:background .15s ease,border-color .15s ease;}`,
    `button:hover{border-color:var(--text-2);}input,select{font:inherit;color:var(--text);}`,
    `input[type="range"]{accent-color:var(--accent);cursor:pointer;}`,
  ].join("");
}

export function formatHtmlArtifactActionSubmission(input: {
  readonly title: string;
  readonly action: string;
  readonly payload?: JsonValue;
}): string {
  const envelope = JSON.stringify({
    action: input.action,
    ...(input.payload !== undefined && input.payload !== null ? { payload: input.payload } : {}),
  });
  const bounded = envelope.length > 3_500 ? `${envelope.slice(0, 3_500)}…` : envelope;
  return `[HTML Card Action: ${input.title} · ${input.action}]\n${bounded}`;
}

export function formatHtmlArtifactTextFallback(title: string, html: string): string {
  const plain = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain ? `${title}\n${plain.slice(0, 1_500)}` : title;
}
