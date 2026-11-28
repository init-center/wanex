import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runProcessStep } from "./process-step.mjs";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const assetsDir = join(rootDir, "target/browser-assets/assistant-ui");
const REQUIRED_ASSETS = ["app.js", "app.css", "diagram.js", "tree-qr.js"];

export function hasBuiltBrowserAssets() {
  return REQUIRED_ASSETS.every((file) => existsSync(join(assetsDir, file)));
}

export async function ensureBrowserAssetsBuilt(options = {}) {
  if (hasBuiltBrowserAssets()) return;
  await runProcessStep(
    {
      name: "Assistant UI browser assets",
      command: process.execPath,
      args: [join(rootDir, "packages/assistant-ui/scripts/build-browser.mjs")],
    },
    { cwd: rootDir, ...(options.env === undefined ? {} : { env: options.env }) },
  );
}
