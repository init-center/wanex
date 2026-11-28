import { execFile } from "node:child_process";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { basename, extname, posix, resolve, sep } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const MAX_DIR_ENTRIES = 400;
const MAX_PREVIEW_BYTES = 256 * 1024;
const MAX_GIT_ENTRIES = 200;
const MAX_GIT_DIFF_CHARS = 256 * 1024;
const MAX_SEARCH_DEPTH = 8;
const MAX_SEARCH_VISITED = 4000;
const MAX_SEARCH_RESULTS = 80;
const MAX_CONTENT_SEARCH_FILES = 2000;
const MAX_CONTENT_SEARCH_RESULTS = 100;
const MAX_CONTENT_MATCHES_PER_FILE = 10;
const MAX_CONTENT_PREVIEW_CHARS = 200;
const GIT_TIMEOUT_MS = 4000;
const GIT_COMMIT_TIMEOUT_MS = 15000;
const MAX_GIT_COMMIT_MESSAGE_CHARS = 4096;

const SKIPPED_NAMES = new Set([".git", ".DS_Store"]);
const SEARCH_SKIPPED_DIRS = new Set([
  ".git",
  ".DS_Store",
  "node_modules",
  "target",
  "dist",
  "build",
  ".next",
  ".turbo",
  ".venv",
  "__pycache__",
]);

export interface WorkspaceDirectoryEntry {
  readonly name: string;
  readonly relativePath: string;
  readonly kind: "directory" | "file";
  readonly sizeBytes?: number;
}

export interface WorkspaceDirectoryListing {
  readonly rootName: string;
  readonly relativePath: string;
  readonly entries: readonly WorkspaceDirectoryEntry[];
  readonly truncated: boolean;
}

export interface WorkspaceFilePreview {
  readonly relativePath: string;
  readonly name: string;
  readonly language: string;
  readonly content: string;
  readonly sizeBytes: number;
  readonly truncated: boolean;
  readonly binary: boolean;
}

export interface WorkspaceGitEntry {
  readonly path: string;
  readonly indexStatus: string;
  readonly workTreeStatus: string;
  readonly staged: boolean;
  readonly modified: boolean;
  readonly untracked: boolean;
  readonly renamedFrom?: string;
}

export interface WorkspaceGitStatus {
  readonly isGitRepo: boolean;
  readonly branch?: string;
  readonly ahead: number;
  readonly behind: number;
  readonly entries: readonly WorkspaceGitEntry[];
  readonly truncated: boolean;
}

export interface WorkspaceFileSearchResult {
  readonly query: string;
  readonly matches: readonly WorkspaceDirectoryEntry[];
  readonly truncated: boolean;
}

export interface WorkspaceContentMatch {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly preview: string;
}

export interface WorkspaceContentSearchResult {
  readonly query: string;
  readonly matches: readonly WorkspaceContentMatch[];
  readonly truncated: boolean;
  readonly scannedFiles: number;
}

export interface WorkspaceGitDiff {
  readonly relativePath: string;
  readonly staged: boolean;
  readonly diff: string;
  readonly truncated: boolean;
  readonly empty: boolean;
  readonly beforeText?: string;
  readonly beforeTruncated?: boolean;
  readonly afterText?: string;
  readonly afterTruncated?: boolean;
}

export interface WorkspaceGitCommitResult {
  readonly hash: string;
  readonly summary: string;
}

export function normalizeRelativePath(input: string): string {
  if (typeof input !== "string" || input.length > 2048 || input.includes("\0")) {
    throw new Error("Invalid workspace path");
  }
  const trimmed = input.trim();
  if (trimmed === "" || trimmed === ".") return "";
  if (trimmed.startsWith("/") || trimmed.startsWith("\\") || /^[A-Za-z]:/u.test(trimmed)) {
    throw new Error("Absolute paths are not allowed");
  }
  const parts = trimmed.replaceAll("\\", "/").split("/").filter(Boolean);
  for (const part of parts) {
    if (part === "." || part === "..") {
      throw new Error("Path traversal is not allowed");
    }
  }
  return parts.join("/");
}

