#!/usr/bin/env node
import { buildTerminalFrame } from "./terminal-frame.mjs";
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { buildNode } from "../../../scripts/toolchain/node-build.mjs";
import { runProcessStep } from "../../../scripts/process-step.mjs";
import { writeMotionTokens } from "../../../packages/assistant-ui/scripts/motion-tokens.mjs";
import { createDesktopStartPlan } from "./start.mjs";
import { reportDesktopStartupError } from "./electron-runtime.mjs";
import { createWanexSourceResolver, stageDesktopCredentialArtifact, workspaceRoot } from "./build.mjs";
import { createDevelopmentLoop } from "./development-loop.mjs";
import { assertDesktopAcceptanceShutdown } from "./acceptance/evidence.mjs";

export async function startDesktopDevelopment({ root = workspaceRoot, env = process.env, log = console.log } = {}) {
  const plan = createDesktopStartPlan({ workspaceRoot: root, env });
  const base = join(root, "target/development/desktop");
  await mkdir(base, { recursive: true });
  const work = await mkdtemp(join(base, "run-"));
  const watchers = new Map();
  let files = new Set(), generation = 0, timer, finished, finish;
  const done = new Promise(resolve => { finish = resolve; });
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { void loop.rebuild().catch(error => { finished = error; finish(); }); }, 100);
  };
  function watchInputs(inputs) {
    const next = new Set(inputs.filter(path => !path.includes("\0")).map(path => resolve(root, path)));
    for (const path of ["package.json", "tsconfig.base.json", "scripts/toolchain/renderer-dev.mjs", "scripts/toolchain/css-modules.mjs"]) next.add(join(root, path));
    for (const path of [...next]) {
      const packageDir = path.slice(root.length + 1).match(/^(?:apps|packages)\/[^/]+/);
      if (packageDir) next.add(join(root, packageDir[0], "package.json"));
    }
    files = next;
    const directories = new Set([...next].map(dirname));
    for (const [directory, watcher] of watchers) if (!directories.has(directory)) { watcher.close(); watchers.delete(directory); }
    for (const directory of directories) if (!watchers.has(directory)) {
      const watcher = watch(directory, (_event, name) => {
        if (!name || files.has(join(directory, String(name))) || /\.(?:ts|tsx|mjs|json)$/.test(String(name)) && !String(name).endsWith(".d.css.ts")) schedule();
      });
      watcher.on("error", error => { finished = error; finish(); });
      watchers.set(directory, watcher);
    }
  }
  const loop = createDevelopmentLoop({
    onError(error) { console.error("[desktop-dev] Build failed; fix the source to retry.", error); },
    onClose(error) { finished = error; finish(); },
    async build() {
      await writeMotionTokens();
      const outDir = join(work, `generation-${++generation}`);
      await mkdir(outDir);
      try {
        const graph = await buildDesktopDevelopment({ root, outDir, onInput(path) {
          // Admit resolved local inputs before parsing, so fixing a syntax error
          // in a newly imported directory can recover a failed build as well.
          if (path.startsWith(`${root}/`) && !path.includes("node_modules") && !files.has(path)) watchInputs([...files, path]);
        } });
        watchInputs(graph.modules);
        log(`[desktop-dev] Built generation ${generation}`);
        return { outDir, close: () => rm(outDir, { recursive: true, force: true }) };
      } catch (error) { await rm(outDir, { recursive: true, force: true }); throw error; }
    },
    async launch(artifact) {
      const childEnv = { ...plan.desktop.env, NODE_ENV: "development",
        ...(env.WANEX_DESKTOP_ACCEPTANCE_MODE !== undefined && env.WANEX_DESKTOP_DEV_USER_DATA ? {
          WANEX_DESKTOP_PROOF_USER_DATA: env.WANEX_DESKTOP_DEV_USER_DATA,
          WANEX_DESKTOP_ACCEPTANCE_MODE: env.WANEX_DESKTOP_ACCEPTANCE_MODE ?? "background",
          WANEX_DESKTOP_ACCEPTANCE_SUITE: "integration",
        } : {}),
      };
      delete childEnv.ELECTRON_RUN_AS_NODE;
      const args = [...(env.WANEX_DESKTOP_DEV_INSPECT === "1" ? ["--remote-debugging-port=0"] : []), artifact.outDir];
      const child = spawn(plan.desktop.command, args, { cwd: root, env: childEnv, stdio: "inherit", windowsHide: true });
      log(`[desktop-dev] Launched Electron ${child.pid}`);
      const exited = new Promise((resolve, reject) => { child.once("exit", (code, signal) => resolve({ code, signal })); child.once("error", reject); });
      // Install a handler immediately, including when launch itself fails.
      void exited.catch(error => { finished = error; finish(); });
      let stopping;
      return { exited, close() { return stopping ??= (async () => {
        await stopChild(child, exited);
        if (childEnv.WANEX_DESKTOP_ACCEPTANCE_MODE !== undefined) {
          await assertDesktopAcceptanceShutdown(childEnv.WANEX_DESKTOP_PROOF_USER_DATA, child.pid, {
            suite: childEnv.WANEX_DESKTOP_ACCEPTANCE_SUITE,
            interactive: childEnv.WANEX_DESKTOP_ACCEPTANCE_MODE === "interactive",
          });
        }
      })(); } };
    },
  });
  const stop = () => { finish(); void loop.close().catch(error => { finished = error; }); };
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  try {
    const desktopSource = join(root, "apps/desktop/src");
    watchInputs((await readdir(desktopSource, { recursive: true })).filter(path => /\.(?:ts|tsx)$/.test(path)).map(path => join(desktopSource, path)));
    await runProcessStep(plan.serviceBuild, { cwd: root });
    await stageDesktopCredentialArtifact();
    await loop.rebuild();
    await done;
    if (finished) throw finished;
  } finally {
    clearTimeout(timer);
    for (const watcher of watchers.values()) watcher.close();
    process.off("SIGINT", stop); process.off("SIGTERM", stop);
    try { await loop.close(); } finally { await rm(work, { recursive: true, force: true }); }
  }
}

