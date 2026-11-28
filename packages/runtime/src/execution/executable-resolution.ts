import { constants } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, resolve, win32 } from "node:path";

const MAX_SHIM_BYTES = 16 * 1024;
const WINDOWS_DEFAULT_PATHEXT = [".EXE", ".COM", ".CMD", ".BAT"] as const;
const WINDOWS_DIRECT_BINARY_EXTENSIONS = new Set([".exe", ".com"]);
const NODE_SCRIPT_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);

export interface ResolvedExecutableSpawn {
  readonly program: string;
  readonly args: readonly string[];
}

/**
 * Extracts a safe Node.js entrypoint from standard Windows npm/pnpm/yarn/corepack `.cmd` shims
 * so structured execution invokes `node.exe <script>` directly via `CreateProcessW` with zero
 * `cmd.exe` shell parsing or metacharacter injection risk.
 */
export function parseWindowsNodeCmdShim(
  content: string,
  shimDir: string,
): { readonly nodeHint?: string; readonly scriptPath: string } | null {
  if (content.length === 0 || content.length > MAX_SHIM_BYTES) return null;

  const vars = new Map<string, string>();
  const normalizedShimDir = shimDir.replace(/[\\/]+$/u, "");

  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (
      line.length === 0 ||
      line.startsWith("@echo") ||
      line.startsWith("::") ||
      /^REM\b/iu.test(line)
    ) {
      continue;
    }
    // Skip dynamic FOR/IF blocks (such as npm.cmd's `FOR /F ... DO (SET "NPM_PREFIX_NPM_CLI_JS=%%F\...")`)
    // so static shim defaults (e.g. `SET "NPM_CLI_JS=%~dp0\node_modules\npm\bin\npm-cli.js"`) are not
    // overwritten by runtime-only batch loop variables.
    if (/^(?:FOR|IF)\b/iu.test(line)) {
      continue;
    }
    const setMatch = /^SET\s+"?([A-Za-z_][A-Za-z0-9_]*)=(.*?)"?$/iu.exec(line);
    if (setMatch !== null) {
      const name = setMatch[1]!.toUpperCase();
      const rawValue = setMatch[2]!.trim().replace(/^"|"$/gu, "");
      if (rawValue.includes("%%")) continue;
      const expanded = expandShimVariables(rawValue, normalizedShimDir, vars);
      if (expanded === null) continue;
      const existing = vars.get(name);
      if (
        existing !== undefined &&
        (existing.includes("\\") || existing.includes("/")) &&
        !expanded.includes("\\") &&
        !expanded.includes("/")
      ) {
        continue;
      }
      vars.set(name, expanded);
    }
  }

  for (const rawLine of content.split(/\r?\n/u)) {
    let line = rawLine.trim();
    if (!/(?:%\*|"%\*")\s*$/u.test(line)) continue;
    // Strip standard npm/pnpm/yarn `cmd-shim` trailer prefix:
    // `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\...\cli.js" %*`
    const cmdShimPrefix = /^endLocal\s*&\s*goto\s+#_undefined_#[^&]*&\s*/iu;
    if (cmdShimPrefix.test(line)) {
      line = line.replace(cmdShimPrefix, "").trim();
    }
    const match =
      /^"?([^"\s]+(?:\s[^"]+)*?)"?\s+"([^"]+)"\s+%?\*"?$/u.exec(line) ??
      /^"([^"]+)"\s+"([^"]+)"\s+%\*$/u.exec(line);
    if (match === null) continue;
    const runnerToken = match[1]!.trim();
    const targetToken = match[2]!.trim();
    const isNodeRunner =
      /^(?:%_prog%|%NODE_EXE%|node(?:\.exe)?|.*[/\\]node\.exe)$/iu.test(runnerToken);
    if (!isNodeRunner) continue;

    const expandedTarget = expandShimVariables(targetToken, normalizedShimDir, vars);
    if (expandedTarget === null) continue;
    if (/[<>|&^%!\0\r\n]/u.test(expandedTarget)) continue;
    const ext = win32.extname(expandedTarget).toLowerCase();
    if (!NODE_SCRIPT_EXTENSIONS.has(ext)) continue;

    const scriptPath = normalizeWindowsPath(expandedTarget, normalizedShimDir);
    const expandedRunner = expandShimVariables(runnerToken, normalizedShimDir, vars);
    const nodeHint =
      expandedRunner !== null &&
      /node\.exe$/iu.test(expandedRunner) &&
      !/[<>|&^%!\0\r\n]/u.test(expandedRunner)
        ? normalizeWindowsPath(expandedRunner, normalizedShimDir)
        : undefined;
    return nodeHint === undefined ? { scriptPath } : { nodeHint, scriptPath };
  }

  return null;
}

