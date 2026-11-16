import { isBuiltin } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vite-plus/test";
import { buildBrowser } from "./browser-build.mjs";

it("keeps the complete desktop renderer import graph free of Node modules before tree shaking", async () => {
  const root = fileURLToPath(new URL("../../apps/desktop", import.meta.url));
  const outDir = await mkdtemp(join(tmpdir(), "wanex-renderer-boundary-"));
  try {
    const graph = await buildBrowser({
      root,
      entry: join(root, "src/renderer/entry.tsx"),
      outDir,
      write: false,
      plugins: [{
        name: "wanex-test-browser-boundary",
        enforce: "pre",
        resolveId(source, importer) {
          if (isBuiltin(source)) throw new Error(`Renderer imports Node module ${source} from ${importer}`);
        },
      }],
    });
    expect(graph.output.some(file => file.fileName === "app.js" && file.text.length > 0)).toBe(true);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}, 30_000);
