import type { ServerResponse } from "node:http"

const DEFAULT_SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(self), geolocation=()",
  "content-security-policy": [
    "default-src 'none'",
    "base-uri 'none'",
    "connect-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src 'self'",
    "img-src 'self' data: blob:",
    "manifest-src 'self'",
    "media-src 'self' blob:",
    "script-src 'self'",
    "style-src 'self'",
    "worker-src 'self'"
  ].join("; ")
}

export function sendHtml(response: ServerResponse, html: string): void {
  response.writeHead(200, responseHeaders({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store"
  }))
  response.end(html)
}

export function sendDiagramDocument(response: ServerResponse): void {
  response.writeHead(200, responseHeaders({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "private, max-age=3600",
    "x-frame-options": "SAMEORIGIN",
    "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; script-src 'self'; style-src 'unsafe-inline'; sandbox allow-scripts",
  }))
  response.end('<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="/assets/diagram.js" crossorigin="anonymous"></script></body></html>')
}

export function sendDiagramScript(response: ServerResponse, script: string): void {
  response.writeHead(200, responseHeaders({
    "content-type": "text/javascript; charset=utf-8",
    "cache-control": "private, max-age=3600",
    "access-control-allow-origin": "null",
    "cross-origin-resource-policy": "cross-origin",
  }))
  response.end(script)
}

export function sendJavascript(
  response: ServerResponse,
  script: string
): void {
  response.writeHead(200, responseHeaders({
    "content-type": "text/javascript; charset=utf-8",
    "cache-control": "no-store"
  }))
  response.end(script)
}

export function sendCss(response: ServerResponse, css: string): void {
  response.writeHead(200, responseHeaders({
    "content-type": "text/css; charset=utf-8",
    "cache-control": "no-store"
  }))
  response.end(css)
}

export function sendManifest(response: ServerResponse, manifestJson: string): void {
  response.writeHead(200, responseHeaders({
    "content-type": "application/manifest+json; charset=utf-8",
    "cache-control": "no-cache"
  }))
  response.end(manifestJson)
}

export function sendServiceWorker(response: ServerResponse, script: string): void {
  response.writeHead(200, responseHeaders({
    "content-type": "text/javascript; charset=utf-8",
    "cache-control": "no-cache",
    "service-worker-allowed": "/"
  }))
  response.end(script)
}

export function sendSvg(response: ServerResponse, svg: string): void {
  response.writeHead(200, responseHeaders({
    "content-type": "image/svg+xml; charset=utf-8",
    "cache-control": "public, max-age=86400"
  }))
  response.end(svg)
}

export function sendPng(response: ServerResponse, bytes: Uint8Array): void {
  response.writeHead(200, responseHeaders({
    "content-type": "image/png",
    "content-length": String(bytes.byteLength),
    "cache-control": "public, max-age=86400"
  }))
  response.end(bytes)
}

export function sendJson(
  response: ServerResponse,
  statusCode: number,
  body: unknown
): void {
  response.writeHead(statusCode, responseHeaders({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  }))
  response.end(JSON.stringify(body))
}

export function sendBinary(
  response: ServerResponse,
  body: Uint8Array,
  headers: {
    readonly contentType: string
    readonly sha256: string
  }
): void {
  response.writeHead(200, responseHeaders({
    "content-type": headers.contentType,
    "content-length": String(body.byteLength),
    "x-wanex-resource-sha256": headers.sha256,
    "cache-control": "no-store"
  }))
  response.end(body)
}

export function setWebSecurityHeaders(
  response: ServerResponse
): void {
  for (const [name, value] of Object.entries(DEFAULT_SECURITY_HEADERS)) {
    response.setHeader(name, value)
  }
}

function responseHeaders(
  headers: Readonly<Record<string, string>>
): Record<string, string> {
  return {
    ...DEFAULT_SECURITY_HEADERS,
    ...headers
  }
}

/** Dedicated opaque terminal renderer, with no network or privileged app bridge. */
export function sendTerminalDocument(response: ServerResponse): void {
  response.writeHead(200, responseHeaders({
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "SAMEORIGIN",
    "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; sandbox allow-scripts",
  }));
  response.end('<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/assets/terminal.css" crossorigin="anonymous"></head><body><script type="module" src="/assets/terminal.js" crossorigin="anonymous"></script></body></html>');
}
export function sendTerminalCss(response: ServerResponse, css: string): void {
  response.writeHead(200, responseHeaders({ "content-type": "text/css; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "null", "cross-origin-resource-policy": "cross-origin" }));
  response.end(css);
}

/** Dedicated opaque HTML/MCP App card sandbox with zero network access and inline style/script support. */
export function sendCardSandboxDocument(response: ServerResponse): void {
  response.writeHead(200, responseHeaders({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "private, max-age=3600",
    "x-frame-options": "SAMEORIGIN",
    "content-security-policy":
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; sandbox allow-scripts",
  }));
  response.end(
    '<!doctype html><html><head><meta charset="utf-8"></head><body><script>(function(){var loaded=false;function accept(e){if(loaded||e.source!==window.parent)return;var d=e.data;if(!d||d.type!=="wanex.sandbox.load"||typeof d.html!=="string")return;loaded=true;window.removeEventListener("message",accept);document.open();document.write(d.html);document.close();}window.addEventListener("message",accept);window.parent.postMessage({type:"wanex.sandbox.ready"},"*");})();</script></body></html>',
  );
}