function isInsideRoot(rootRealpath: string, targetRealpath: string): boolean {
  if (targetRealpath === rootRealpath) return true;
  const prefix = rootRealpath.endsWith(sep) ? rootRealpath : `${rootRealpath}${sep}`;
  return targetRealpath.startsWith(prefix);
}

export async function resolveContainedPath(rootRealpath: string, relativePath: string): Promise<{
  readonly normalized: string;
  readonly absolute: string;
}> {
  const normalized = normalizeRelativePath(relativePath);
  const candidate = normalized === "" ? rootRealpath : resolve(rootRealpath, ...normalized.split("/"));
  const resolved = await realpath(candidate);
  if (!isInsideRoot(rootRealpath, resolved)) {
    throw new Error("Path escapes the workspace folder");
  }
  return { normalized, absolute: resolved };
}

export function inferPreviewLanguage(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower === "dockerfile") return "dockerfile";
  if (lower === "makefile") return "makefile";
  const ext = extname(lower).slice(1);
  switch (ext) {
    case "ts":
    case "mts":
    case "cts":
      return "typescript";
    case "tsx":
      return "tsx";
    case "js":
    case "mjs":
    case "cjs":
      return "javascript";
    case "jsx":
      return "jsx";
    case "json":
    case "jsonc":
      return "json";
    case "rs":
      return "rust";
    case "py":
      return "python";
    case "go":
      return "go";
    case "java":
      return "java";
    case "kt":
    case "kts":
      return "kotlin";
    case "swift":
      return "swift";
    case "c":
    case "h":
      return "c";
    case "cc":
    case "cpp":
    case "cxx":
    case "hpp":
      return "cpp";
    case "cs":
      return "csharp";
    case "rb":
      return "ruby";
    case "php":
      return "php";
    case "sh":
    case "bash":
    case "zsh":
      return "bash";
    case "yml":
    case "yaml":
      return "yaml";
    case "toml":
      return "toml";
    case "xml":
    case "svg":
      return "xml";
    case "html":
    case "htm":
      return "html";
    case "css":
      return "css";
    case "scss":
      return "scss";
    case "sql":
      return "sql";
    case "md":
    case "mdx":
      return "markdown";
    case "diff":
    case "patch":
      return "diff";
    case "graphql":
    case "gql":
      return "graphql";
    default:
      return "text";
  }
}

export async function listWorkspaceDirectory(
  rootRealpath: string,
  relativePath = "",
): Promise<WorkspaceDirectoryListing> {
  const { normalized, absolute } = await resolveContainedPath(rootRealpath, relativePath);
  const dirents = await readdir(absolute, { withFileTypes: true });
  const visible = dirents.filter((entry) => !SKIPPED_NAMES.has(entry.name));
  visible.sort((a, b) => {
    const aDir = a.isDirectory() ? 0 : 1;
    const bDir = b.isDirectory() ? 0 : 1;
    return aDir - bDir || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });

  const truncated = visible.length > MAX_DIR_ENTRIES;
  const slice = visible.slice(0, MAX_DIR_ENTRIES);
  const resolved = await mapWithConcurrency(
    slice,
    16,
    async (entry): Promise<WorkspaceDirectoryEntry | undefined> => {
      const entryRel = normalized === "" ? entry.name : posix.join(normalized, entry.name);
      if (entry.isDirectory()) {
        return { name: entry.name, relativePath: entryRel, kind: "directory" };
      }
      if (entry.isFile()) {
        let sizeBytes: number | undefined;
        try {
          const info = await stat(resolve(absolute, entry.name));
          sizeBytes = info.size;
        } catch {
          // Ignore transient stat failures on individual entries.
        }
        return {
          name: entry.name,
          relativePath: entryRel,
          kind: "file",
          ...(sizeBytes === undefined ? {} : { sizeBytes }),
        };
      }
      if (entry.isSymbolicLink()) {
        try {
          const target = await realpath(resolve(absolute, entry.name));
          if (!isInsideRoot(rootRealpath, target)) return undefined;
          const info = await stat(target);
          if (info.isDirectory()) {
            return { name: entry.name, relativePath: entryRel, kind: "directory" };
          }
          if (info.isFile()) {
            return {
              name: entry.name,
              relativePath: entryRel,
              kind: "file",
              sizeBytes: info.size,
            };
          }
        } catch {
          // Skip broken or escaping symlinks.
        }
      }
      return undefined;
    },
  );
  const entries = resolved.filter(
    (entry): entry is WorkspaceDirectoryEntry => entry !== undefined,
  );

  return {
    rootName: basename(rootRealpath) || rootRealpath,
    relativePath: normalized,
    entries,
    truncated,
  };
}

