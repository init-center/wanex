import { isAbsolute, relative, resolve, sep } from "node:path"
import type {
  LocatedRepository,
  LocalRepositoryLocatorOptions,
  RepositoryLocator
} from "./types.js"

const DEFAULT_GIT_TIMEOUT_MS = 10_000

export class LocalRepositoryLocator implements RepositoryLocator {
  private readonly entries: ReadonlyMap<string, LocalRepositoryLocatorOptions["repositories"][number]>

  constructor(options: LocalRepositoryLocatorOptions) {
    const entries = new Map<string, LocalRepositoryLocatorOptions["repositories"][number]>()
    for (const entry of options.repositories) {
      requireOpaqueRepositoryId(entry.repositoryId)
      if (entries.has(entry.repositoryId)) {
        throw new Error(`repository locator id is duplicated: ${entry.repositoryId}`)
      }
      if (!isAbsolute(entry.repositoryRoot) || !isAbsolute(entry.worktreeParent)) {
        throw new Error("repository locator paths must be absolute")
      }
      if (!isAbsolute(entry.serviceBin)) {
        throw new Error("repository locator serviceBin must be absolute")
      }
      entries.set(entry.repositoryId, entry)
    }
    this.entries = entries
  }

  async locate(repositoryId: string): Promise<LocatedRepository> {
    requireOpaqueRepositoryId(repositoryId)
    const configured = this.entries.get(repositoryId)
    if (configured === undefined) {
      throw new Error("workspace repository identity is not registered")
    }
    const repositoryRoot = await configured.fileSystem.canonicalize(resolve(configured.repositoryRoot)).catch(() => {
      throw new Error("workspace repository is unavailable")
    })
    const configuredParent = resolve(configured.worktreeParent)
    let worktreeParent = await configured.fileSystem.canonicalize(configuredParent).catch(() => null)
    if (worktreeParent === null) {
      await configured.fileSystem.createDirectory(configuredParent, { recursive: true })
      worktreeParent = await configured.fileSystem.canonicalize(configuredParent)
    }
    if ((await configured.fileSystem.metadata(worktreeParent))?.kind !== "directory") {
      throw new Error("workspace repository worktree parent is unavailable")
    }
    if (isContainedPath(repositoryRoot, worktreeParent)) {
      throw new Error("workspace repository worktree parent must be outside the repository")
    }
    return {
      repositoryId,
      repositoryRoot,
      worktreeParent,
      serviceBin: configured.serviceBin,
      fileSystem: configured.fileSystem,
      ...(configured.gitBin === undefined ? {} : { gitBin: configured.gitBin }),
      gitTimeoutMs: configured.gitTimeoutMs ?? DEFAULT_GIT_TIMEOUT_MS
    }
  }
}

function requireOpaqueRepositoryId(repositoryId: string): void {
  if (!/^[A-Za-z0-9_.:-]{1,256}$/.test(repositoryId)) {
    throw new Error("repositoryId must be an opaque identifier")
  }
}

function isContainedPath(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path))
}
