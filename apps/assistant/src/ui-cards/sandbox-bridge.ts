import type { JsonValue } from "@wanex/protocol";

export interface SandboxThemeTokens {
  readonly theme: "light" | "dark";
  readonly bg: string;
  readonly surface: string;
  readonly text: string;
  readonly textMuted: string;
  readonly accent: string;
  readonly line: string;
}

export const SANDBOX_STRICT_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;";

export function sanitizeSandboxCssValue(value: string): string {
  return value.replace(/[^#A-Za-z0-9(),.% /_-]/g, "").slice(0, 64) || "inherit";
}

export function buildSandboxScrollbarCss(theme: "light" | "dark"): string {
  const dark = theme === "dark";
  const thumb = dark ? "rgba(240,244,250,.20)" : "rgba(20,24,31,.16)";
  const hover = dark ? "rgba(240,244,250,.34)" : "rgba(20,24,31,.30)";
  const active = dark ? "rgba(240,244,250,.48)" : "rgba(20,24,31,.44)";
  return [
    `:root,*{--wanex-sb-thumb:transparent;}`,
    `:root:is(:hover,[data-scrolling="true"]),*:is(:hover,[data-scrolling="true"]){--wanex-sb-thumb:${thumb};}`,
    `@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:transparent transparent;}*:hover,*[data-scrolling="true"]{scrollbar-color:${thumb} transparent;}}`,
    `::-webkit-scrollbar{width:8px;height:8px;background:transparent;}`,
    `::-webkit-scrollbar-button{display:none;}`,
    `::-webkit-scrollbar-track,::-webkit-scrollbar-track-piece,::-webkit-scrollbar-corner{background:transparent;box-shadow:none;}`,
    `::-webkit-scrollbar-track{margin:12px 0;}`,
    `::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:999px;background-color:var(--wanex-sb-thumb);background-clip:padding-box;}`,
    `::-webkit-scrollbar-thumb:hover{background-color:${hover};}`,
    `::-webkit-scrollbar-thumb:active{background-color:${active};}`,
    `html[data-wanex-fit="true"],html[data-wanex-fit="true"]>body{overflow-y:hidden;}`,
  ].join("");
}

export function serializeSafeJsonForScript(value: JsonValue): string {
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

export function injectSandboxEnvelope(html: string, injection: string): string {
  const headMatch = /<head(\s[^>]*)?>/i.exec(html);
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    return `${html.slice(0, idx)}${injection}${html.slice(idx)}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8">${injection}</head><body>${html}</body></html>`;
}

/**
 * Generates the shared inline iframe bridge script for both HTML Artifact cards
 * and MCP App cards. Kept human-readable in source and joined cleanly at build/runtime.
 */
export function buildSandboxBridgeScript(options: {
  readonly variant: "html-artifact" | "mcp-app";
  readonly serializedInitialState?: string;
  readonly initialScrollable?: boolean;
}): string {
  const isArtifact = options.variant === "html-artifact";
  const attr = isArtifact ? "data-wanex-bridge" : "data-wanex-hover";

  const themeBuilderBody = isArtifact
    ? [
        `var palette=dark?"--c-1:#6b95d6;--c-2:#d69454;--c-3:#54a88f;--c-4:#9c7cc4;--c-5:#d46f6a;":"--c-1:#3d6b9e;--c-2:#b06d2e;--c-3:#367d6c;--c-4:#795c9e;--c-5:#b5504a;";`,
        `return ":root{color-scheme:"+(dark?"dark":"light")+";--bg:"+cleanCss(t&&t.bg)+";--surface:"+cleanCss(t&&t.surface)+";--text:"+cleanCss(t&&t.text)+";--text-2:"+cleanCss(t&&t.textMuted)+";--accent:"+cleanCss(t&&t.accent)+";--line:"+cleanCss(t&&t.line)+";"+palette+"--r-sm:10px;--r-md:14px;--r-lg:18px;}*,*::before,*::after{box-sizing:border-box;}"+sb+"html,body{margin:0;padding:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,\\"SF Pro Text\\",\\"PingFang SC\\",\\"Noto Sans CJK SC\\",sans-serif;-webkit-font-smoothing:antialiased;line-height:1.55;}body{display:flow-root;}button{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm);padding:6px 12px;cursor:pointer;transition:background .15s ease,border-color .15s ease;}button:hover{border-color:var(--text-2);}input,select{font:inherit;color:var(--text);}input[type=\\"range\\"]{accent-color:var(--accent);cursor:pointer;}";`,
      ].join("")
    : `return ":root{color-scheme:"+(dark?"dark":"light")+";--wanex-bg:"+cleanCss(t&&t.bg)+";--wanex-surface:"+cleanCss(t&&t.surface)+";--wanex-text:"+cleanCss(t&&t.text)+";--wanex-text-muted:"+cleanCss(t&&t.textMuted)+";--wanex-accent:"+cleanCss(t&&t.accent)+";--wanex-line:"+cleanCss(t&&t.line)+";--bg:var(--wanex-bg);--surface:var(--wanex-surface);--text:var(--wanex-text);--text-2:var(--wanex-text-muted);--accent:var(--wanex-accent);--line:var(--wanex-line);}"+sb+"html,body{margin:0;background:var(--wanex-bg);color:var(--wanex-text);font-family:-apple-system,BlinkMacSystemFont,\\"SF Pro Text\\",\\"PingFang SC\\",sans-serif;}";`;

  const stateDecl = isArtifact
    ? `var state=${options.serializedInitialState ?? "null"},`
    : `var `;

  const initScrollableCall = isArtifact
    ? `setScrollable(${options.initialScrollable === true ? "true" : "false"});`
    : "";

  const visibilityPostHeight = isArtifact ? "postHeight();" : "";

  const artifactApiAndMeasure = isArtifact
    ? [
        `function postHeight(){`,
        `if(isHidden)return;`,
        `var b=document.body,d=document.documentElement;`,
        `var rectH=b?Math.ceil(b.getBoundingClientRect().height):0;`,
        `var h=b?Math.max(b.scrollHeight,b.offsetHeight,rectH):(d?d.scrollHeight:0);`,
        `if(d&&d.scrollHeight>d.clientHeight)h=Math.max(h,d.scrollHeight);`,
        `if(h>0)parent.postMessage({type:"wanex.card.resize",height:Math.ceil(h)},"*");`,
        `}`,
        `var api=Object.freeze({`,
        `emit:function(action,payload){if(typeof action!=="string"||!action.trim())return;parent.postMessage({type:"wanex.card.emit",action:action.trim().slice(0,80),payload:payload===undefined?null:payload},"*");},`,
        `resize:function(height){if(typeof height!=="number"||!isFinite(height))return;parent.postMessage({type:"wanex.card.resize",height:Math.round(height)},"*");},`,
        `getState:function(){return state;},`,
        `setState:function(next){state=next;try{parent.postMessage({type:"wanex.card.state",state:next===undefined?null:next},"*");}catch(_){}}`,
        `});`,
        `Object.defineProperty(window,"wanexCard",{value:api,writable:false,configurable:false});`,
        `function startMeasure(){postHeight();if(typeof ResizeObserver==="function"&&document.body&&!document.body.__wanexObserved){document.body.__wanexObserved=true;new ResizeObserver(postHeight).observe(document.body);}}`,
        `if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",startMeasure);else startMeasure();`,
        `window.addEventListener("load",startMeasure);`,
      ].join("")
    : "";

  const lines = [
    `(function(){`,
    `${stateDecl}hovered=false,lastTrue=0,isHidden=false,nextRafId=1,pendingRaf=new Map(),activeRaf=new Map(),scrollTimers=new WeakMap(),`,
    `origRAF=typeof window.requestAnimationFrame==="function"?window.requestAnimationFrame.bind(window):null,`,
    `origCAF=typeof window.cancelAnimationFrame==="function"?window.cancelAnimationFrame.bind(window):null;`,
    `function setScrollable(scrollable){if(scrollable)document.documentElement.removeAttribute("data-wanex-fit");else document.documentElement.setAttribute("data-wanex-fit","true");}`,
    initScrollableCall,
    `function cleanCss(v){return typeof v==="string"?(v.replace(/[^#A-Za-z0-9(),.% /_-]/g,"").slice(0,64)||"inherit"):"inherit";}`,
    `function buildThemeCss(t){`,
    `var dark=t&&t.theme==="dark";`,
    `var thumb=dark?"rgba(240,244,250,.20)":"rgba(20,24,31,.16)";`,
    `var hover=dark?"rgba(240,244,250,.34)":"rgba(20,24,31,.30)";`,
    `var active=dark?"rgba(240,244,250,.48)":"rgba(20,24,31,.44)";`,
    `var sb=":root,*{--wanex-sb-thumb:transparent;}:root:is(:hover,[data-scrolling=\\"true\\"]),*:is(:hover,[data-scrolling=\\"true\\"]){--wanex-sb-thumb:"+thumb+";}@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:transparent transparent;}*:hover,*[data-scrolling=\\"true\\"]{scrollbar-color:"+thumb+" transparent;}}::-webkit-scrollbar{width:8px;height:8px;background:transparent;}::-webkit-scrollbar-button{display:none;}::-webkit-scrollbar-track,::-webkit-scrollbar-track-piece,::-webkit-scrollbar-corner{background:transparent;box-shadow:none;}::-webkit-scrollbar-track{margin:12px 0;}::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:999px;background-color:var(--wanex-sb-thumb);background-clip:padding-box;}::-webkit-scrollbar-thumb:hover{background-color:"+hover+";}::-webkit-scrollbar-thumb:active{background-color:"+active+";}html[data-wanex-fit=\\"true\\"],html[data-wanex-fit=\\"true\\"]>body{overflow-y:hidden;}";`,
    themeBuilderBody,
    `}`,
    `if(origRAF&&origCAF){`,
    `window.requestAnimationFrame=function(cb){var id=nextRafId++;if(typeof cb!=="function")return id;if(isHidden){pendingRaf.set(id,cb);return id;}var realId=origRAF(function(ts){activeRaf.delete(id);cb(ts);});activeRaf.set(id,{realId:realId,cb:cb});return id;};`,
    `window.cancelAnimationFrame=function(id){pendingRaf.delete(id);var entry=activeRaf.get(id);if(entry){activeRaf.delete(id);origCAF(entry.realId);}};`,
    `}`,
    `function setVisibility(nextHidden){`,
    `var flag=Boolean(nextHidden);if(flag===isHidden)return;isHidden=flag;`,
    `if(isHidden){if(origCAF){activeRaf.forEach(function(entry,id){origCAF(entry.realId);pendingRaf.set(id,entry.cb);});activeRaf.clear();}}`,
    `else{if(origRAF&&pendingRaf.size>0){var queued=Array.from(pendingRaf.entries());pendingRaf.clear();queued.forEach(function(pair){var id=pair[0],cb=pair[1];var realId=origRAF(function(ts){activeRaf.delete(id);cb(ts);});activeRaf.set(id,{realId:realId,cb:cb});});}${visibilityPostHeight}}`,
    `try{document.dispatchEvent(new CustomEvent("wanex:visibilitychange",{detail:{hidden:isHidden}}));}catch(_){}`,
    `}`,
    `function reportHover(next,force){var now=Date.now();if(next){if(hovered&&!force&&now-lastTrue<400)return;hovered=true;lastTrue=now;}else{if(!hovered)return;hovered=false;}parent.postMessage({type:"wanex.card.hover",hovered:next},"*");}`,
    `function onScroll(e){var el=e.target===document?document.documentElement:(e.target&&e.target.nodeType===1?e.target:null);if(!el)return;el.setAttribute("data-scrolling","true");var prev=scrollTimers.get(el);if(prev)clearTimeout(prev);scrollTimers.set(el,setTimeout(function(){el.removeAttribute("data-scrolling");scrollTimers.delete(el);},750));}`,
    `window.addEventListener("message",function(e){if(e.source!==window.parent)return;var d=e.data;if(!d||typeof d!=="object")return;if(d.type==="wanex.sandbox.theme"&&d.tokens&&typeof d.tokens==="object"){var styleEl=document.querySelector("style[data-wanex-theme]");if(styleEl)styleEl.textContent=buildThemeCss(d.tokens);return;}if(d.type==="wanex.sandbox.visibility"){setVisibility(Boolean(d.hidden));return;}if(d.type==="wanex.sandbox.scroll"){setScrollable(Boolean(d.scrollable));return;}});`,
    `function leave(){reportHover(false,false);}`,
    `function out(e){if(!e||!e.relatedTarget)reportHover(false,false);}`,
    `document.addEventListener("scroll",onScroll,{capture:true,passive:true});`,
    `document.documentElement.addEventListener("pointerenter",function(){reportHover(true,true);});`,
    `document.addEventListener("pointermove",function(){reportHover(true,false);},{passive:true});`,
    `document.addEventListener("mouseleave",leave);`,
    `document.documentElement.addEventListener("pointerleave",leave);`,
    `document.documentElement.addEventListener("mouseleave",leave);`,
    `window.addEventListener("mouseout",out);`,
    `window.addEventListener("pointerout",out);`,
    `window.addEventListener("blur",leave);`,
    artifactApiAndMeasure,
    `})();`,
  ];

  return `<script ${attr}>${lines.join("")}</script>`;
}
