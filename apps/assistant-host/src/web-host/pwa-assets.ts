import { deflateSync } from "node:zlib";

export const PWA_MANIFEST_PATH = "/manifest.webmanifest";
export const PWA_SERVICE_WORKER_PATH = "/sw.js";
export const PWA_ICON_SVG_PATH = "/assets/icon.svg";
export const PWA_APPLE_TOUCH_ICON_PATH = "/assets/apple-touch-icon.png";
export const PWA_ICON_192_PATH = "/assets/icon-192.png";
export const PWA_ICON_512_PATH = "/assets/icon-512.png";

export const PWA_MANIFEST_JSON = JSON.stringify(
  {
    name: "Wanex",
    short_name: "Wanex",
    description: "Wanex Assistant",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#f6f5f1",
    theme_color: "#f6f5f1",
    icons: [
      {
        src: PWA_ICON_SVG_PATH,
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any maskable",
      },
      {
        src: PWA_ICON_192_PATH,
        sizes: "192x192",
        type: "image/png",
        purpose: "any maskable",
      },
      {
        src: PWA_ICON_512_PATH,
        sizes: "512x512",
        type: "image/png",
        purpose: "any maskable",
      },
    ],
  },
  null,
  2,
);

/**
 * Wanex Lunar crescent mark on obsidian ground with generous maskable safe zone.
 */
export const PWA_ICON_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">',
  '<rect width="512" height="512" rx="112" fill="#181817"/>',
  '<defs><mask id="wanex-crescent"><rect width="512" height="512" fill="black"/>',
  '<circle cx="256" cy="256" r="144" fill="white"/>',
  '<circle cx="196" cy="256" r="134" fill="black"/></mask></defs>',
  '<g transform="rotate(-32 256 256)">',
  '<circle cx="256" cy="256" r="144" fill="#f6f5f1" opacity="0.16"/>',
  '<circle cx="256" cy="256" r="144" fill="#f6f5f1" mask="url(#wanex-crescent)"/>',
  "</g></svg>",
].join("");

/**
 * Minimal pass-through Service Worker: never caches authenticated API, SSE, or
 * session-bearing HTML; provides only a calm offline navigation fallback.
 */
export const PWA_SERVICE_WORKER_JS = `self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

const OFFLINE_HTML = \`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Wanex</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 24px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #f6f5f1; color: #1a1a18; }
  @media (prefers-color-scheme: dark) { body { background: #141413; color: #ecebe7; } }
  main { max-width: 340px; text-align: center; }
  h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
  p { margin: 0 0 20px; font-size: 14px; line-height: 1.5; opacity: 0.72; }
  button { height: 40px; padding: 0 20px; border: 0; border-radius: 999px; font: inherit;
    font-size: 14px; font-weight: 500; background: #1a1a18; color: #f6f5f1; cursor: pointer; }
  @media (prefers-color-scheme: dark) { button { background: #ecebe7; color: #141413; } }
</style>
</head>
<body>
  <main>
    <h1>Wanex 暂时无法连接</h1>
    <p>请确认手机与电脑在同一局域网，且电脑上的 Wanex 处于运行状态。</p>
    <button type="button" onclick="location.reload()">重试</button>
  </main>
</body>
</html>\`;

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(OFFLINE_HTML, {
          status: 503,
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        }),
    ),
  );
});
`;

const pngCache = new Map<number, Uint8Array>();

export function getPwaIconPng(size: 180 | 192 | 512): Uint8Array {
  const existing = pngCache.get(size);
  if (existing !== undefined) return existing;
  const generated = renderWanexMoonPng(size);
  pngCache.set(size, generated);
  return generated;
}

function renderWanexMoonPng(size: number): Uint8Array {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = size * 0.28125;
  const rCut = size * 0.2617;
  const cutOffsetX = -size * 0.117;
  const angle = (32 * Math.PI) / 180;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);

  const bgR = 24;
  const bgG = 24;
  const bgB = 23;
  const fgR = 246;
  const fgG = 245;
  const fgB = 241;

  for (let y = 0; y < size; y += 1) {
    const rowOffset = y * (size * 4 + 1);
    raw[rowOffset] = 0; // filter type None
    for (let x = 0; x < size; x += 1) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      // Rotate into moon-local space (-32deg rendered => +32deg inverse sample).
      const rx = dx * cosA - dy * sinA;
      const ry = dx * sinA + dy * cosA;
      const distOuter = Math.hypot(rx, ry);
      const outerAlpha = clamp01(rOuter + 0.75 - distOuter);
      let fgAlpha = 0;
      if (outerAlpha > 0) {
        const distCut = Math.hypot(rx - cutOffsetX, ry);
        const litAlpha = clamp01(distCut - (rCut - 0.75));
        fgAlpha = outerAlpha * (0.16 + 0.84 * litAlpha);
      }
      const inv = 1 - fgAlpha;
      const px = rowOffset + 1 + x * 4;
      raw[px] = Math.round(bgR * inv + fgR * fgAlpha);
      raw[px + 1] = Math.round(bgG * inv + fgG * fgAlpha);
      raw[px + 2] = Math.round(bgB * inv + fgB * fgAlpha);
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = deflateSync(raw, { level: 6 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC32_TABLE[(c ^ buffer[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