export async function readWorkspaceFilePreview(
  rootRealpath: string,
  relativePath: string,
): Promise<WorkspaceFilePreview> {
  const { normalized, absolute } = await resolveContainedPath(rootRealpath, relativePath);
  if (normalized === "") throw new Error("Cannot preview a directory");
  const info = await stat(absolute);
  if (!info.isFile()) throw new Error("Only regular files can be previewed");

  const toRead = Math.min(info.size, MAX_PREVIEW_BYTES + 1);
  const buffer = Buffer.allocUnsafe(toRead);
  const handle = await open(absolute, "r");
  let bytesRead = 0;
  try {
    if (toRead > 0) {
      const read = await handle.read(buffer, 0, toRead, 0);
      bytesRead = read.bytesRead;
    }
  } finally {
    await handle.close();
  }

  const truncated = info.size > MAX_PREVIEW_BYTES || bytesRead > MAX_PREVIEW_BYTES;
  const view = buffer.subarray(0, Math.min(bytesRead, MAX_PREVIEW_BYTES));
  const probeLength = Math.min(view.length, 8192);
  let binary = false;
  for (let index = 0; index < probeLength; index++) {
    if (view[index] === 0) {
      binary = true;
      break;
    }
  }

  const name = basename(normalized);
  return {
    relativePath: normalized,
    name,
    language: inferPreviewLanguage(name),
    content: binary ? "" : new TextDecoder("utf-8", { fatal: false }).decode(view),
    sizeBytes: info.size,
    truncated,
    binary,
  };
}

export async function searchWorkspaceFiles(
  rootRealpath: string,
  rawQuery: string,
  limit = MAX_SEARCH_RESULTS,
): Promise<WorkspaceFileSearchResult> {
  if (typeof rawQuery !== "string" || rawQuery.length > 256) {
    throw new Error("Invalid search query");
  }
  const query = rawQuery.trim();
  if (query.length === 0) {
    return { query: "", matches: [], truncated: false };
  }
  const needle = query.toLowerCase();
  const maxMatches = Math.min(Math.max(1, Math.floor(limit)), MAX_SEARCH_RESULTS);
  const scored: { readonly score: number; readonly entry: WorkspaceDirectoryEntry }[] = [];
  let visited = 0;
  let truncated = false;

  const queue: { readonly absolute: string; readonly relative: string; readonly depth: number }[] = [
    { absolute: rootRealpath, relative: "", depth: 0 },
  ];

  while (queue.length > 0) {
    if (visited >= MAX_SEARCH_VISITED) {
      truncated = true;
      break;
    }
    const current = queue.shift()!;
    let dirents;
    try {
      dirents = await readdir(current.absolute, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const dirent of dirents) {
      if (visited >= MAX_SEARCH_VISITED) {
        truncated = true;
        break;
      }
      visited += 1;
      if (SKIPPED_NAMES.has(dirent.name)) continue;
      const entryRel = current.relative === "" ? dirent.name : posix.join(current.relative, dirent.name);
      if (dirent.isDirectory()) {
        if (!SEARCH_SKIPPED_DIRS.has(dirent.name) && current.depth < MAX_SEARCH_DEPTH) {
          queue.push({ absolute: resolve(current.absolute, dirent.name), relative: entryRel, depth: current.depth + 1 });
        }
        continue;
      }
      let isFile = dirent.isFile();
      if (!isFile && dirent.isSymbolicLink()) {
        try {
          const target = await realpath(resolve(current.absolute, dirent.name));
          if (!isInsideRoot(rootRealpath, target)) continue;
          const info = await stat(target);
          isFile = info.isFile();
        } catch {
          continue;
        }
      }
      if (!isFile) continue;
      const lowerName = dirent.name.toLowerCase();
      const lowerRel = entryRel.toLowerCase();
      let score = -1;
      if (lowerName === needle) score = 0;
      else if (lowerName.startsWith(needle)) score = 1;
      else if (lowerName.includes(needle)) score = 2;
      else if (lowerRel.includes(needle)) score = 3;
      if (score >= 0) {
        scored.push({
          score,
          entry: { name: dirent.name, relativePath: entryRel, kind: "file" },
        });
      }
    }
  }

  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.entry.relativePath.length - b.entry.relativePath.length ||
      a.entry.relativePath.localeCompare(b.entry.relativePath, undefined, { numeric: true, sensitivity: "base" }),
  );
  if (scored.length > maxMatches) truncated = true;
  return {
    query,
    matches: scored.slice(0, maxMatches).map((item) => item.entry),
    truncated,
  };
}

