import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vite-plus/test";
import { buildBrowser } from "./browser-build.mjs";
import { createCssModuleTypes, developmentCssModuleTypes } from "./css-modules.mjs";

const require = createRequire(import.meta.url);
const tscCli = join(dirname(require.resolve("typescript/package.json")), "bin/tsc");

test("Vite owns exact local exports, build checks and development updates", async () => {
  const root = await mkdtemp(join(tmpdir(), "wanex-css-types-"));
  try {
    await writeFile(join(root, "base.module.css"), '.button { color: red }');
    await writeFile(join(root, "component.module.css"), '.panel:hover { color: blue }\n@media (min-width: 10px) { .selected { color: green } }\n:global(.foreign) { color: red }\n:local(.escaped\\:name) { color: blue }');
    await writeFile(join(root, "entry.ts"), 'import styles from "./component.module.css"; import base from "./base.module.css"; console.log(styles.panel, styles.selected, base.button);');
    const build = async check => {
      const types = createCssModuleTypes({ check });
      const exports = new Map();
      await buildBrowser({ root, entry: join(root, "entry.ts"), outDir: join(root, "out"), cssModules: { getJSON(path, value) { exports.set(path, value); types.getJSON(path, value); } } });
      await types.finish(root);
      return exports;
    };
    const exports = await build(false);
    const [base] = [...exports].filter(([path]) => path.endsWith("base.module.css")).map(([, value]) => value);
    expect(await readFile(join(root, "out/app.css"), "utf8")).toContain(`.${base.button}`);
    expect(await readFile(join(root, "component.module.d.css.ts"), "utf8")).toContain('readonly "panel": string');
    expect(await readFile(join(root, "component.module.d.css.ts"), "utf8")).not.toContain('readonly "foreign"');
    expect(await readFile(join(root, "component.module.d.css.ts"), "utf8")).toContain('readonly "escaped:name": string');
    await build(true);
    await writeFile(join(root, "consumer.ts"), 'import styles from "./component.module.css"; console.log(styles.panel, styles.typo);');
    await writeFile(join(root, "tsconfig.json"), JSON.stringify({
      compilerOptions: {
        module: "NodeNext",
        moduleResolution: "NodeNext",
        allowArbitraryExtensions: true,
        noEmit: true,
        strict: true,
        skipLibCheck: true,
      },
      files: ["consumer.ts"],
    }));
    const typecheck = spawnSync(process.execPath, [tscCli, "-p", join(root, "tsconfig.json"), "--pretty", "false"], {
      cwd: root,
      encoding: "utf8",
    });
    const output = `${typecheck.stdout ?? ""}\n${typecheck.stderr ?? ""}`;
    const errorCodes = [...output.matchAll(/consumer\.ts\(\d+,\d+\): error TS(\d+):/g)].map(match => Number(match[1]));
    expect(typecheck.status).not.toBe(0);
    expect(errorCodes).toEqual([2339]);
    await writeFile(join(root, "component.module.css"), '.panel { color: blue }\n.updated { color: green }');
    await expect(build(true)).rejects.toThrow("CSS Module declarations are stale");
    await build(false);
    await writeFile(join(root, "orphan.module.d.css.ts"), 'export default {};');
    await expect(build(true)).rejects.toThrow("Orphan CSS declaration");
    await build(false);
    await expect(readFile(join(root, "orphan.module.d.css.ts"))).rejects.toThrow();
    await developmentCssModuleTypes().getJSON(join(root, "component.module.css"), { panel: "hashed", live: "hashed-live" });
    expect(await readFile(join(root, "component.module.d.css.ts"), "utf8")).toContain('readonly "live": string');
    await expect(build(true)).rejects.toThrow("CSS Module declarations are stale");
  } finally { await rm(root, { recursive: true, force: true }); }
});
