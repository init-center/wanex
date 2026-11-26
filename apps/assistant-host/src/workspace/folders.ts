import { readdir, realpath, stat } from "node:fs/promises"
import { basename, posix, resolve, sep } from "node:path"
import type {
  RecentWorkspaceFolderReadModel,
  WorkspaceFileMentionHit,
  WorkspaceFolderAccess,
  WorkspaceFolderListing,
  WorkspaceFolderPort,
  WorkspaceFolderReadModel
} from "@wanex/assistant"
import type { WorkspaceAccessGrantRecord, WorkspaceAccessStore } from "./access.js"
import { inspectWorkspaceRoot } from "./access-coordinator.js"
import type { WorkspaceFileEffect } from "./model.js"
import type { WorkspacePermissions } from "./permissions.js"
import { sameDirectory } from "../directories/identity.js"
import { registerConversationFolder } from "../directories/catalog.js"
import type { CoreStore } from "@wanex/storage"

const USER_ACTOR = "assistant-user"
const MAX_RECENT = 8
const MAX_SEARCH_DEPTH = 8
const MAX_SEARCH_VISITED = 3000
const DEFAULT_SEARCH_LIMIT = 20
const MAX_SEARCH_LIMIT = 50
const SKIPPED_SEARCH_DIRS = new Set([
  ".git",
  ".DS_Store",
  "node_modules",
  "target",
  "dist",
  "build",
  ".next",
  ".turbo",
  ".venv",
  "__pycache__"
])

function isInsideRoot(rootRealpath: string, targetRealpath: string): boolean {
  if (targetRealpath === rootRealpath) return true
  const prefix = rootRealpath.endsWith(sep) ? rootRealpath : `${rootRealpath}${sep}`
  return targetRealpath.startsWith(prefix)
}

/**
 * Folders the user grants to one conversation through a trusted Host picker.
 * Each folder is an ordinary durable Session grant. The Surface receives its
 * canonical path for display; Provider tools keep their separate projection.
 */