function buildContentPreview(rawLine: string, matchStart: number, matchLength: number): string {
  const leading = rawLine.length - rawLine.trimStart().length;
  const trimmed = rawLine.trim();
  if (trimmed.length <= MAX_CONTENT_PREVIEW_CHARS) return trimmed;
  const relStart = Math.max(0, matchStart - leading);
  const half = Math.floor((MAX_CONTENT_PREVIEW_CHARS - Math.min(matchLength, 40)) / 2);
  let sliceStart = Math.max(0, relStart - half);
  let sliceEnd = Math.min(trimmed.length, sliceStart + MAX_CONTENT_PREVIEW_CHARS);
  if (sliceEnd - sliceStart < MAX_CONTENT_PREVIEW_CHARS) {
    sliceStart = Math.max(0, sliceEnd - MAX_CONTENT_PREVIEW_CHARS);
  }
  const prefix = sliceStart > 0 ? "…" : "";
  const suffix = sliceEnd < trimmed.length ? "…" : "";
  return `${prefix}${trimmed.slice(sliceStart, sliceEnd)}${suffix}`;
}

export async function searchWorkspaceContent(
  rootRealpath: string,
  rawQuery: string,
  limit = MAX_CONTENT_SEARCH_RESULTS,
): Promise<WorkspaceContentSearchResult> {
  if (typeof rawQuery !== "string" || rawQuery.length > 256 || rawQuery.includes("\0")) {
    throw new Error("Invalid search query");
  }
  const query = rawQuery.trim();
  if (query.length === 0) {
    return { query: "", matches: [], truncated: false, scannedFiles: 0 };
  }
  const needle = query.toLowerCase();
  const maxMatches = Math.min(Math.max(1, Math.floor(limit)), MAX_CONTENT_SEARCH_RESULTS);
  const matches: WorkspaceContentMatch[] = [];
  let scannedFiles = 0;
  let truncated = false;

  const queue: { readonly absolute: string; readonly relative: string; readonly depth: number }[] = [
    { absolute: rootRealpath, relative: "", depth: 0 },
  ];

  while (queue.length > 0 && matches.length < maxMatches) {
    if (scannedFiles >= MAX_CONTENT_SEARCH_FILES) {
      truncated = true;
      break;
    }
    const current = queue.shift()!;
    let dirents;
    try {
      dirents = await readdir(current.absolute, { withFileTypes: true });
    } catch {
      continue;
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    for (const dirent of dirents) {
      if (matches.length >= maxMatches || scannedFiles >= MAX_CONTENT_SEARCH_FILES) {
        truncated = true;
        break;
      }
      if (SKIPPED_NAMES.has(dirent.name)) continue;
      const entryRel = current.relative === "" ? dirent.name : posix.join(current.relative, dirent.name);
      const entryAbs = resolve(current.absolute, dirent.name);
      if (dirent.isDirectory()) {
        if (!SEARCH_SKIPPED_DIRS.has(dirent.name) && current.depth < MAX_SEARCH_DEPTH) {
          queue.push({ absolute: entryAbs, relative: entryRel, depth: current.depth + 1 });
        }
        continue;
      }
      let targetAbs = entryAbs;
      let sizeBytes: number | undefined;
      if (dirent.isSymbolicLink()) {
        try {
          targetAbs = await realpath(entryAbs);
          if (!isInsideRoot(rootRealpath, targetAbs)) continue;
          const info = await stat(targetAbs);
          if (!info.isFile()) continue;
          sizeBytes = info.size;
        } catch {
          continue;
        }
      } else if (dirent.isFile()) {
        try {
          const info = await stat(targetAbs);
          sizeBytes = info.size;
        } catch {
          continue;
        }
      } else {
        continue;
      }
      if (sizeBytes === undefined || sizeBytes === 0 || sizeBytes > MAX_PREVIEW_BYTES) continue;
      scannedFiles += 1;

      let buffer: Buffer;
      let bytesRead = 0;
      try {
        const handle = await open(targetAbs, "r");
        try {
          buffer = Buffer.allocUnsafe(sizeBytes);
          const read = await handle.read(buffer, 0, sizeBytes, 0);
          bytesRead = read.bytesRead;
        } finally {
          await handle.close();
        }
      } catch {
        continue;
      }
      const view = buffer.subarray(0, bytesRead);
      const probeLength = Math.min(view.length, 4096);
      let isBinary = false;
      for (let i = 0; i < probeLength; i += 1) {
        if (view[i] === 0) {
          isBinary = true;
          break;
        }
      }
      if (isBinary) continue;

      const text = new TextDecoder("utf-8", { fatal: false }).decode(view);
      if (!text.toLowerCase().includes(needle)) continue;

      const lines = text.split(/\r?\n/u);
      let fileMatches = 0;
      for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
        const lineText = lines[lineIdx]!;
        const hitCol = lineText.toLowerCase().indexOf(needle);
        if (hitCol < 0) continue;
        matches.push({
          path: entryRel,
          line: lineIdx + 1,
          column: hitCol + 1,
          preview: buildContentPreview(lineText, hitCol, query.length),
        });
        fileMatches += 1;
        if (matches.length >= maxMatches) {
          truncated = true;
          break;
        }
        if (fileMatches >= MAX_CONTENT_MATCHES_PER_FILE) {
          truncated = true;
          break;
        }
      }
    }
  }

  return {
    query,
    matches,
    truncated,
    scannedFiles,
  };
}

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed
      .slice(1, -1)
      .replace(/\\(["\\])/gu, "$1");
  }
  return trimmed;
}

export function parseGitPorcelainStatus(stdout: string): WorkspaceGitStatus {
  const lines = stdout.split(/\r?\n/u).filter((line) => line.length > 0);
  let branch: string | undefined;
  let ahead = 0;
  let behind = 0;
  const entries: WorkspaceGitEntry[] = [];
  let truncated = false;

  for (const line of lines) {
    if (line.startsWith("## ")) {
      const header = line.slice(3).trim();
      const aheadMatch = /ahead (\d+)/u.exec(header);
      const behindMatch = /behind (\d+)/u.exec(header);
      if (aheadMatch) ahead = Number(aheadMatch[1]);
      if (behindMatch) behind = Number(behindMatch[1]);
      const branchPart = header.replace(/^No commits yet on /u, "").split("...")[0] ?? header;
      branch = branchPart.replace(/\s*\[.*\]$/u, "").trim() || undefined;
      continue;
    }
    if (line.length < 4) continue;
    if (entries.length >= MAX_GIT_ENTRIES) {
      truncated = true;
      break;
    }
    const indexStatus = line[0]!;
    const workTreeStatus = line[1]!;
    const payload = line.slice(3);
    const renameParts = payload.includes(" -> ") ? payload.split(" -> ") : undefined;
    const filePath = unquoteGitPath(renameParts ? renameParts[renameParts.length - 1]! : payload);
    const renamedFrom = renameParts ? unquoteGitPath(renameParts[0]!) : undefined;
    const untracked = indexStatus === "?" && workTreeStatus === "?";
    const staged = !untracked && indexStatus !== " ";
    const modified = !untracked && workTreeStatus !== " ";
    entries.push({
      path: filePath,
      indexStatus,
      workTreeStatus,
      staged,
      modified,
      untracked,
      ...(renamedFrom === undefined ? {} : { renamedFrom }),
    });
  }

  return {
    isGitRepo: true,
    ...(branch === undefined ? {} : { branch }),
    ahead,
    behind,
    entries,
    truncated,
  };
}

function readOnlyGitEnv(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...environment,
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
  };
}

