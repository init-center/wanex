import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import { expect, it } from "vite-plus/test";

it("keeps component colour, type, radius and motion values in the shared token owner", async () => {
  const source = fileURLToPath(new URL("../src/", import.meta.url));
  const violations: string[] = [];
  async function check(path: string): Promise<void> {
    const css = (await readFile(path, "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of css.matchAll(/(?:^|[;{])\s*([\w-]+)\s*:\s*([^;{}]+)/g)) {
      const [, property, value] = match;
      if (!property || !value) continue;
      const rawColour = /#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(/i.test(value);
      const rawType = /^(?:font-size|font)$/.test(property) && /\b\d*\.?\d+(?:px|rem|em|vw)\b/.test(value);
      const rawRadius = /^border(?:-[\w-]+)?-radius$/.test(property) && /\b[1-9]\d*(?:px|rem|em|%)\b/.test(value);
      const rawTime = /^(?:animation|transition)(?:-[\w-]+)?$/.test(property) && /\b(?:[1-9]\d*\.?\d*|0?\.\d+)(?:ms|s)\b/.test(value);
      if (rawColour || rawType || rawRadius || rawTime) violations.push(`${relative(source, path)}: ${property}: ${value.trim()}`);
    }
  }
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) { await visit(path); continue; }
      if (entry.name.endsWith(".css") && relative(source, path) !== "assets/tokens.css") await check(path);
    }
  }
  await visit(source);
  // Desktop surrounds reuse these tokens; the isolated xterm frame owns its fixed dark canvas.
  for (const file of ["styles.css", "workbench/styles.css"]) {
    await check(fileURLToPath(new URL(`../../../apps/desktop/src/renderer/${file}`, import.meta.url)));
  }
  expect(violations).toEqual([]);
});

it("forbids platform-native select and OS date/time/color pickers across UI and desktop renderer", async () => {
  const roots = [
    fileURLToPath(new URL("../src/ui/", import.meta.url)),
    fileURLToPath(new URL("../../../apps/desktop/src/renderer/", import.meta.url)),
  ];
  const forbidden = /<select\b|type=["'](?:datetime-local|date|time|month|week|color)["']/gu;
  const violations: string[] = [];
  async function scan(directory: string, base: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        await scan(path, base);
        continue;
      }
      if (!entry.name.endsWith(".tsx")) continue;
      const content = await readFile(path, "utf8");
      for (const match of content.matchAll(forbidden)) {
        violations.push(`${relative(base, path)}: ${match[0]}`);
      }
    }
  }
  for (const dir of roots) await scan(dir, dir);
  expect(violations).toEqual([]);
});