function expandShimBaseDir(value: string, shimDir: string): string {
  return value
    .replace(/%~dp0\\?/giu, `${shimDir}\\`)
    .replace(/%dp0%\\?/giu, `${shimDir}\\`)
    .replace(/%_basedir%\\?/giu, `${shimDir}\\`);
}

function expandShimVariables(
  value: string,
  shimDir: string,
  vars: ReadonlyMap<string, string>,
): string | null {
  let current = expandShimBaseDir(value, shimDir);
  for (let pass = 0; pass < 3; pass++) {
    let replaced = false;
    current = current.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/gu, (full, name: string) => {
      const mapped = vars.get(name.toUpperCase());
      if (mapped === undefined) return full;
      replaced = true;
      return mapped;
    });
    if (!replaced) break;
  }
  if (current.includes("%")) return null;
  return current;
}

function normalizeWindowsPath(candidate: string, baseDir: string): string {
  const isPosixAbsolute = baseDir.startsWith("/") && !/^[A-Za-z]:/u.test(candidate);
  const sep = isPosixAbsolute ? "/" : "\\";
  const normalizedCandidate = isPosixAbsolute
    ? candidate.replaceAll("\\", "/")
    : candidate.replaceAll("/", "\\");
  const isWinAbs =
    /^[A-Za-z]:\\/u.test(normalizedCandidate) || normalizedCandidate.startsWith("\\\\");
  const combined =
    isWinAbs || (isPosixAbsolute && normalizedCandidate.startsWith("/"))
      ? normalizedCandidate
      : `${baseDir.replaceAll(isPosixAbsolute ? "\\" : "/", sep)}${sep}${normalizedCandidate}`;
  const prefix = isPosixAbsolute
    ? "/"
    : (/^[A-Za-z]:\\/u.exec(combined)?.[0] ?? (combined.startsWith("\\\\") ? "\\\\" : ""));
  const body = combined.slice(prefix.length);
  const parts: string[] = [];
  for (const segment of body.split(sep)) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (parts.length > 0) parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return `${prefix}${parts.join(sep)}`;
}

export async function resolveWindowsExecutableForSpawn(request: {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly platform?: NodeJS.Platform;
  readonly fallbackNodeExecutable?: string;
}): Promise<ResolvedExecutableSpawn> {
  if ((request.platform ?? process.platform) !== "win32") {
    return { program: request.program, args: request.args };
  }

  const candidate = await locateWindowsCandidate(
    request.program,
    request.cwd,
    request.environment,
  );
  if (candidate === undefined) {
    return { program: request.program, args: request.args };
  }

  const ext = win32.extname(candidate).toLowerCase();
  if (WINDOWS_DIRECT_BINARY_EXTENSIONS.has(ext)) {
    return { program: candidate, args: request.args };
  }
  if (ext !== ".cmd" && ext !== ".bat") {
    // Do not hand non-PE script files (.ps1/.vbs/.js/.wsf) directly to CreateProcessW.
    return { program: request.program, args: request.args };
  }

  let content: string;
  try {
    const info = await stat(candidate);
    if (!info.isFile() || info.size > MAX_SHIM_BYTES) {
      return { program: request.program, args: request.args };
    }
    content = await readFile(candidate, "utf8");
  } catch {
    return { program: request.program, args: request.args };
  }

  const shimDir = dirname(candidate);
  const parsed = parseWindowsNodeCmdShim(content, shimDir);
  if (parsed === null || !(await isExistingFile(parsed.scriptPath))) {
    return { program: request.program, args: request.args };
  }

  const nodeExecutable = await resolveWindowsNodeExecutable({
    shimDir,
    ...(parsed.nodeHint === undefined ? {} : { nodeHint: parsed.nodeHint }),
    environment: request.environment,
    ...(request.fallbackNodeExecutable === undefined
      ? {}
      : { fallbackNodeExecutable: request.fallbackNodeExecutable }),
  });
  if (nodeExecutable === undefined) {
    return { program: request.program, args: request.args };
  }

  return {
    program: nodeExecutable,
    args: [parsed.scriptPath, ...request.args],
  };
}

