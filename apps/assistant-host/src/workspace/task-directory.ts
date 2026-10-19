import { randomUUID } from "node:crypto"
import { lstat, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import type { CoreStore } from "@wanex/storage"
import { workspaceUserGrantId, type WorkspaceAccessStore, type WorkspaceAccessGrantRecord } from "./access.js"
import { inspectWorkspaceRoot } from "./access-coordinator.js"
import { condition, digest, json, opaque } from "./store.js"
import type { RootIdentity, WorkspaceTaskDirectoryBinding } from "./model.js"

const EFFECTS = ["read", "write", "create", "remove"] as const
const MARKER = ".wanex-task-owner"

/** Private Host allocation, deliberately separate from project registration. */
export function createTaskDirectoryManager(options: {
  readonly storage: CoreStore
  readonly accessStore: WorkspaceAccessStore
  readonly hostId: string
  readonly directory: string
}) {
  if (!isAbsolute(options.directory) || options.directory.includes("\0")) throw new Error("task directory must be an absolute Host path")
  const keyFor = (sessionId: string) => `assistant.workspace.${opaque(options.hostId)}.task.${digest(opaque(sessionId))}`
  const ownsGrant = (grant: WorkspaceAccessGrantRecord) => grant.hostId === options.hostId && grant.id === workspaceUserGrantId(options.hostId, grant.sessionId, keyFor(grant.sessionId))
  const pending = new Map<string, Promise<WorkspaceTaskDirectoryBinding>>()
  async function allocate(sessionId: string) {
    const key = keyFor(sessionId)
    let entry = await options.storage.getConfigEntry(key)
    if (entry === null) {
      if (await options.accessStore.getGrant(workspaceUserGrantId(options.hostId, sessionId, key)) !== null) throw new Error("task directory allocation is missing; existing authority cannot be replaced")
      await mkdir(options.directory, { recursive: true, mode: 0o700 })
      const parent = await inspectWorkspaceRoot(options.directory, EFFECTS)
      const intent = { state: "preparing", sessionId, parent, token: randomUUID() }
      const saved = await options.storage.compareAndApplyConfigMutations({ conditions: [{ key, expectedRevision: null }], puts: [{ key, value: json(intent) }], deletes: [] })
      entry = saved.kind === "applied" ? saved.entries.find((item) => item.key === key)! : await options.storage.getConfigEntry(key)
    }
    if (entry === null) throw new Error("task directory intent disappeared")
    const value = entry.value as unknown as { state: string; sessionId: string; parent: RootIdentity; token: string; root?: RootIdentity }
    if (value.sessionId !== sessionId || !/^[a-f0-9-]{36}$/u.test(value.token) || !["preparing", "ready"].includes(value.state)) throw new Error("task directory intent is invalid")
    const parent = await inspectWorkspaceRoot(options.directory, EFFECTS)
    if (parent.path !== value.parent.path || parent.device !== value.parent.device || parent.inode !== value.parent.inode) throw new Error("task directory parent identity changed")
    const path = join(parent.path, `task-${value.token}`)
    if (value.state === "preparing") {
      let created = false
      try { await mkdir(path, { mode: 0o700 }); created = true } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
      }
      // An unmarked allocation is preserved for inspection, never silently adopted.
      if (created) await writeFile(join(path, MARKER), value.token, { flag: "wx", mode: 0o600 })
    }
    if (await realpath(path) !== path || !(await stat(path)).isDirectory() || !(await lstat(join(path, MARKER))).isFile() || await readFile(join(path, MARKER), "utf8") !== value.token) throw new Error("task directory ownership changed")
    const root = await inspectWorkspaceRoot(path, EFFECTS)
    if (value.state === "ready" && (value.root?.path !== root.path || value.root.device !== root.device || value.root.inode !== root.inode)) throw new Error("task directory identity changed")
    if (value.state === "preparing") {
      const saved = await options.storage.compareAndApplyConfigMutations({ conditions: [{ key, expectedRevision: entry.revision }], puts: [{ key, value: json({ ...value, state: "ready", root }) }], deletes: [] })
      if (saved.kind !== "applied") throw new Error("task directory allocation conflicted")
    }
    const grant = await options.accessStore.createUserGrant({ sessionId, actorId: "assistant-user", root, idempotencyKey: key })
    if (grant.state !== "active") throw new Error("task directory access was revoked")
    const ready = await options.storage.getConfigEntry(key)
    if (ready === null) throw new Error("task directory intent disappeared")
    return { sessionId, grantId: grant.id, root, condition: condition(key, ready) }
  }
  return {
    ownsGrant,
    async assert(binding: WorkspaceTaskDirectoryBinding): Promise<void> {
      const key = keyFor(binding.sessionId)
      const entry = await options.storage.getConfigEntry(key)
      if (entry === null || binding.condition.key !== key || entry.revision !== binding.condition.expectedRevision || digest(entry.value) !== binding.condition.expectedValueDigest) throw new Error("task directory allocation is missing or changed")
      const value = entry.value as unknown as { state: string; sessionId: string; token: string; parent: RootIdentity; root: RootIdentity }
      if (value.state !== "ready" || value.sessionId !== binding.sessionId || digest(value.root) !== digest(binding.root)) throw new Error("task directory binding is invalid")
      const parent = await inspectWorkspaceRoot(options.directory, EFFECTS)
      if (parent.path !== value.parent.path || parent.device !== value.parent.device || parent.inode !== value.parent.inode || join(parent.path, `task-${value.token}`) !== binding.root.path) throw new Error("task directory parent identity changed")
      if (await realpath(binding.root.path) !== binding.root.path || !(await lstat(join(binding.root.path, MARKER))).isFile() || await readFile(join(binding.root.path, MARKER), "utf8") !== value.token) throw new Error("task directory ownership changed")
      const root = await inspectWorkspaceRoot(binding.root.path, EFFECTS)
      if (digest(root) !== digest(binding.root)) throw new Error("task directory identity changed")
      const grant = await options.accessStore.getGrant(binding.grantId)
      if (grant === null || !ownsGrant(grant) || grant.sessionId !== binding.sessionId || digest(grant.root) !== digest(root) || grant.state !== "active" || (grant.expiresAt !== undefined && grant.expiresAt <= Date.now())) throw new Error("task directory access was revoked or changed")
    },
    async prepare(sessionId: string) {
      opaque(sessionId)
      const existing = pending.get(sessionId)
      if (existing !== undefined) return await existing
      const operation = allocate(sessionId)
      pending.set(sessionId, operation)
      try { return await operation } finally { pending.delete(sessionId) }
    }
  }
}