export function createWorkspaceFolderPort(options: {
  readonly storage: CoreStore
  readonly accessStore: WorkspaceAccessStore
  readonly selectDirectory?: () => Promise<string | undefined>
  readonly permissions?: WorkspacePermissions
  readonly isOwnedGrant?: (grant: WorkspaceAccessGrantRecord) => boolean
  readonly runApproval?: WorkspaceFolderPort["runApproval"]
}): WorkspaceFolderPort {
  const { accessStore } = options

  async function activeSessionGrants(sessionId: string): Promise<readonly WorkspaceAccessGrantRecord[]> {
    return (await accessStore.listGrants({ sessionId, state: "active" }))
      .filter((grant) => !options.isOwnedGrant?.(grant) && grant.scope === "session" && (grant.expiresAt === undefined || grant.expiresAt > Date.now()))
      .sort((left, right) => left.createdAt - right.createdAt)
  }

  async function grantRoot(sessionId: string, path: string, effects: readonly WorkspaceFileEffect[], idempotencyKey: string): Promise<WorkspaceFolderReadModel> {
    const root = await inspectWorkspaceRoot(path, effects)
    // Cataloging a selected directory conveys no grant. Do it before changing
    // immutable authorization, so a failed catalog write cannot mask a grant.
    await registerConversationFolder(options.storage, root)
    const grants = await activeSessionGrants(sessionId)
    const retained = grants.find(existing => sameDirectory(existing.root, root) && sameEffects(existing.effects, root.effects))
    for (const existing of grants) {
      if (existing.root.path !== root.path) continue
      if (existing.id === retained?.id) continue
      // Changing access replaces the grant so each record keeps immutable authority.
      await accessStore.revokeGrant({
        grantId: existing.id, expectedRevision: existing.revision, actorId: USER_ACTOR,
        reason: "the user changed folder access", idempotencyKey: `replace:${idempotencyKey}:${existing.id}`, now: Date.now()
      })
    }
    return project(retained ?? await accessStore.createUserGrant({ sessionId, actorId: USER_ACTOR, root, idempotencyKey }))
  }

  return {
    ...(options.permissions === undefined ? {} : {
      readPermissions: options.permissions.read,
      configurePermissions: options.permissions.configure,
    }),
    ...(options.runApproval === undefined ? {} : { runApproval: options.runApproval }),
    canPick: options.selectDirectory !== undefined,
    async listFolders(request): Promise<WorkspaceFolderListing> {
      const folders = request.sessionId === undefined ? [] : await activeSessionGrants(request.sessionId)
      const inConversation = new Set(folders.map((grant) => grant.root.path))
      const seen = new Set<string>()
      const recent: RecentWorkspaceFolderReadModel[] = []
      const userGrants = (await accessStore.listGrants({}))
        .filter((grant) => grant.requestId === undefined && !options.isOwnedGrant?.(grant))
        .sort((left, right) => right.createdAt - left.createdAt)
      for (const grant of userGrants) {
        if (recent.length >= MAX_RECENT) break
        if (inConversation.has(grant.root.path) || seen.has(grant.root.path)) continue
        seen.add(grant.root.path)
        recent.push({ recentRef: grant.id, name: folderName(grant), access: access(grant.effects) })
      }
      const grouped = new Map<string, WorkspaceAccessGrantRecord>()
      for (const grant of folders) {
        const key = JSON.stringify([grant.root.path, grant.root.device, grant.root.inode])
        const previous = grouped.get(key)
        if (previous === undefined || grant.effects.length >= previous.effects.length) grouped.set(key, grant)
      }
      return { folders: [...grouped.values()].map(project), recent }
    },
    async searchFiles(request) {
      if (request.sessionId === undefined) return { hits: [], truncated: false }
      const grants = await activeSessionGrants(request.sessionId)
      if (grants.length === 0) return { hits: [], truncated: false }
      const grouped = new Map<string, WorkspaceAccessGrantRecord>()
      for (const grant of grants) {
        const key = JSON.stringify([grant.root.path, grant.root.device, grant.root.inode])
        if (!grouped.has(key)) grouped.set(key, grant)
      }
      const roots = [...grouped.values()]
      const multiRoot = roots.length > 1
      const needle = request.query.trim().toLowerCase()
      const maxHits = Math.min(Math.max(1, Math.floor(request.limit ?? DEFAULT_SEARCH_LIMIT)), MAX_SEARCH_LIMIT)
      const scored: { readonly score: number; readonly depth: number; readonly hit: WorkspaceFileMentionHit }[] = []
      let visited = 0
      let truncated = false

      for (const grant of roots) {
        let rootReal: string
        try {
          rootReal = await realpath(grant.root.path)
        } catch {
          continue
        }
        const name = folderName(grant)
        const queue: { readonly absolute: string; readonly relative: string; readonly depth: number }[] = [
          { absolute: rootReal, relative: "", depth: 0 }
        ]
        while (queue.length > 0) {
          if (visited >= MAX_SEARCH_VISITED) {
            truncated = true
            break
          }
          const current = queue.shift()!
          let dirents
          try {
            dirents = await readdir(current.absolute, { withFileTypes: true })
          } catch {
            continue
          }
          for (const dirent of dirents) {
            if (visited >= MAX_SEARCH_VISITED) {
              truncated = true
              break
            }
            visited += 1
            if (dirent.name === ".git" || dirent.name === ".DS_Store") continue
            const entryRel = current.relative === "" ? dirent.name : posix.join(current.relative, dirent.name)
            if (dirent.isDirectory()) {
              if (!SKIPPED_SEARCH_DIRS.has(dirent.name) && current.depth < MAX_SEARCH_DEPTH) {
                queue.push({ absolute: resolve(current.absolute, dirent.name), relative: entryRel, depth: current.depth + 1 })
              }
              continue
            }
            let isFile = dirent.isFile()
            if (!isFile && dirent.isSymbolicLink()) {
              try {
                const target = await realpath(resolve(current.absolute, dirent.name))
                if (!isInsideRoot(rootReal, target)) continue
                const info = await stat(target)
                isFile = info.isFile()
              } catch {
                continue
              }
            }
            if (!isFile) continue
            const insertPath = multiRoot ? `${name}/${entryRel}` : entryRel
            let score = 0
            if (needle.length > 0) {
              const lowerName = dirent.name.toLowerCase()
              const lowerInsert = insertPath.toLowerCase()
              if (lowerName === needle) score = 0
              else if (lowerName.startsWith(needle)) score = 1
              else if (lowerName.includes(needle)) score = 2
              else if (lowerInsert.includes(needle)) score = 3
              else continue
            }
            scored.push({
              score,
              depth: current.depth,
              hit: { folderName: name, relativePath: entryRel, name: dirent.name, insertPath }
            })
            if (needle.length === 0 && scored.length >= maxHits * 4) break
          }
        }
      }

      scored.sort(
        (a, b) =>
          a.score - b.score ||
          a.depth - b.depth ||
          a.hit.insertPath.length - b.hit.insertPath.length ||
          a.hit.insertPath.localeCompare(b.hit.insertPath, undefined, { numeric: true, sensitivity: "base" })
      )
      if (scored.length > maxHits) truncated = true
      return { hits: scored.slice(0, maxHits).map((item) => item.hit), truncated }
    },
    async inheritFolders(request) {
      const sourceGrants = await activeSessionGrants(request.sourceSessionId)
      if (sourceGrants.length === 0) return []
      const grouped = new Map<string, WorkspaceAccessGrantRecord>()
      for (const grant of sourceGrants) {
        const key = JSON.stringify([grant.root.path, grant.root.device, grant.root.inode])
        const previous = grouped.get(key)
        if (previous === undefined || grant.effects.length >= previous.effects.length) {
          grouped.set(key, grant)
        }
      }
      const inherited: WorkspaceFolderReadModel[] = []
      for (const grant of grouped.values()) {
        const desiredEffects: readonly WorkspaceFileEffect[] =
          request.mode === "read" ? ["read"] : grant.effects
        try {
          const current = await inspectWorkspaceRoot(grant.root.path, desiredEffects)
          if (!sameDirectory(grant.root, current)) continue
          const created = await run(request.targetSessionId, () =>
            grantRoot(
              request.targetSessionId,
              grant.root.path,
              desiredEffects,
              `${request.idempotencyKey}:${grant.id}`
            )
          )
          inherited.push(created)
        } catch {
          // Skip folders that vanished or became inaccessible since the original grant.
          continue
        }
      }
      return inherited
    },
    async grantFolder(request) {
      if (options.selectDirectory === undefined) throw new Error("this Host cannot open a folder picker")
      const path = await options.selectDirectory()
      if (path === undefined) return undefined
      return await run(request.sessionId, () => grantRoot(request.sessionId, path, effectsFor(request.access), request.idempotencyKey))
    },
    async regrantFolder(request) {
      const source = await accessStore.getGrant(request.recentRef)
      if (source === null || source.requestId !== undefined || options.isOwnedGrant?.(source)) throw new Error("recent folder is unavailable")
      const current = await inspectWorkspaceRoot(source.root.path, source.effects)
      if (current.device !== source.root.device || current.inode !== source.root.inode) {
        throw new Error("the folder changed since it was last used; add it again")
      }
      return await run(request.sessionId, () => grantRoot(request.sessionId, source.root.path, source.effects, request.idempotencyKey))
    },
    async setFolderAccess(request) {
      return await run(request.sessionId, async () => {
        const grant = await accessStore.getGrant(request.grantId)
        if (grant === null || grant.sessionId !== request.sessionId || options.isOwnedGrant?.(grant)) {
          throw new Error("folder is not part of this conversation")
        }
        if (grant.state !== "active") throw new Error("folder is no longer active")
        return await grantRoot(request.sessionId, grant.root.path, effectsFor(request.access), request.idempotencyKey)
      })
    },
    async revokeFolder(request) {
      return await run(request.sessionId, async () => {
      const grant = await accessStore.getGrant(request.grantId)
      if (grant === null || grant.sessionId !== request.sessionId) throw new Error("folder is not part of this conversation")
      if (grant.state !== "active") return
      // Owned and Turn grants remain individually revocable for descendant and
      // recovery fences; only user-visible Session folders represent a group.
      const candidates = options.isOwnedGrant?.(grant) || grant.scope !== "session"
        ? [grant]
        : await activeSessionGrants(request.sessionId)
      for (const existing of candidates) {
        if (!sameDirectory(existing.root, grant.root)) continue
        await accessStore.revokeGrant({
          grantId: existing.id, expectedRevision: existing.revision, actorId: USER_ACTOR,
          reason: "the user removed the folder", idempotencyKey: `${request.idempotencyKey}:${existing.id}`, now: Date.now()
        })
      }
      })
    }
  }
  async function run<T>(sessionId: string, action: () => Promise<T>): Promise<T> {
    return options.permissions === undefined ? await action() : await options.permissions.run(sessionId, action)
  }
}

export function effectsFor(access: WorkspaceFolderAccess): readonly WorkspaceFileEffect[] {
  return access === "read" ? ["read"] : ["read", "write", "create", "remove"]
}

function access(effects: readonly WorkspaceFileEffect[]): WorkspaceFolderAccess {
  return effects.some((effect) => effect !== "read") ? "read_write" : "read"
}

function sameEffects(left: readonly WorkspaceFileEffect[], right: readonly WorkspaceFileEffect[]): boolean {
  return left.length === right.length && left.every((effect, index) => effect === right[index])
}

function folderName(grant: WorkspaceAccessGrantRecord): string {
  return basename(grant.root.path) || grant.root.path
}

function project(grant: WorkspaceAccessGrantRecord): WorkspaceFolderReadModel {
  return { grantId: grant.id, name: folderName(grant), displayPath: grant.root.path, access: access(grant.effects) }
}
