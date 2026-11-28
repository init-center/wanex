import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  NativeExecutionEnvironment,
  NativeChildSupervisor,
} from "../src/execution/index.js";
import {
  parseWindowsNodeCmdShim,
  resolveWindowsExecutableForSpawn,
} from "../src/execution/executable-resolution.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "wanex-exec-resolve-"));
  tempDirs.push(dir);
  return dir;
}

describe("Phase 2116: cross-platform executable resolution and Windows PTY parity", () => {
  it("reports PTY support on Windows when backed by a terminal-capable child supervisor", async () => {
    const env = new NativeExecutionEnvironment({
      environmentId: "win32_pty_parity",
      platform: "win32",
      managedProcess: true,
      strategy: {
        kind: "supervised",
        childSupervisor: new NativeChildSupervisor({ serviceBin: "/fake/wanex-system-service.exe" }),
      },
    });
    expect(env.capabilities.pty.supported).toBe(true);
    await env.close();
  });

  it("unwraps standard npm/pnpm cmd-shim wrappers to node.exe without cmd.exe", () => {
    const pnpmShim = [
      "@ECHO off",
      "GOTO start",
      ":find_dp0",
      "SET dp0=%~dp0",
      "EXIT /b",
      ":start",
      "SETLOCAL",
      "CALL :find_dp0",
      'IF EXIST "%dp0%\\node.exe" (',
      '  SET "_prog=%dp0%\\node.exe"',
      ") ELSE (",
      '  SET "_prog=node"',
      ")",
      '"%_prog%"  "%dp0%\\..\\vitest\\vitest.mjs" %*',
    ].join("\r\n");

    expect(parseWindowsNodeCmdShim(pnpmShim, "C:\\repo\\node_modules\\.bin")).toEqual({
      nodeHint: "C:\\repo\\node_modules\\.bin\\node.exe",
      scriptPath: "C:\\repo\\node_modules\\vitest\\vitest.mjs",
    });

    const npmShim = [
      "@ECHO OFF",
      'SET "NODE_EXE=%~dp0\\node.exe"',
      'SET "NPM_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npm-cli.js"',
      '"%NODE_EXE%" "%NPM_CLI_JS%" %*',
    ].join("\r\n");

    expect(parseWindowsNodeCmdShim(npmShim, "C:\\Program Files\\nodejs")).toEqual({
      nodeHint: "C:\\Program Files\\nodejs\\node.exe",
      scriptPath: "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js",
    });
  });

  it("rejects arbitrary or shell-injection batch scripts instead of spawning cmd.exe", () => {
    expect(
      parseWindowsNodeCmdShim("@echo off\r\ndel /f /q C:\\important.txt\r\n", "C:\\bin"),
    ).toBeNull();
    expect(
      parseWindowsNodeCmdShim('"%_prog%" "%dp0%\\cli.js & calc.exe" %*', "C:\\bin"),
    ).toBeNull();
    expect(
      parseWindowsNodeCmdShim('"%_prog%" "%dp0%\\script.bat" %*', "C:\\bin"),
    ).toBeNull();
  });

  it("resolves .exe directly and unwraps local .cmd shims on Windows while leaving POSIX unchanged", async () => {
    const dir = await makeTempDir();
    const binDir = join(dir, "bin");
    const pkgDir = join(dir, "node_modules", "vitest");
    await mkdir(binDir, { recursive: true });
    await mkdir(pkgDir, { recursive: true });
    const fakeNode = join(binDir, "node.exe");
    const fakeExe = join(binDir, "rg.exe");
    const fakeScript = join(pkgDir, "vitest.mjs");
    await writeFile(fakeNode, "fake-node", "utf8");
    await writeFile(fakeExe, "fake-rg", "utf8");
    await writeFile(fakeScript, "console.log('ok')\n", "utf8");
    await writeFile(
      join(binDir, "vitest.cmd"),
      `@ECHO off\r\n"%~dp0\\node.exe" "%~dp0\\..\\node_modules\\vitest\\vitest.mjs" %*\r\n`,
      "utf8",
    );

    const posixResult = await resolveWindowsExecutableForSpawn({
      program: "vitest",
      args: ["run"],
      cwd: dir,
      environment: { PATH: binDir },
      platform: "darwin",
    });
    expect(posixResult).toEqual({ program: "vitest", args: ["run"] });

    const exeResult = await resolveWindowsExecutableForSpawn({
      program: "rg",
      args: ["--version"],
      cwd: dir,
      environment: { PATH: binDir, PATHEXT: ".EXE;.CMD" },
      platform: "win32",
    });
    expect(exeResult).toEqual({ program: fakeExe, args: ["--version"] });

    const shimResult = await resolveWindowsExecutableForSpawn({
      program: "vitest",
      args: ["run", "a.test.ts"],
      cwd: dir,
      environment: { PATH: binDir, PATHEXT: ".EXE;.CMD" },
      platform: "win32",
    });
    expect(shimResult.program).toBe(fakeNode);
    expect(shimResult.args[0]?.replaceAll("\\", "/")).toBe(fakeScript.replaceAll("\\", "/"));
    expect(shimResult.args.slice(1)).toEqual(["run", "a.test.ts"]);
  });

  it("parses real cmd-shim endLocal prefix, npm.cmd FOR/IF blocks, dotted executable names, and blocks non-binary PATHEXT scripts", async () => {
    const realCmdShim = [
      "@ECHO off",
      "GOTO start",
      ":find_dp0",
      "SET dp0=%~dp0",
      "EXIT /b",
      ":start",
      "SETLOCAL",
      "CALL :find_dp0",
      'IF EXIST "%dp0%\\node.exe" (',
      '  SET "_prog=%dp0%\\node.exe"',
      ") ELSE (",
      '  SET "_prog=node"',
      ")",
      'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\..\\eslint\\bin\\eslint.js" %*',
    ].join("\r\n");
    expect(parseWindowsNodeCmdShim(realCmdShim, "C:\\repo\\node_modules\\.bin")).toEqual({
      nodeHint: "C:\\repo\\node_modules\\.bin\\node.exe",
      scriptPath: "C:\\repo\\node_modules\\eslint\\bin\\eslint.js",
    });

    const realNpmCmd = [
      "@ECHO OFF",
      "SETLOCAL",
      'SET "NODE_EXE=%~dp0\\node.exe"',
      'IF NOT EXIST "%NODE_EXE%" (',
      '  SET "NODE_EXE=node"',
      ")",
      'SET "NPM_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npm-cli.js"',
      'FOR /F "delims=" %%F IN (\'CALL "%NODE_EXE%" "%NPM_CLI_JS%" prefix -g\') DO (',
      '  SET "NPM_PREFIX_NPM_CLI_JS=%%F\\node_modules\\npm\\bin\\npm-cli.js"',
      ")",
      'IF EXIST "%NPM_PREFIX_NPM_CLI_JS%" (',
      '  SET "NPM_CLI_JS=%NPM_PREFIX_NPM_CLI_JS%"',
      ")",
      '"%NODE_EXE%" "%NPM_CLI_JS%" %*',
    ].join("\r\n");
    expect(parseWindowsNodeCmdShim(realNpmCmd, "C:\\Program Files\\nodejs")).toEqual({
      nodeHint: "C:\\Program Files\\nodejs\\node.exe",
      scriptPath: "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js",
    });

    const dir = await makeTempDir();
    const binDir = join(dir, "bin");
    await mkdir(binDir, { recursive: true });
    const fakePython = join(binDir, "python3.12.exe");
    const fakePs1 = join(binDir, "tool.ps1");
    await writeFile(fakePython, "fake-python", "utf8");
    await writeFile(fakePs1, "Write-Host hi\n", "utf8");

    const dottedResult = await resolveWindowsExecutableForSpawn({
      program: "python3.12",
      args: ["--version"],
      cwd: dir,
      environment: { PATH: binDir, PATHEXT: ".EXE;.CMD" },
      platform: "win32",
    });
    expect(dottedResult).toEqual({ program: fakePython, args: ["--version"] });

    // Non-binary PATHEXT entries (.PS1/.JS) must never be passed directly as CreateProcess targets.
    const ps1Result = await resolveWindowsExecutableForSpawn({
      program: "tool",
      args: [],
      cwd: dir,
      environment: { PATH: binDir, PATHEXT: ".PS1;.EXE" },
      platform: "win32",
    });
    expect(ps1Result).toEqual({ program: "tool", args: [] });
  });
});
