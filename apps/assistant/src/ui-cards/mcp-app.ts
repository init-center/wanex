import type { JsonValue } from "@wanex/protocol";

export const MCP_APP_MEDIA_TYPE = "application/vnd.wanex.mcp-app+json" as const;
export const MCP_APP_MAX_BYTES = 256 * 1024;
export const MCP_APP_MAX_HTML_BYTES = 220 * 1024;
export const MCP_APP_PROTOCOL_VERSION = "2026-01-26" as const;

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

export interface SandboxThemeTokens {
  readonly theme: "light" | "dark";
  readonly bg: string;
  readonly surface: string;
  readonly text: string;
  readonly textMuted: string;
  readonly accent: string;
  readonly line: string;
}

export const MCP_APP_STRICT_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;";

/** Injects a strict zero-network CSP meta tag and read-only Lunar CSS custom properties. */
export function buildMcpAppSrcDoc(html: string, tokens: SandboxThemeTokens): string {
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${MCP_APP_STRICT_CSP}">`;
  const styleTag = `<style data-wanex-theme>${buildMcpAppThemeCss(tokens)}</style>`;
  const hoverScript = `<script data-wanex-hover>(function(){var hovered=false,lastTrue=0,isHidden=false,nextRafId=1,pendingRaf=new Map(),activeRaf=new Map(),scrollTimers=new WeakMap(),origRAF=typeof window.requestAnimationFrame==="function"?window.requestAnimationFrame.bind(window):null,origCAF=typeof window.cancelAnimationFrame==="function"?window.cancelAnimationFrame.bind(window):null;function setScrollable(scrollable){if(scrollable)document.documentElement.removeAttribute("data-wanex-fit");else document.documentElement.setAttribute("data-wanex-fit","true");}function cleanCss(v){return typeof v==="string"?(v.replace(/[^#A-Za-z0-9(),.% /_-]/g,"").slice(0,64)||"inherit"):"inherit";}function buildThemeCss(t){var dark=t&&t.theme==="dark";var thumb=dark?"rgba(240,244,250,.20)":"rgba(20,24,31,.16)";var hover=dark?"rgba(240,244,250,.34)":"rgba(20,24,31,.30)";var active=dark?"rgba(240,244,250,.48)":"rgba(20,24,31,.44)";var sb=":root,*{--wanex-sb-thumb:transparent;}:root:is(:hover,[data-scrolling=\\"true\\"]),*:is(:hover,[data-scrolling=\\"true\\"]){--wanex-sb-thumb:"+thumb+";}@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:transparent transparent;}*:hover,*[data-scrolling=\\"true\\"]{scrollbar-color:"+thumb+" transparent;}}::-webkit-scrollbar{width:8px;height:8px;background:transparent;}::-webkit-scrollbar-button{display:none;}::-webkit-scrollbar-track,::-webkit-scrollbar-track-piece,::-webkit-scrollbar-corner{background:transparent;box-shadow:none;}::-webkit-scrollbar-track{margin:12px 0;}::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:999px;background-color:var(--wanex-sb-thumb);background-clip:padding-box;}::-webkit-scrollbar-thumb:hover{background-color:"+hover+";}::-webkit-scrollbar-thumb:active{background-color:"+active+";}html[data-wanex-fit=\\"true\\"],html[data-wanex-fit=\\"true\\"]>body{overflow-y:hidden;}";return ":root{color-scheme:"+(dark?"dark":"light")+";--wanex-bg:"+cleanCss(t&&t.bg)+";--wanex-surface:"+cleanCss(t&&t.surface)+";--wanex-text:"+cleanCss(t&&t.text)+";--wanex-text-muted:"+cleanCss(t&&t.textMuted)+";--wanex-accent:"+cleanCss(t&&t.accent)+";--wanex-line:"+cleanCss(t&&t.line)+";--bg:var(--wanex-bg);--surface:var(--wanex-surface);--text:var(--wanex-text);--text-2:var(--wanex-text-muted);--accent:var(--wanex-accent);--line:var(--wanex-line);}"+sb+"html,body{margin:0;background:var(--wanex-bg);color:var(--wanex-text);font-family:-apple-system,BlinkMacSystemFont,\\"SF Pro Text\\",\\"PingFang SC\\",sans-serif;}";}if(origRAF&&origCAF){window.requestAnimationFrame=function(cb){var id=nextRafId++;if(typeof cb!=="function")return id;if(isHidden){pendingRaf.set(id,cb);return id;}var realId=origRAF(function(ts){activeRaf.delete(id);cb(ts);});activeRaf.set(id,{realId:realId,cb:cb});return id;};window.cancelAnimationFrame=function(id){pendingRaf.delete(id);var entry=activeRaf.get(id);if(entry){activeRaf.delete(id);origCAF(entry.realId);}};}function setVisibility(nextHidden){var flag=Boolean(nextHidden);if(flag===isHidden)return;isHidden=flag;if(isHidden){if(origCAF){activeRaf.forEach(function(entry,id){origCAF(entry.realId);pendingRaf.set(id,entry.cb);});activeRaf.clear();}}else{if(origRAF&&pendingRaf.size>0){var queued=Array.from(pendingRaf.entries());pendingRaf.clear();queued.forEach(function(pair){var id=pair[0],cb=pair[1];var realId=origRAF(function(ts){activeRaf.delete(id);cb(ts);});activeRaf.set(id,{realId:realId,cb:cb});});}}try{document.dispatchEvent(new CustomEvent("wanex:visibilitychange",{detail:{hidden:isHidden}}));}catch(_){}}function onScroll(e){var el=e.target===document?document.documentElement:(e.target&&e.target.nodeType===1?e.target:null);if(!el)return;el.setAttribute("data-scrolling","true");var prev=scrollTimers.get(el);if(prev)clearTimeout(prev);scrollTimers.set(el,setTimeout(function(){el.removeAttribute("data-scrolling");scrollTimers.delete(el);},750));}window.addEventListener("message",function(e){if(e.source!==window.parent)return;var d=e.data;if(!d||typeof d!=="object")return;if(d.type==="wanex.sandbox.theme"&&d.tokens&&typeof d.tokens==="object"){var styleEl=document.querySelector("style[data-wanex-theme]");if(styleEl)styleEl.textContent=buildThemeCss(d.tokens);return;}if(d.type==="wanex.sandbox.visibility"){setVisibility(Boolean(d.hidden));return;}if(d.type==="wanex.sandbox.scroll"){setScrollable(Boolean(d.scrollable));return;}});function reportHover(next,force){var now=Date.now();if(next){if(hovered&&!force&&now-lastTrue<400)return;hovered=true;lastTrue=now;}else{if(!hovered)return;hovered=false;}parent.postMessage({type:"wanex.card.hover",hovered:next},"*");}function leave(){reportHover(false,false);}function out(e){if(!e||!e.relatedTarget)reportHover(false,false);}document.addEventListener("scroll",onScroll,{capture:true,passive:true});document.documentElement.addEventListener("pointerenter",function(){reportHover(true,true);});document.addEventListener("pointermove",function(){reportHover(true,false);},{passive:true});document.addEventListener("mouseleave",leave);document.documentElement.addEventListener("pointerleave",leave);document.documentElement.addEventListener("mouseleave",leave);window.addEventListener("mouseout",out);window.addEventListener("pointerout",out);window.addEventListener("blur",leave);})();</script>`;
  const injection = `${cspTag}${styleTag}${hoverScript}`;
  const headMatch = /<head(\s[^>]*)?>/i.exec(html);
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    return `${html.slice(0, idx)}${injection}${html.slice(idx)}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8">${injection}</head><body>${html}</body></html>`;
}