export async function readWorkspaceGitStatus(
  rootRealpath: string,
  environment: NodeJS.ProcessEnv = {},
): Promise<WorkspaceGitStatus> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["status", "--porcelain=v1", "-b", "--untracked-files=normal"],
      {
        cwd: rootRealpath,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: 512 * 1024,
        env: readOnlyGitEnv(environment),
      },
    );
    return parseGitPorcelainStatus(stdout);
  } catch {
    return { isGitRepo: false, ahead: 0, behind: 0, entries: [], truncated: false };
  }
}

async function readGitBlobText(
  rootRealpath: string,
  spec: string,
  environment: NodeJS.ProcessEnv,
): Promise<{ readonly text: string; readonly truncated: boolean; readonly binary: boolean } | undefined> {
  try {
    const { stdout } = await execFileAsync("git", ["show", spec], {
      cwd: rootRealpath,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: MAX_PREVIEW_BYTES + 4096,
      encoding: "buffer",
      env: readOnlyGitEnv(environment),
    });
    const buffer = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
    const truncated = buffer.length > MAX_PREVIEW_BYTES;
    const view = truncated ? buffer.subarray(0, MAX_PREVIEW_BYTES) : buffer;
    const probeLength = Math.min(view.length, 8192);
    for (let index = 0; index < probeLength; index++) {
      if (view[index] === 0) return { text: "", truncated, binary: true };
    }
    return {
      text: new TextDecoder("utf-8", { fatal: false }).decode(view),
      truncated,
      binary: false,
    };
  } catch (error) {
    const code = (error as { readonly code?: unknown })?.code;
    if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return undefined;
    // File does not exist in this revision/index (e.g. newly added or deleted file).
    return { text: "", truncated: false, binary: false };
  }
}

