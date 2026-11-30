import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { workspaceRoot } from "../scripts/build.mjs";
import { reportDesktopStartupError, resolveWorkspaceElectronExecutable } from "../scripts/electron-runtime.mjs";

const exec = promisify(execFile);
const temporaryDirectories = [];

afterEach(() => {
  for (const root of temporaryDirectories.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "wanex-electron-runtime-")));
  temporaryDirectories.push(root);
  const packageRoot = join(root, "node_modules/electron");
  mkdirSync(packageRoot, { recursive: true });
  writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ name: "electron", version: "45.5.0", main: "index.js" }));
  const entryMarker = join(root, "entry-loaded");
  writeFileSync(join(packageRoot, "index.js"), `require('node:fs').writeFileSync(${JSON.stringify(entryMarker)}, 'loaded'); throw new Error('unexpected download');`);
  const require = createRequire(join(root, "consumer.cjs"));
  return {
    root, packageRoot, entryMarker,
    options: { env: {}, platform: "linux", arch: "x64", resolvePackage: () => require.resolve("electron/package.json") },
  };
}

function executable(path) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "fixture binary");
  chmodSync(path, 0o755);
  return path;
}

describe("Desktop Electron startup diagnostics", () => {
  it("resolves the installed runtime without loading Electron's download-on-load entry", () => {
    const f = fixture();
    writeFileSync(join(f.packageRoot, "path.txt"), "electron\n");
    const binary = executable(join(f.packageRoot, "dist/electron"));
    expect(resolveWorkspaceElectronExecutable(f.options)).toBe(binary);
    expect(existsSync(f.entryMarker)).toBe(false);
  });

  it.each(["missing metadata", "empty metadata", "missing binary", "binary is a directory"])("explains incomplete runtime files: %s", state => {
    const f = fixture();
    if (state !== "missing metadata") writeFileSync(join(f.packageRoot, "path.txt"), state === "empty metadata" ? "\n" : "electron");
    if (state === "binary is a directory") mkdirSync(join(f.packageRoot, "dist/electron"), { recursive: true });
    expect(() => resolveWorkspaceElectronExecutable(f.options)).toThrow(/Electron 45\.5\.0 \(linux-x64\) runtime files are missing or incomplete/);
    expect(() => resolveWorkspaceElectronExecutable(f.options)).toThrow("pnpm --filter @wanex/desktop exec install-electron --no");
    expect(() => resolveWorkspaceElectronExecutable(f.options)).toThrow("ELECTRON_GET_USE_PROXY=1");
    expect(existsSync(f.entryMarker)).toBe(false);
  });

  it("distinguishes a missing npm dependency from missing runtime files", () => {
    const resolvePackage = () => { throw Object.assign(new Error("not installed"), { code: "MODULE_NOT_FOUND" }); };
    expect(() => resolveWorkspaceElectronExecutable({ resolvePackage })).toThrow("Electron dependency is missing");
    expect(() => resolveWorkspaceElectronExecutable({ resolvePackage })).toThrow("pnpm install --frozen-lockfile");
  });

  it.each([true, false])("honors the explicit runtime directory with path metadata %s", metadata => {
    const f = fixture();
    const relativePath = metadata ? "Electron.app/Contents/MacOS/Electron" : "electron";
    if (metadata) writeFileSync(join(f.packageRoot, "path.txt"), relativePath);
    const override = join(f.root, "custom-runtime");
    const binary = executable(join(override, relativePath));
    expect(resolveWorkspaceElectronExecutable({ ...f.options, env: { ELECTRON_OVERRIDE_DIST_PATH: override } })).toBe(binary);
  });

  it("does not silently fall back when an explicit runtime directory is invalid", () => {
    const f = fixture();
    writeFileSync(join(f.packageRoot, "path.txt"), "electron");
    executable(join(f.packageRoot, "dist/electron"));
    expect(() => resolveWorkspaceElectronExecutable({ ...f.options, env: { ELECTRON_OVERRIDE_DIST_PATH: join(f.root, "missing") } })).toThrow("Correct or unset ELECTRON_OVERRIDE_DIST_PATH");
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("reports execution permissions separately from missing runtime files", () => {
    const f = fixture();
    writeFileSync(join(f.packageRoot, "path.txt"), "electron");
    const binary = executable(join(f.packageRoot, "dist/electron"));
    chmodSync(binary, 0o644);
    expect(() => resolveWorkspaceElectronExecutable(f.options)).toThrow("cannot be accessed or executed");
    expect(() => resolveWorkspaceElectronExecutable(f.options)).toThrow(binary);
  });

  it("retains the original diagnostic for unexpected resolver failures", () => {
    const original = new Error("unexpected resolver failure");
    expect(() => resolveWorkspaceElectronExecutable({ resolvePackage: () => { throw original; } })).toThrow(original);
  });

  it("prints recovery guidance for setup failures and preserves unexpected error stacks", () => {
    const f = fixture();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const previousExitCode = process.exitCode;
    try {
      try { resolveWorkspaceElectronExecutable(f.options); } catch (error) { reportDesktopStartupError(error); }
      expect(logged).toHaveBeenCalledWith(expect.stringContaining("runtime files are missing or incomplete"));
      expect(logged.mock.calls[0][0]).not.toContain("at resolveWorkspaceElectronExecutable");
      const unexpected = new Error("unexpected failure");
      reportDesktopStartupError(unexpected);
      expect(logged).toHaveBeenLastCalledWith(unexpected);
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = previousExitCode;
    }
  });

  it.each(["start.mjs", "dev.mjs"])("exits cleanly from the real %s entry before launching Electron", async script => {
    const f = fixture();
    const result = await exec(process.execPath, [join(workspaceRoot, "apps/desktop/scripts", script)], {
      cwd: workspaceRoot,
      env: { ...process.env, ELECTRON_OVERRIDE_DIST_PATH: join(f.root, "missing") },
      timeout: 10_000,
    }).then(() => { throw new Error("invalid runtime unexpectedly started"); }, error => error);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Correct or unset ELECTRON_OVERRIDE_DIST_PATH");
    expect(result.stderr).not.toMatch(/Downloading Electron|fetch failed|\n\s+at |node:internal/);
  });
});
