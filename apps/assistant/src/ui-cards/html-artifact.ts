import type { JsonValue } from "@wanex/protocol";
import { MCP_APP_STRICT_CSP, type SandboxThemeTokens } from "./mcp-app.js";

export const HTML_ARTIFACT_MEDIA_TYPE = "text/html" as const;
export const HTML_ARTIFACT_MAX_BYTES = 256 * 1024;
export const HTML_ARTIFACT_STRICT_CSP = MCP_APP_STRICT_CSP;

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
  const initialScrollable = options?.scrollable === true ? "true" : "false";
  const bridgeScript = `<script data-wanex-bridge>(function(){var state=${serializedInitialState},hovered=false,lastTrue=0,isHidden=false,nextRafId=1,pendingRaf=new Map(),activeRaf=new Map(),scrollTimers=new WeakMap(),origRAF=typeof window.requestAnimationFrame==="function"?window.requestAnimationFrame.bind(window):null,origCAF=typeof window.cancelAnimationFrame==="function"?window.cancelAnimationFrame.bind(window):null;function setScrollable(scrollable){if(scrollable)document.documentElement.removeAttribute("data-wanex-fit");else document.documentElement.setAttribute("data-wanex-fit","true");}setScrollable(${initialScrollable});function cleanCss(v){return typeof v==="string"?(v.replace(/[^#A-Za-z0-9(),.% /_-]/g,"").slice(0,64)||"inherit"):"inherit";}function buildThemeCss(t){var dark=t&&t.theme==="dark";var palette=dark?"--c-1:#6b95d6;--c-2:#d69454;--c-3:#54a88f;--c-4:#9c7cc4;--c-5:#d46f6a;":"--c-1:#3d6b9e;--c-2:#b06d2e;--c-3:#367d6c;--c-4:#795c9e;--c-5:#b5504a;";var thumb=dark?"rgba(240,244,250,.20)":"rgba(20,24,31,.16)";var hover=dark?"rgba(240,244,250,.34)":"rgba(20,24,31,.30)";var active=dark?"rgba(240,244,250,.48)":"rgba(20,24,31,.44)";var sb=":root,*{--wanex-sb-thumb:transparent;}:root:is(:hover,[data-scrolling=\\"true\\"]),*:is(:hover,[data-scrolling=\\"true\\"]){--wanex-sb-thumb:"+thumb+";}@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:transparent transparent;}*:hover,*[data-scrolling=\\"true\\"]{scrollbar-color:"+thumb+" transparent;}}::-webkit-scrollbar{width:8px;height:8px;background:transparent;}::-webkit-scrollbar-button{display:none;}::-webkit-scrollbar-track,::-webkit-scrollbar-track-piece,::-webkit-scrollbar-corner{background:transparent;box-shadow:none;}::-webkit-scrollbar-track{margin:12px 0;}::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:999px;background-color:var(--wanex-sb-thumb);background-clip:padding-box;}::-webkit-scrollbar-thumb:hover{background-color:"+hover+";}::-webkit-scrollbar-thumb:active{background-color:"+active+";}html[data-wanex-fit=\\"true\\"],html[data-wanex-fit=\\"true\\"]>body{overflow-y:hidden;}";return ":root{color-scheme:"+(dark?"dark":"light")+";--bg:"+cleanCss(t&&t.bg)+";--surface:"+cleanCss(t&&t.surface)+";--text:"+cleanCss(t&&t.text)+";--text-2:"+cleanCss(t&&t.textMuted)+";--accent:"+cleanCss(t&&t.accent)+";--line:"+cleanCss(t&&t.line)+";"+palette+"--r-sm:10px;--r-md:14px;--r-lg:18px;}*,*::before,*::after{box-sizing:border-box;}"+sb+"html,body{margin:0;padding:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,\\"SF Pro Text\\",\\"PingFang SC\\",\\"Noto Sans CJK SC\\",sans-serif;-webkit-font-smoothing:antialiased;line-height:1.55;}body{display:flow-root;}button{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm);padding:6px 12px;cursor:pointer;transition:background .15s ease,border-color .15s ease;}button:hover{border-color:var(--text-2);}input,select{font:inherit;color:var(--text);}input[type=\\"range\\"]{accent-color:var(--accent);cursor:pointer;}";}if(origRAF&&origCAF){window.requestAnimationFrame=function(cb){var id=nextRafId++;if(typeof cb!=="function")return id;if(isHidden){pendingRaf.set(id,cb);return id;}var realId=origRAF(function(ts){activeRaf.delete(id);cb(ts);});activeRaf.set(id,{realId:realId,cb:cb});return id;};window.cancelAnimationFrame=function(id){pendingRaf.delete(id);var entry=activeRaf.get(id);if(entry){activeRaf.delete(id);origCAF(entry.realId);}};}function setVisibility(nextHidden){var flag=Boolean(nextHidden);if(flag===isHidden)return;isHidden=flag;if(isHidden){if(origCAF){activeRaf.forEach(function(entry,id){origCAF(entry.realId);pendingRaf.set(id,entry.cb);});activeRaf.clear();}}else{if(origRAF&&pendingRaf.size>0){var queued=Array.from(pendingRaf.entries());pendingRaf.clear();queued.forEach(function(pair){var id=pair[0],cb=pair[1];var realId=origRAF(function(ts){activeRaf.delete(id);cb(ts);});activeRaf.set(id,{realId:realId,cb:cb});});}postHeight();}try{document.dispatchEvent(new CustomEvent("wanex:visibilitychange",{detail:{hidden:isHidden}}));}catch(_){}}function reportHover(next,force){var now=Date.now();if(next){if(hovered&&!force&&now-lastTrue<400)return;hovered=true;lastTrue=now;}else{if(!hovered)return;hovered=false;}parent.postMessage({type:"wanex.card.hover",hovered:next},"*");}function postHeight(){if(isHidden)return;var b=document.body,d=document.documentElement;var rectH=b?Math.ceil(b.getBoundingClientRect().height):0;var h=b?Math.max(b.scrollHeight,b.offsetHeight,rectH):(d?d.scrollHeight:0);if(d&&d.scrollHeight>d.clientHeight)h=Math.max(h,d.scrollHeight);if(h>0)parent.postMessage({type:"wanex.card.resize",height:Math.ceil(h)},"*");}function onScroll(e){var el=e.target===document?document.documentElement:(e.target&&e.target.nodeType===1?e.target:null);if(!el)return;el.setAttribute("data-scrolling","true");var prev=scrollTimers.get(el);if(prev)clearTimeout(prev);scrollTimers.set(el,setTimeout(function(){el.removeAttribute("data-scrolling");scrollTimers.delete(el);},750));}var api=Object.freeze({emit:function(action,payload){if(typeof action!=="string"||!action.trim())return;parent.postMessage({type:"wanex.card.emit",action:action.trim().slice(0,80),payload:payload===undefined?null:payload},"*");},resize:function(height){if(typeof height!=="number"||!isFinite(height))return;parent.postMessage({type:"wanex.card.resize",height:Math.round(height)},"*");},getState:function(){return state;},setState:function(next){state=next;try{parent.postMessage({type:"wanex.card.state",state:next===undefined?null:next},"*");}catch(_){}}});Object.defineProperty(window,"wanexCard",{value:api,writable:false,configurable:false});window.addEventListener("message",function(e){if(e.source!==window.parent)return;var d=e.data;if(!d||typeof d!=="object")return;if(d.type==="wanex.sandbox.theme"&&d.tokens&&typeof d.tokens==="object"){var styleEl=document.querySelector("style[data-wanex-theme]");if(styleEl)styleEl.textContent=buildThemeCss(d.tokens);return;}if(d.type==="wanex.sandbox.visibility"){setVisibility(Boolean(d.hidden));return;}if(d.type==="wanex.sandbox.scroll"){setScrollable(Boolean(d.scrollable));return;}});function leave(){reportHover(false,false);}function out(e){if(!e||!e.relatedTarget)reportHover(false,false);}document.addEventListener("scroll",onScroll,{capture:true,passive:true});document.documentElement.addEventListener("pointerenter",function(){reportHover(true,true);});document.addEventListener("pointermove",function(){reportHover(true,false);},{passive:true});document.addEventListener("mouseleave",leave);document.documentElement.addEventListener("pointerleave",leave);document.documentElement.addEventListener("mouseleave",leave);window.addEventListener("mouseout",out);window.addEventListener("pointerout",out);window.addEventListener("blur",leave);function startMeasure(){postHeight();if(typeof ResizeObserver==="function"&&document.body&&!document.body.__wanexObserved){document.body.__wanexObserved=true;new ResizeObserver(postHeight).observe(document.body);}}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",startMeasure);else startMeasure();window.addEventListener("load",startMeasure);})();</script>`;
  const injection = `${cspTag}${styleTag}${bridgeScript}`;
  const headMatch = /<head(\s[^>]*)?>/i.exec(html);
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    return `${html.slice(0, idx)}${injection}${html.slice(idx)}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8">${injection}</head><body>${html}</body></html>`;
}

