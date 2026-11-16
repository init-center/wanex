import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildBrowser } from "../../../scripts/toolchain/browser-build.mjs";
import { browserLicenseNotices } from "../../../scripts/browser-license-notices.mjs";

export async function buildTerminalFrame(root, outDir) {
  const build = await buildBrowser({ root, entry: join(root, "apps/desktop/src/renderer/workbench/terminal-frame.ts"), outDir, fileName: "terminal.js", format: "es" });
  return { modules: build.modules, script: await readFile(join(outDir, "terminal.js"), "utf8") + "\n" + await browserLicenseNotices(build.modules, root), stylesheet: await readFile(join(outDir, "terminal.css"), "utf8") };
}