async function resolveWindowsNodeExecutable(options: {
  readonly shimDir: string;
  readonly nodeHint?: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly fallbackNodeExecutable?: string;
}): Promise<string | undefined> {
  const candidates: string[] = [];
  if (options.nodeHint !== undefined) candidates.push(options.nodeHint);
  candidates.push(join(options.shimDir, "node.exe"));
  const pathKey = Object.keys(options.environment).find(
    (key) => key.toUpperCase() === "PATH",
  );
  if (pathKey !== undefined) {
    for (const dir of splitWindowsPath(options.environment[pathKey]!)) {
      candidates.push(join(dir, "node.exe"));
    }
  }
  if (options.fallbackNodeExecutable !== undefined) {
    candidates.push(options.fallbackNodeExecutable);
  }
  for (const candidate of candidates) {
    if (await isExistingFile(candidate)) return candidate;
  }
  return undefined;
}

async function locateWindowsCandidate(
  program: string,
  cwd: string,
  environment: Readonly<Record<string, string>>,
): Promise<string | undefined> {
  const pathextKey = Object.keys(environment).find(
    (key) => key.toUpperCase() === "PATHEXT",
  );
  const rawExts =
    pathextKey !== undefined
      ? environment[pathextKey]!
          .split(";")
          .map((item) => item.trim().toUpperCase())
          .filter((item) => item.startsWith("."))
      : [...WINDOWS_DEFAULT_PATHEXT];
  // Only probe extensions CreateProcessW or our safe Node `.cmd`/`.bat` unwrapper can execute.
  const exts = [
    ...new Set(
      [...rawExts, ...WINDOWS_DEFAULT_PATHEXT].filter(
        (ext) =>
          WINDOWS_DIRECT_BINARY_EXTENSIONS.has(ext.toLowerCase()) ||
          ext === ".CMD" ||
          ext === ".BAT",
      ),
    ),
  ];
  const programExt = win32.extname(program).toUpperCase();
  const hasExplicitExt = programExt.length > 0 && exts.includes(programExt);

  if (
    program.includes("/") ||
    program.includes("\\") ||
    isAbsolute(program) ||
    win32.isAbsolute(program)
  ) {
    const base =
      isAbsolute(program) || win32.isAbsolute(program)
        ? program
        : resolve(cwd, program);
    return await probeWindowsBase(base, hasExplicitExt, exts);
  }

  const pathKey = Object.keys(environment).find(
    (key) => key.toUpperCase() === "PATH",
  );
  if (pathKey === undefined) return undefined;
  for (const dir of splitWindowsPath(environment[pathKey]!)) {
    const found = await probeWindowsBase(join(dir, program), hasExplicitExt, exts);
    if (found !== undefined) return found;
  }
  return undefined;
}

async function probeWindowsBase(
  base: string,
  hasExplicitExt: boolean,
  exts: readonly string[],
): Promise<string | undefined> {
  if (hasExplicitExt) {
    return (await isExistingFile(base)) ? base : undefined;
  }
  // Prefer direct binary executables (.exe/.com) over batch shims (.cmd/.bat) in the same directory.
  const ordered = [
    ...exts.filter((ext) => ext === ".EXE" || ext === ".COM"),
    ...exts.filter((ext) => ext !== ".EXE" && ext !== ".COM"),
  ];
  for (const ext of ordered) {
    for (const suffix of [ext.toLowerCase(), ext]) {
      const candidate = `${base}${suffix}`;
      if (await isExistingFile(candidate)) return candidate;
    }
  }
  const directExt = extname(base).toLowerCase();
  if (WINDOWS_DIRECT_BINARY_EXTENSIONS.has(directExt) && (await isExistingFile(base))) {
    return base;
  }
  return undefined;
}

function splitWindowsPath(pathValue: string): string[] {
  return pathValue
    .split(";")
    .map((entry) => entry.trim().replace(/^"|"$/gu, ""))
    .filter((entry) => entry.length > 0);
}

async function isExistingFile(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    const info = await stat(path);
    return info.isFile();
  } catch {
    return false;
  }
}
