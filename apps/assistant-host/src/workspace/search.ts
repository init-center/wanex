import { isAbsolute, join, posix } from "node:path";
import type { ExecutionFileSystem } from "@wanex/runtime/execution";
import type { JsonValue, RuntimeAbortSignal } from "@wanex/protocol";
import { wellFormedText } from "../resources/text.js";

export const WORKSPACE_FIND = "workspace_find_files";
export const WORKSPACE_SEARCH = "workspace_search_text";
export type WorkspaceSearchTool = typeof WORKSPACE_FIND | typeof WORKSPACE_SEARCH;
export const workspaceSearchImplementations = {
  [WORKSPACE_FIND]: "wanex.assistant.workspace.find-files",
  [WORKSPACE_SEARCH]: "wanex.assistant.workspace.search-text",
} as const;

const entryLimit = 4000;
const fileLimit = 256 * 1024;
const byteLimit = 8 * 1024 * 1024;
const decode = new TextDecoder("utf-8", { fatal: true });

export function searchDirectory(input: Record<string, JsonValue>): string {
  const path = input.path ?? ".";
  if (typeof path !== "string" || isAbsolute(path) || path.includes("\\") ||
      path.includes("\0") || path.split("/").some(part => part === ".." || part.startsWith(".") && part !== "."))
    throw new Error("Search requires a relative path inside the selected folder");
  return path;
}

export async function searchWorkspace(options: {
  readonly fs: ExecutionFileSystem;
  readonly directory: string;
  readonly rootId: string;
  readonly pathPrefix: string;
  readonly name: WorkspaceSearchTool;
  readonly input: Record<string, JsonValue>;
  readonly signal?: RuntimeAbortSignal | undefined;
}) {
  const { fs, directory, rootId, pathPrefix, name, input, signal } = options;
  const pattern = input.pattern;
  if (pattern !== undefined && (typeof pattern !== "string" || !pattern.length || pattern.length > 160 ||
      /[\\\[\]{}()!\u0000-\u001f]/u.test(pattern) || pattern.startsWith("/") ||
      pattern.split("/").includes("..") || (pattern.match(/[*?]/gu)?.length ?? 0) > 12))
    throw new Error("Invalid file pattern. Use relative paths, * and **");
  const query = input.query;
  const content = name === WORKSPACE_SEARCH;
  if (content && (typeof query !== "string" || !query.trim() || query.length > 160 || /[\u0000\r\n]/u.test(query)))
    throw new Error("Search text must be one nonempty literal line");
  const limit = typeof input.limit === "number" && Number.isInteger(input.limit) && input.limit > 0
    ? Math.min(input.limit, 60) : 30;
  const matches: { path: string; line?: number; preview?: string }[] = [];
  let remainingEntries = entryLimit;
  let remainingBytes = byteLimit;
  let skippedLargeFiles = 0;
  let truncated = false;
  const needle = typeof query === "string" ? query : "";
  const caseSensitive = input.caseSensitive === true;
  const normalizedNeedle = caseSensitive ? needle : needle.toLowerCase();

  async function visit(relativePath: string, depth: number): Promise<void> {
    if (depth === 24) { truncated = true; return; }
    const entries = await fs.list(join(directory, relativePath));
    for (const entry of entries) {
      if (signal?.aborted) throw new Error("Workspace search cancelled");
      if (remainingEntries-- <= 0 || remainingBytes < 0 || matches.length > limit) {
        truncated = true;
        return;
      }
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const pathInSearch = posix.join(relativePath, entry.name);
      if (entry.kind === "directory") {
        await visit(pathInSearch, depth + 1);
        continue;
      }
      if (entry.kind !== "file") continue;
      if (typeof pattern === "string" &&
          !posix.matchesGlob(pattern.includes("/") ? pathInSearch : entry.name, pattern)) continue;
      const path = posix.join(pathPrefix, pathInSearch);
      if (!content) { matches.push({ path }); continue; }
      const absolute = join(directory, pathInSearch);
      const metadata = await fs.metadata(absolute);
      if (metadata?.kind !== "file") continue;
      if (metadata.size > fileLimit) { skippedLargeFiles++; continue; }
      remainingBytes -= Math.max(1, metadata.size);
      if (remainingBytes < 0) { truncated = true; return; }
      const bytes = await fs.readRange(absolute, { offset: 0, length: metadata.size });
      if (bytes.includes(0)) continue;
      let text: string;
      try { text = decode.decode(bytes); } catch { continue; }
      for (const [index, line] of text.split(/\r?\n/u).entries()) {
        const offset = (caseSensitive ? line : line.toLowerCase()).indexOf(normalizedNeedle);
        if (offset < 0) continue;
        const start = Math.max(0, offset - 50);
        matches.push({ path, line: index + 1, preview: wellFormedText(line.slice(start, start + 160).trim()) });
        if (matches.length > limit) { truncated = true; return; }
      }
    }
  }

  if (signal?.aborted) throw new Error("Workspace search cancelled");
  await visit("", 0);
  return { rootId, matches: matches.slice(0, limit), truncated, ...(skippedLargeFiles ? { skippedLargeFiles } : {}) };
}
