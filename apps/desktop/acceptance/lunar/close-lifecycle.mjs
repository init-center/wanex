import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";
const out = resolve(process.argv[2] ?? "target/1998-desktop-close/electron");
await mkdir(out, { recursive: true });
await buildNode({
  entry: { main: "apps/desktop/acceptance/lunar/close-lifecycle-main.ts" },
  outDir: out,
  format: "cjs",
  entryFileNames: "[name].cjs",
  external: ["electron"],
});
const run = await mkdtemp(join(tmpdir(), "wanex-close-acceptance-"));
const env = { ...process.env, HOME: run, WANEX_CLOSE_ACCEPTANCE: run };
delete env.ELECTRON_RUN_AS_NODE;
let output = "",
  errors = "";
try {
  await new Promise((done, reject) => {
    const child = spawn(resolveWorkspaceElectronExecutable(), [join(out, "main.cjs")], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Hidden close acceptance timed out"));
    }, 30000);
    child.stdout.on("data", (data) => {
      output += data;
    });
    child.stderr.on("data", (data) => {
      errors += data;
    });
    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timeout);
      code === 0 ? done() : reject(new Error(`Hidden Electron exited ${code}: ${errors}`));
    });
  });
  const evidence = JSON.parse(output.trim());
  await writeFile(join(out, "evidence.json"), JSON.stringify(evidence, null, 2));
  console.log(output.trim());
} finally {
  await writeFile(join(out, "stderr.log"), errors);
  await rm(run, { recursive: true, force: true });
}