export async function readWorkspaceGitDiff(
  rootRealpath: string,
  relativePath: string,
  staged: boolean,
  untracked = false,
  environment: NodeJS.ProcessEnv = {},
): Promise<WorkspaceGitDiff> {
  const normalized = normalizeRelativePath(relativePath);
  if (normalized === "") throw new Error("Diff requires a file path");

  if (untracked && !staged) {
    const preview = await readWorkspaceFilePreview(rootRealpath, normalized);
    if (preview.binary) {
      return {
        relativePath: normalized,
        staged: false,
        diff: `Binary file ${normalized} (${preview.sizeBytes} bytes)`,
        truncated: false,
        empty: false,
      };
    }
    const addedLines = preview.content
      .split(/\r?\n/u)
      .map((line) => `+${line}`)
      .join("\n");
    const synthetic = `--- /dev/null\n+++ b/${normalized}\n@@ -0,0 +1,${preview.content.split(/\r?\n/u).length} @@\n${addedLines}`;
    const truncated = preview.truncated || synthetic.length > MAX_GIT_DIFF_CHARS;
    return {
      relativePath: normalized,
      staged: false,
      diff: synthetic.slice(0, MAX_GIT_DIFF_CHARS),
      truncated,
      empty: false,
      beforeText: "",
      beforeTruncated: false,
      afterText: preview.content,
      afterTruncated: preview.truncated,
    };
  }

  const args = [
    "diff",
    "--no-ext-diff",
    "--no-color",
    "--unified=3",
    ...(staged ? ["--cached"] : []),
    "--",
    normalized,
  ];
  const { stdout } = await execFileAsync("git", args, {
    cwd: rootRealpath,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 512 * 1024,
    env: readOnlyGitEnv(environment),
  });
  const truncated = stdout.length > MAX_GIT_DIFF_CHARS;
  const diff = truncated ? stdout.slice(0, MAX_GIT_DIFF_CHARS) : stdout;
  const empty = diff.trim().length === 0;

  let beforeText: string | undefined;
  let beforeTruncated: boolean | undefined;
  let afterText: string | undefined;
  let afterTruncated: boolean | undefined;
  if (!empty) {
    const beforeBlob = await readGitBlobText(rootRealpath, staged ? `HEAD:${normalized}` : `:${normalized}`, environment);
    let afterBlob: { readonly text: string; readonly truncated: boolean; readonly binary: boolean } | undefined;
    if (staged) {
      afterBlob = await readGitBlobText(rootRealpath, `:${normalized}`, environment);
    } else {
      try {
        const preview = await readWorkspaceFilePreview(rootRealpath, normalized);
        afterBlob = { text: preview.content, truncated: preview.truncated, binary: preview.binary };
      } catch {
        afterBlob = { text: "", truncated: false, binary: false };
      }
    }
    if (beforeBlob && afterBlob && !beforeBlob.binary && !afterBlob.binary) {
      beforeText = beforeBlob.text;
      beforeTruncated = beforeBlob.truncated;
      afterText = afterBlob.text;
      afterTruncated = afterBlob.truncated;
    }
  }

  return {
    relativePath: normalized,
    staged,
    diff,
    truncated,
    empty,
    ...(beforeText === undefined ? {} : { beforeText, beforeTruncated: beforeTruncated === true }),
    ...(afterText === undefined ? {} : { afterText, afterTruncated: afterTruncated === true }),
  };
}

