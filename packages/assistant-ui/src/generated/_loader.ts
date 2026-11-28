import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const GENERATED_DIR = dirname(fileURLToPath(import.meta.url));
const TARGET_ASSETS_DIR = resolve(GENERATED_DIR, "../../../../target/browser-assets/assistant-ui");
const cache = new Map<string, string>();

/**
 * Loads built `@wanex/assistant-ui` browser assets from the gitignored workspace
 * build directory (`target/browser-assets/assistant-ui/`), eliminating 8.15 MiB
 * of committed generated JS/CSS string literals from source control.
 */
export function loadBrowserAsset(fileName: "app.js" | "app.css" | "diagram.js" | "tree-qr.js"): string {
  const cached = cache.get(fileName);
  if (cached !== undefined) return cached;
  const assetPath = resolve(TARGET_ASSETS_DIR, fileName);
  if (!existsSync(assetPath)) {
    throw new Error(
      `Assistant UI browser asset "${fileName}" has not been built at ${assetPath}; run pnpm --filter @wanex/assistant-ui build:browser`,
    );
  }
  const content = readFileSync(assetPath, "utf8");
  cache.set(fileName, content);
  return content;
}
