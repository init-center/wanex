#!/usr/bin/env node
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBrowser } from "../../../scripts/toolchain/browser-build.mjs";
import { createCssModuleTypes } from "../../../scripts/toolchain/css-modules.mjs";
import { browserLicenseNotices } from "../../../scripts/browser-license-notices.mjs";
import { writeAssistantAvatars } from "./assistant-avatars.mjs";
import { writeMotionTokens } from "./motion-tokens.mjs";

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const workspaceRoot = dirname(dirname(packageRoot));
const targetAssetsDir = join(workspaceRoot, "target/browser-assets/assistant-ui");
const check = process.argv.includes("--check");
const output = await mkdtemp(join(tmpdir(), "wanex-browser-build-"));
try {
  await writeMotionTokens({ check });
  await writeAssistantAvatars({ check });
  const providerMarkLicense = await readFile(
    join(packageRoot, "src/assets/provider-marks/LICENSE"),
    "utf8",
  );
  const cssTypes = createCssModuleTypes({ check });
  const browser = await buildBrowser({
    root: packageRoot,
    entry: join(packageRoot, "src/client/browser-entry.tsx"),
    outDir: output,
    cssModules: { getJSON: cssTypes.getJSON },
    banner: `/*! Bundled provider marks: LobeHub lobe-icons v6.0.0\n${providerMarkLicense.trim()}\n*/`,
  });
  await cssTypes.finish(join(packageRoot, "src"));
  const diagram = await buildBrowser({
    root: packageRoot,
    entry: join(packageRoot, "src/client/diagram-entry.ts"),
    outDir: output,
    fileName: "diagram.js",
    format: "es",
  });
  const treeQr = await buildBrowser({
    root: packageRoot,
    entry: join(packageRoot, "src/client/tree-qr-entry.ts"),
    outDir: output,
    fileName: "tree-qr.js",
    format: "es",
  });
  const appJs =
    browser.output.find((file) => file.fileName === "app.js").text +
    "\n" +
    (await browserLicenseNotices(browser.modules, packageRoot));
  const appCss = browser.output.find((file) => file.fileName === "app.css").text;
  const diagramJs =
    (await browserLicenseNotices(diagram.modules, packageRoot)) +
    diagram.output.find((file) => file.fileName === "diagram.js").text;
  const treeQrJs =
    (await browserLicenseNotices(treeQr.modules, packageRoot)) +
    treeQr.output.find((file) => file.fileName === "tree-qr.js").text;
  if (appJs.length === 0 || appCss.length === 0 || diagramJs.length === 0 || treeQrJs.length === 0) {
    throw new Error("Assistant UI browser build produced an empty asset");
  }
  // Write atomically into the gitignored target/ build directory so consumers
  // never require multi-megabyte generated blobs committed in git.
  await mkdir(targetAssetsDir, { recursive: true });
  const files = [
    ["app.js", appJs],
    ["app.css", appCss],
    ["diagram.js", diagramJs],
    ["tree-qr.js", treeQrJs],
  ];
  await Promise.all(
    files.map(async ([fileName, content]) => {
      const dest = join(targetAssetsDir, fileName);
      const staged = `${dest}.${process.pid}.${Date.now()}.stage`;
      await writeFile(staged, content, "utf8");
      await rename(staged, dest);
    }),
  );
} finally {
  await rm(output, { recursive: true, force: true });
}
