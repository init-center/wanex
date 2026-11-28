import { existsSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { WebBrowserAssets } from "@wanex/assistant-host/web-host";

const SAFE_ASSET_PATH = /^\/assets\/(?:chunks\/)?[A-Za-z0-9._-]+\.(?:js|css)$/;

function resolveAssetsDir(): string {
  // Packaged Desktop main.cjs lives at `<app.asar>/main.cjs` next to `assets/`.
  return resolve(__dirname, "assets");
}

function readBundledAsset(assetPath: string): string | null {
  if (!SAFE_ASSET_PATH.test(assetPath)) return null;
  const assetsRoot = resolveAssetsDir();
  const rel = assetPath.slice("/assets/".length);
  const fullPath = resolve(assetsRoot, rel);
  if (fullPath !== assetsRoot && !fullPath.startsWith(`${assetsRoot}${sep}`)) {
    return null;
  }
  if (!existsSync(fullPath)) return null;
  return readFileSync(fullPath, "utf8");
}

function readOptionalText(assetPath: string): string {
  return readBundledAsset(assetPath) ?? "";
}

/**
 * Lazily reads built Desktop renderer assets (entry, ES code-split chunks,
 * stylesheet, diagram sandbox, and terminal frame) directly from `<app.asar>/assets`
 * on demand instead of embedding ~9 MiB of strings into `main.cjs`'s V8 heap.
 */
export const desktopRendererAssets: WebBrowserAssets = Object.freeze({
  scriptModule: true,
  get clientScript() {
    return readOptionalText("/assets/app.js");
  },
  get stylesheet() {
    return readOptionalText("/assets/app.css");
  },
  get diagramScript() {
    return readOptionalText("/assets/diagram.js");
  },
  get treeQrScript() {
    return readOptionalText("/assets/tree-qr.js");
  },
  readAsset: readBundledAsset,
  terminalFrame: Object.freeze({
    get script() {
      return readOptionalText("/assets/terminal.js");
    },
    get stylesheet() {
      return readOptionalText("/assets/terminal.css");
    },
  }),
});