function gitMutationEnv(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...environment,
    GIT_TERMINAL_PROMPT: "0",
  };
}

function normalizeGitMutationPaths(paths: readonly string[]): readonly string[] {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_GIT_ENTRIES) {
    throw new Error("Invalid git paths");
  }
  const normalized: string[] = [];
  for (const raw of paths) {
    const rel = normalizeRelativePath(raw);
    if (rel === "" || rel.split("/").some((segment) => segment === ".git")) {
      throw new Error("Invalid git path");
    }
    normalized.push(rel);
  }
  return normalized;
}

function formatGitError(error: unknown, fallback: string): Error {
  const err = error as { readonly stderr?: unknown; readonly stdout?: unknown; readonly message?: unknown } | undefined;
  const raw =
    (typeof err?.stderr === "string" && err.stderr.trim().length > 0 ? err.stderr : undefined) ??
    (typeof err?.stdout === "string" && err.stdout.trim().length > 0 ? err.stdout : undefined) ??
    (typeof err?.message === "string" && err.message.trim().length > 0 ? err.message : fallback);
  const firstLine = raw
    .replace(/\r/gu, "\n")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return new Error((firstLine ?? fallback).slice(0, 240));
}

async function hasGitHead(
  rootRealpath: string,
  environment: NodeJS.ProcessEnv,
): Promise<boolean> {
  try {
    await execFileAsync("git", ["rev-parse", "--verify", "-q", "HEAD"], {
      cwd: rootRealpath,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 64 * 1024,
      env: readOnlyGitEnv(environment),
    });
    return true;
  } catch {
    return false;
  }
}

export async function stageWorkspaceGitPaths(
  rootRealpath: string,
  relativePaths?: readonly string[],
  environment: NodeJS.ProcessEnv = {},
): Promise<WorkspaceGitStatus> {
  const args =
    relativePaths === undefined
      ? ["add", "-A"]
      : ["add", "--", ...normalizeGitMutationPaths(relativePaths)];
  try {
    await execFileAsync("git", args, {
      cwd: rootRealpath,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 512 * 1024,
      env: gitMutationEnv(environment),
    });
  } catch (error) {
    throw formatGitError(error, "Could not stage changes");
  }
  return await readWorkspaceGitStatus(rootRealpath, environment);
}