function buildMcpAppThemeCss(tokens: SandboxThemeTokens): string {
  const scrollThumb =
    tokens.theme === "dark" ? "rgba(240,244,250,.20)" : "rgba(20,24,31,.16)";
  const scrollHover =
    tokens.theme === "dark" ? "rgba(240,244,250,.34)" : "rgba(20,24,31,.30)";
  const scrollActive =
    tokens.theme === "dark" ? "rgba(240,244,250,.48)" : "rgba(20,24,31,.44)";
  const scrollbarCss = `:root,*{--wanex-sb-thumb:transparent;}:root:is(:hover,[data-scrolling="true"]),*:is(:hover,[data-scrolling="true"]){--wanex-sb-thumb:${scrollThumb};}@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:transparent transparent;}*:hover,*[data-scrolling="true"]{scrollbar-color:${scrollThumb} transparent;}}::-webkit-scrollbar{width:8px;height:8px;background:transparent;}::-webkit-scrollbar-button{display:none;}::-webkit-scrollbar-track,::-webkit-scrollbar-track-piece,::-webkit-scrollbar-corner{background:transparent;box-shadow:none;}::-webkit-scrollbar-track{margin:12px 0;}::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:999px;background-color:var(--wanex-sb-thumb);background-clip:padding-box;}::-webkit-scrollbar-thumb:hover{background-color:${scrollHover};}::-webkit-scrollbar-thumb:active{background-color:${scrollActive};}html[data-wanex-fit="true"],html[data-wanex-fit="true"]>body{overflow-y:hidden;}`;
  return `:root{color-scheme:${tokens.theme};--wanex-bg:${sanitizeCssValue(tokens.bg)};--wanex-surface:${sanitizeCssValue(tokens.surface)};--wanex-text:${sanitizeCssValue(tokens.text)};--wanex-text-muted:${sanitizeCssValue(tokens.textMuted)};--wanex-accent:${sanitizeCssValue(tokens.accent)};--wanex-line:${sanitizeCssValue(tokens.line)};--bg:var(--wanex-bg);--surface:var(--wanex-surface);--text:var(--wanex-text);--text-2:var(--wanex-text-muted);--accent:var(--wanex-accent);--line:var(--wanex-line);}${scrollbarCss}html,body{margin:0;background:var(--wanex-bg);color:var(--wanex-text);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;}`;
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

function sanitizeCssValue(value: string): string {
  return value.replace(/[^#A-Za-z0-9(),.% /_-]/g, "").slice(0, 64) || "inherit";
}
