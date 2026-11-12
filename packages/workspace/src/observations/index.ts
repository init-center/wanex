import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ExecutionFileSystem, ExecutionProcess } from "@wanex/runtime/execution";

export interface ObservedFile {
  readonly path: string;
  readonly sha256?: string;
  readonly size?: number;
  readonly text?: string;
}
export interface WorkspaceInventory {
  readonly files: readonly ObservedFile[];
  readonly enumerationComplete: boolean;
  readonly partial: boolean;
  readonly source: "git" | "directory";
}
export interface ObservedFileChange {
  readonly path: string;
  readonly kind: "create" | "update" | "delete";
  readonly before?: ObservedFile;
  readonly after?: ObservedFile;
}
const LIMITS = { entries: 4096, fileBytes: 2 * 1024 * 1024, totalBytes: 32 * 1024 * 1024, textBytes: 64 * 1024, totalTextBytes: 1024 * 1024, durationMs: 3000 };
const excluded = new Set([".git", ".wanex-task-owner", "node_modules", ".pnpm-store", "__pycache__"]);

/** Content evidence within exactly one admitted root. Never discovers a parent repository or writes an index. */
export async function captureWorkspaceInventory(options: {
  readonly root: string;
  readonly fileSystem: ExecutionFileSystem;
  readonly process: ExecutionProcess;
  readonly previousPaths?: readonly string[];
  readonly limits?: Partial<typeof LIMITS>;
}): Promise<WorkspaceInventory> {
  const limits = { ...LIMITS, ...options.limits }, fs = options.fileSystem;
  const deadline = Date.now() + limits.durationMs;
  const paths = new Set<string>();
  let pathBytes = 0;
  let enumerationComplete = true, partial = false, source: WorkspaceInventory["source"] = "directory", readBytes = 0, textBytes = 0;
  const add = (path: string) => {
    if (!safeRelative(path) || (path.split(/[\\/]/u).some(part => excluded.has(part)) || /(^|[\\/])\.wanex[\\/]locks([\\/]|$)/u.test(path))) return;
    if (paths.has(path)) return;
    if (paths.size >= limits.entries || pathBytes + Buffer.byteLength(path) > 256 * 1024) { enumerationComplete = false; partial = true; return; }
    paths.add(path); pathBytes += Buffer.byteLength(path);
  };
  try {
    const git = await fs.metadata(resolve(options.root, ".git"));
    if (git?.kind === "directory") {
      source = "git";
      const result = await options.process.execute({ program: "git", cwd: options.root,
        args: ["--no-optional-locks", "-c", `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`, "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "--git-dir", resolve(options.root, ".git"), "--work-tree", options.root, "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        timeoutMs: Math.max(1, deadline - Date.now()), output: { stdoutBytes: 1024 * 1024, stderrBytes: 4096 } });
      if (result.exitCode !== 0 || result.termination !== "exited" || result.cleanup === "failed" || result.stdout.truncated) throw new Error("Git inventory unavailable");
      const list = new TextDecoder("utf-8", { fatal: true }).decode(result.stdout.bytes).split("\0");
      if (list.pop() !== "") throw new Error("Invalid Git inventory");
      list.forEach(add);
    } else {
      const pending = [""];
      let entries = 0;
      while (pending.length) {
        if (Date.now() >= deadline || entries >= limits.entries) { enumerationComplete = false; partial = true; break; }
        const directory = pending.shift()!;
        let children;
        try { children = await fs.list(resolve(options.root, directory)); }
        catch { enumerationComplete = false; partial = true; continue; }
        for (const child of [...children].sort((a, b) => a.name.localeCompare(b.name))) {
          if (excluded.has(child.name)) continue;
          if (++entries > limits.entries) { enumerationComplete = false; partial = true; break; }
          const path = directory ? `${directory}/${child.name}` : child.name;
          if (/(^|[\\/])\.wanex[\\/]locks([\\/]|$)/u.test(path)) continue;
          if (child.kind === "directory") pending.push(path);
          else if (child.kind === "file") add(path);
        }
      }
    }
  } catch { enumerationComplete = false; partial = true; }
  // Previous observed paths remain in scope even if ignore rules changed later.
  for (const path of options.previousPaths ?? []) add(path);
  const files: ObservedFile[] = [];
  for (const path of [...paths].sort()) {
    let entry: ObservedFile = { path };
    if (Date.now() >= deadline) { partial = true; files.push(entry); continue; }
    try {
      const absolute = resolve(options.root, path);
      const before = await fs.metadata(absolute);
      if (before === null) continue;
      if (before.kind !== "file") { partial = true; files.push(entry); continue; }
      entry = { path, size: before.size };
      const canonical = await fs.canonicalize(absolute);
      if (canonical !== absolute || !contained(options.root, canonical) || before.size > limits.fileBytes || readBytes + before.size > limits.totalBytes) { partial = true; files.push(entry); continue; }
      const bytes = await fs.read(absolute);
      readBytes += bytes.length;
      const after = await fs.metadata(absolute);
      if (!after || after.kind !== "file" || before.device !== after.device || before.inode !== after.inode || before.size !== after.size || before.modifiedAt !== after.modifiedAt || bytes.length !== before.size) throw new Error("Concurrent file change");
      let text: string | undefined;
      if (bytes.length <= limits.textBytes && textBytes + bytes.length <= limits.totalTextBytes && !bytes.includes(0)) {
        try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); textBytes += bytes.length; } catch { /* Binary content retains its hash. */ }
      }
      entry = { ...entry, sha256: createHash("sha256").update(bytes).digest("hex"), ...(text === undefined ? {} : { text }) };
    } catch { partial = true; }
    files.push(entry);
  }
  return { files, enumerationComplete, partial, source };
}

/** Unknown before/after evidence never becomes a manufactured create or delete. */
export function compareWorkspaceInventories(before: WorkspaceInventory, after: WorkspaceInventory): ObservedFileChange[] {
  const old = new Map(before.files.map(file => [file.path, file])), current = new Map(after.files.map(file => [file.path, file]));
  const changes: ObservedFileChange[] = [];
  for (const path of [...new Set([...old.keys(), ...current.keys()])].sort()) {
    const previous = old.get(path), next = current.get(path);
    if (!previous && next?.sha256 && before.enumerationComplete) changes.push({ path, kind: "create", after: next });
    else if (!next && previous?.sha256 && after.enumerationComplete) changes.push({ path, kind: "delete", before: previous });
    else if (previous?.sha256 && next?.sha256 && previous.sha256 !== next.sha256) changes.push({ path, kind: "update", before: previous, after: next });
  }
  return changes;
}
function safeRelative(path: string): boolean { return path.length > 0 && path.length <= 4096 && !isAbsolute(path) && !path.split(/[\\/]/u).some(part => part === ".." || part === "") && !path.includes("\0"); }
function contained(root: string, path: string): boolean { const value = relative(root, path); return value === "" || (!isAbsolute(value) && value !== ".." && !value.startsWith(`..${sep}`)); }