export async function unstageWorkspaceGitPaths(
  rootRealpath: string,
  relativePaths?: readonly string[],
  environment: NodeJS.ProcessEnv = {},
): Promise<WorkspaceGitStatus> {
  const headExists = await hasGitHead(rootRealpath, environment);
  const normalized = relativePaths === undefined ? undefined : normalizeGitMutationPaths(relativePaths);
  const args = headExists
    ? normalized === undefined
      ? ["reset", "HEAD"]
      : ["reset", "HEAD", "--", ...normalized]
    : normalized === undefined
      ? ["rm", "-r", "--cached", "--ignore-unmatch", "--", "."]
      : ["rm", "--cached", "--ignore-unmatch", "--", ...normalized];
  try {
    await execFileAsync("git", args, {
      cwd: rootRealpath,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 512 * 1024,
      env: gitMutationEnv(environment),
    });
  } catch (error) {
    throw formatGitError(error, "Could not unstage changes");
  }
  return await readWorkspaceGitStatus(rootRealpath, environment);
}

export async function discardWorkspaceGitPaths(
  rootRealpath: string,
  relativePaths: readonly string[],
  environment: NodeJS.ProcessEnv = {},
): Promise<WorkspaceGitStatus> {
  const normalized = normalizeGitMutationPaths(relativePaths);
  const tracked = new Set<string>();
  try {
    const result = await execFileAsync("git", ["ls-files", "-z", "--", ...normalized], {
      cwd: rootRealpath,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      env: readOnlyGitEnv(environment),
    });
    for (const item of result.stdout.split("\0")) {
      if (item.length > 0) tracked.add(item);
    }
  } catch (error) {
    throw formatGitError(error, "Could not inspect tracked files");
  }
  const untracked = normalized.find((rel) => !tracked.has(rel));
  if (untracked !== undefined) {
    throw new Error(`Cannot discard untracked file: ${untracked}`);
  }
  try {
    await execFileAsync("git", ["checkout", "--", ...normalized], {
      cwd: rootRealpath,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 512 * 1024,
      env: gitMutationEnv(environment),
    });
  } catch (error) {
    throw formatGitError(error, "Could not discard changes");
  }
  return await readWorkspaceGitStatus(rootRealpath, environment);
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await mapper(items[current]!);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function commitWorkspaceGitChanges(
  rootRealpath: string,
  rawMessage: string,
  environment: NodeJS.ProcessEnv = {},
): Promise<WorkspaceGitCommitResult> {
  if (typeof rawMessage !== "string" || rawMessage.includes("\0")) {
    throw new Error("Invalid commit message");
  }
  const message = rawMessage.trim();
  if (message.length === 0) {
    throw new Error("Commit message cannot be empty");
  }
  if (message.length > MAX_GIT_COMMIT_MESSAGE_CHARS) {
    throw new Error("Commit message is too long");
  }

  let stagedNames = "";
  try {
    const result = await execFileAsync("git", ["diff", "--cached", "--name-only"], {
      cwd: rootRealpath,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 512 * 1024,
      env: readOnlyGitEnv(environment),
    });
    stagedNames = result.stdout;
  } catch (error) {
    throw formatGitError(error, "Could not inspect staged changes");
  }
  if (stagedNames.trim().length === 0) {
    throw new Error("No staged changes to commit");
  }

  try {
    await execFileAsync("git", ["commit", "-m", message], {
      cwd: rootRealpath,
      timeout: GIT_COMMIT_TIMEOUT_MS,
      maxBuffer: 512 * 1024,
      env: gitMutationEnv(environment),
    });
  } catch (error) {
    throw formatGitError(error, "Git commit failed");
  }

  const [{ stdout: hashOut }, { stdout: summaryOut }] = await Promise.all([
    execFileAsync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: rootRealpath,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 64 * 1024,
      env: readOnlyGitEnv(environment),
    }),
    execFileAsync("git", ["log", "-1", "--pretty=%s", "HEAD"], {
      cwd: rootRealpath,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 64 * 1024,
      env: readOnlyGitEnv(environment),
    }),
  ]);
  return {
    hash: hashOut.trim(),
    summary: summaryOut.trim() || message.split(/\r?\n/u)[0] || message,
  };
}
