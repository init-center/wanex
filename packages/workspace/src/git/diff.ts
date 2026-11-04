import type { WorkspaceIsolationLease } from "../isolation/index.js"
import type { GitCommandClient } from "./git-client.js"
import { validateRelativePath } from "./path.js"
import { projectionAttention } from "./projection.js"
import type { GitWorktreeDiffEntry } from "./types.js"

export async function diffNameStatus(input: {
  readonly git: GitCommandClient
  readonly lease: WorkspaceIsolationLease
  readonly baseRevision: string
  readonly paths?: readonly string[]
}): Promise<GitWorktreeDiffEntry[]> {
  const paths = normalizedPaths(input.paths)
  if (input.paths !== undefined && paths.length === 0) return []
  const raw = await input.git.worktree(input.lease.rootDir, [
    "diff",
    "--name-status",
    "-z",
    "--find-renames=50%",
    "--diff-filter=ACDMRTUXB",
    input.baseRevision,
    "--",
    ...pathspecs(paths)
  ])
  const entries = parseDiffNameStatus(raw)
  const trackedPaths = new Set(entries.map((entry) => entry.path))
  for (const path of await untrackedFiles(input.git, input.lease.rootDir, paths)) {
    if (!trackedPaths.has(path)) {
      entries.push({ status: "A", path })
    }
  }
  return entries
}

export function parseDiffNameStatus(raw: string): GitWorktreeDiffEntry[] {
  if (raw.length === 0) {
    return []
  }
  const tokens = raw.split("\0").filter((token) => token.length > 0)
  const entries: GitWorktreeDiffEntry[] = []
  for (let index = 0; index < tokens.length;) {
    const statusToken = tokens[index]
    if (statusToken === undefined) {
      throw new Error("git diff name-status output was incomplete")
    }
    const status = statusToken[0]
    if (status === "R" || status === "C") {
      const oldPath = tokens[index + 1]
      const newPath = tokens[index + 2]
      if (oldPath === undefined || newPath === undefined) {
        throw new Error("git diff rename/copy output was incomplete")
      }
      validateProjectionPath(oldPath)
      validateProjectionPath(newPath)
      entries.push({
        status,
        path: newPath,
        previousPath: oldPath
      })
      index += 3
      continue
    }
    const path = tokens[index + 1]
    if (path === undefined) {
      throw new Error("git diff name-status output was incomplete")
    }
    if (status !== "A" && status !== "M" && status !== "D") {
      throw projectionAttention({
        code: "unsupported_status",
        path,
        status: statusToken
      })
    }
    validateProjectionPath(path)
    entries.push({ status, path })
    index += 2
  }
  return entries
}

async function untrackedFiles(
  git: GitCommandClient,
  rootDir: string,
  paths: readonly string[]
): Promise<string[]> {
  const raw = await git.worktree(rootDir, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ...pathspecs(paths)
  ])
  return raw
    .split("\0")
    .filter((path) => path.length > 0)
    .map((path) => {
      validateProjectionPath(path)
      return path
    })
}

function normalizedPaths(paths: readonly string[] | undefined): readonly string[] {
  if (paths === undefined) return []
  const unique = new Set<string>()
  for (const path of paths) {
    validateProjectionPath(path)
    unique.add(path)
  }
  return [...unique].sort()
}

function pathspecs(paths: readonly string[]): readonly string[] {
  return [...paths.map(path => `:(literal)${path}`), ":(glob,exclude)**/.wanex/locks/**"]
}

function validateProjectionPath(path: string): void {
  try {
    validateRelativePath(path)
  } catch (error) {
    throw projectionAttention({
      code: "path_invalid",
      path,
      detail: error instanceof Error ? error.message : String(error)
    })
  }
}