function buildHtmlArtifactThemeCss(tokens: SandboxThemeTokens): string {
  const chartPalette =
    tokens.theme === "dark"
      ? "--c-1:#6b95d6;--c-2:#d69454;--c-3:#54a88f;--c-4:#9c7cc4;--c-5:#d46f6a;"
      : "--c-1:#3d6b9e;--c-2:#b06d2e;--c-3:#367d6c;--c-4:#795c9e;--c-5:#b5504a;";
  const scrollThumb =
    tokens.theme === "dark" ? "rgba(240,244,250,.20)" : "rgba(20,24,31,.16)";
  const scrollHover =
    tokens.theme === "dark" ? "rgba(240,244,250,.34)" : "rgba(20,24,31,.30)";
  const scrollActive =
    tokens.theme === "dark" ? "rgba(240,244,250,.48)" : "rgba(20,24,31,.44)";
  const scrollbarCss = `:root,*{--wanex-sb-thumb:transparent;}:root:is(:hover,[data-scrolling="true"]),*:is(:hover,[data-scrolling="true"]){--wanex-sb-thumb:${scrollThumb};}@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:transparent transparent;}*:hover,*[data-scrolling="true"]{scrollbar-color:${scrollThumb} transparent;}}::-webkit-scrollbar{width:8px;height:8px;background:transparent;}::-webkit-scrollbar-button{display:none;}::-webkit-scrollbar-track,::-webkit-scrollbar-track-piece,::-webkit-scrollbar-corner{background:transparent;box-shadow:none;}::-webkit-scrollbar-track{margin:12px 0;}::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:999px;background-color:var(--wanex-sb-thumb);background-clip:padding-box;}::-webkit-scrollbar-thumb:hover{background-color:${scrollHover};}::-webkit-scrollbar-thumb:active{background-color:${scrollActive};}html[data-wanex-fit="true"],html[data-wanex-fit="true"]>body{overflow-y:hidden;}`;
  return `:root{color-scheme:${tokens.theme};--bg:${sanitizeCss(tokens.bg)};--surface:${sanitizeCss(tokens.surface)};--text:${sanitizeCss(tokens.text)};--text-2:${sanitizeCss(tokens.textMuted)};--accent:${sanitizeCss(tokens.accent)};--line:${sanitizeCss(tokens.line)};${chartPalette}--r-sm:10px;--r-md:14px;--r-lg:18px;}*,*::before,*::after{box-sizing:border-box;}${scrollbarCss}html,body{margin:0;padding:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Noto Sans CJK SC",sans-serif;-webkit-font-smoothing:antialiased;line-height:1.55;}body{display:flow-root;}button{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm);padding:6px 12px;cursor:pointer;transition:background .15s ease,border-color .15s ease;}button:hover{border-color:var(--text-2);}input,select{font:inherit;color:var(--text);}input[type="range"]{accent-color:var(--accent);cursor:pointer;}`;
}

function serializeSafeJsonForScript(value: JsonValue): string {
  try {
    const raw = JSON.stringify(value);
    if (raw === undefined || raw.length > 32 * 1024) return "null";
    return raw
      .replace(/</g, "\\u003c")
      .replace(/>/g, "\\u003e")
      .replace(/&/g, "\\u0026")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
  } catch {
    return "null";
  }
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

function sanitizeCss(value: string): string {
  return value.replace(/[^#A-Za-z0-9(),.% /_-]/g, "").slice(0, 64) || "inherit";
}