export async function buildDesktopDevelopment({ root, outDir, onInput = () => {} }) {
  const { ensureBrowserAssetsBuilt } = await import("../../../scripts/ensure-browser-assets.mjs");
  await ensureBrowserAssetsBuilt();
  const diagramScript = await readFile(join(root, "target/browser-assets/assistant-ui/diagram.js"), "utf8");
  const treeQrScript = await readFile(join(root, "target/browser-assets/assistant-ui/tree-qr.js"), "utf8");
  const { modules: terminalModules, ...terminalFrame } = await buildTerminalFrame(root, join(outDir, "terminal-frame"));
  await rm(join(outDir, "terminal-frame"), { recursive: true, force: true });
  const replacement = "\0wanex-desktop-development";
  const renderer = "\0wanex-desktop-development-assets";
  const plugin = {
    name: "wanex-desktop-development",
    resolveId(source, importer) {
      if (importer?.replaceAll("\\", "/").endsWith("/apps/desktop/src/main.ts") && source === "./development.js") return replacement;
      if (source === "./renderer-assets.js") return renderer;
    },
    load(id) {
      if (id === replacement) return `import {createDesktopDevelopment} from ${JSON.stringify(join(root, "apps/desktop/src/development-runtime.ts"))}; export const desktopDevelopment = createDesktopDevelopment(${JSON.stringify(root)}, {userDataPath:process.env.WANEX_DESKTOP_DEV_USER_DATA,port:process.env.WANEX_DESKTOP_DEV_PORT});`;
      if (id === renderer) return `export const desktopRendererAssets = {clientScript:'/* Vite development */',stylesheet:'/* Vite development */',diagramScript:${JSON.stringify(diagramScript)},treeQrScript:${JSON.stringify(treeQrScript)},terminalFrame:${JSON.stringify(terminalFrame)}};`;
      if (isAbsolute(id)) onInput(id);
    },
  };
  const main = await buildNode({ cwd: root, entry: { main: join(root, "apps/desktop/src/main.ts") }, outDir, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"], environment: "development", plugins: [plugin, await createWanexSourceResolver()] });
  const preload = await buildNode({ cwd: root, entry: { preload: join(root, "apps/desktop/src/preload.ts") }, outDir, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"], environment: "development", plugins: [plugin] });
  await writeFile(join(outDir, "package.json"), JSON.stringify({ name: "wanex-desktop-development", private: true, main: "main.cjs" }));
  return { modules: [...new Set([...main.modules, ...preload.modules, ...terminalModules])].filter(path => /^(?:apps|packages|scripts)\//.test(path) && !isAbsolute(path)) };
}

async function stopChild(child, exited) {
  if (child.exitCode !== null || child.signalCode !== null) { await exited; return; }
  child.kill("SIGTERM");
  let timeout;
  try {
    await Promise.race([exited, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Electron did not shut down within 10 seconds")), 10000); })]);
  } catch (error) {
    child.kill("SIGKILL");
    await exited;
    throw error;
  } finally { clearTimeout(timeout); }
}

if (import.meta.main) {
  try {
    if (process.argv.slice(2).filter(arg => arg !== "--").length) throw new Error("Desktop development takes no arguments; use WANEX_DESKTOP_DEV_PORT to select a port");
    await startDesktopDevelopment();
  } catch (error) {
    reportDesktopStartupError(error);
  }
}
