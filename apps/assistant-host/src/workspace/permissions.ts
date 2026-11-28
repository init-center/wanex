import { isAbsolute } from "node:path"
import type { ConfigureWorkspacePermissionsRequest, WorkspaceExecutionPermissionsReadModel, WorkspacePermissionsReadModel, WorkspacePermissionPreset, WorkspaceNetworkApproval } from "@wanex/assistant"
import type { ConfigEntryRecord, CoreStore } from "@wanex/storage"
import type { SessionTurnAdmissionCondition } from "@wanex/protocol"
import { condition, digest, json, normalizeRoots, opaque, putChecked } from "./store.js"

export interface WorkspacePermissionSnapshot {
  readonly sessionId: string
  readonly preset: WorkspacePermissionPreset
  readonly network: WorkspaceNetworkApproval
  readonly ceilingDigest: string
}

export async function createWorkspacePermissions(options: {
  readonly storage: CoreStore
  readonly hostId: string
  readonly fullAccessRoots?: readonly string[]
  readonly permissionCeiling?: WorkspacePermissionPreset
  readonly filesystemEnforcement?: "library_guard" | "os"
  readonly commandExecution?: "os"
  readonly commandNetworkEnforcement?: "none" | "os"
}) {
  const hostId = opaque(options.hostId)
  const paths = [...(options.fullAccessRoots ?? [])]
  if (paths.some((path) => !isAbsolute(path) || path.includes("\0"))) throw new Error("full-access ceiling must contain absolute Host paths")
  const fullAccessRoots = await normalizeRoots(paths.map((path, index) => ({ id: `ceiling_${index}`, path })))
  const presets = ["read_only", "workspace_edit", "full_access"] as const
  const ceiling = options.permissionCeiling ?? (paths.length === 0 ? "workspace_edit" : "full_access")
  if (!presets.includes(ceiling) || (ceiling === "full_access" && paths.length === 0)) throw new Error("workspace permission ceiling is invalid")
  const allowedPresets = presets.slice(0, presets.indexOf(ceiling) + 1)
  const ceilingDigest = digest({ hostId, fullAccessRoots, ceiling })
  const filesystemEnforcement = options.filesystemEnforcement ?? "library_guard"
  const commandExecution = options.commandExecution
  const commandNetworkEnforcement =
    options.commandNetworkEnforcement ?? (commandExecution === "os" ? "os" : "none")
  const tails = new Map<string, Promise<void>>()
  const key = (sessionId: string) => `assistant.workspace.${hostId}.permissions.${digest(opaque(sessionId))}`
  const contextPrefix = `assistant.workspace.${hostId}.permission-context.`
  const defaults: Omit<WorkspacePermissionSnapshot, "sessionId"> = { preset: ceiling === "read_only" ? "read_only" : "workspace_edit", network: "selected_routes", ceilingDigest }
  function parse(input: ConfigEntryRecord["value"] | undefined): Omit<WorkspacePermissionSnapshot, "sessionId"> {
    if (input === undefined) return defaults
    if (input === null || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 3) throw new Error("workspace permission configuration is malformed")
    const value = input as unknown as WorkspacePermissionSnapshot
    if (!allowedPresets.includes(value.preset) || value.network !== "selected_routes" || value.ceilingDigest !== ceilingDigest) throw new Error("workspace permission configuration is invalid or Host ceiling changed")
    return value
  }
  function execution(preset: WorkspacePermissionPreset): WorkspaceExecutionPermissionsReadModel {
    const commandsAvailable = commandExecution === "os"
    return {
      fileSystem: {
        mode: preset === "read_only" ? "read_only" : "workspace_write",
        scope: "authorized_roots",
        enforcement: filesystemEnforcement,
      },
      commands: {
        available: commandsAvailable,
        mode: commandsAvailable ? preset === "read_only" ? "read_only" : "workspace_write" : "unavailable",
        scope: "selected_root",
        programPolicy: commandsAvailable ? preset === "full_access" ? "unrestricted" : "exact" : "unavailable",
        enforcement: commandsAvailable ? "os" : "none",
      },
      network: {
        approval: commandsAvailable && preset !== "read_only" ? "unrestricted" : "selected_routes",
        commandAccess:
          commandsAvailable && (preset !== "read_only" || commandNetworkEnforcement !== "os")
            ? "unrestricted"
            : "denied",
      },
      approval: {
        reviewer: "user",
        outOfScope: preset === "full_access" ? "auto_within_host_ceiling" : "ask",
      },
    }
  }
  async function snapshot(sessionId: string): Promise<{ snapshot: WorkspacePermissionSnapshot; condition: SessionTurnAdmissionCondition }> {
    const entry = await options.storage.getConfigEntry(key(sessionId))
    return { snapshot: { ...parse(entry?.value), sessionId: opaque(sessionId) }, condition: condition(key(sessionId), entry) }
  }
  async function lock<T>(sessionId: string, action: () => Promise<T>): Promise<T> {
    const previous = tails.get(sessionId) ?? Promise.resolve()
    let release!: () => void
    const tail = new Promise<void>((resolve) => { release = resolve })
    tails.set(sessionId, tail)
    await previous
    try { return await action() } finally { release(); if (tails.get(sessionId) === tail) tails.delete(sessionId) }
  }
  async function run<T>(sessionId: string, action: () => Promise<T>, inheritedSessionId?: string | readonly string[]): Promise<T> {
    // Deterministic lock order makes inherited work share revocation with its source.
    const inherited = inheritedSessionId === undefined ? [] : typeof inheritedSessionId === "string" ? [inheritedSessionId] : inheritedSessionId
    const subjects = [...new Set([opaque(sessionId), ...inherited.map(opaque)])].sort()
    const enter = (index: number): Promise<T> => index === subjects.length ? action() : lock(subjects[index]!, () => enter(index + 1))
    return await enter(0)
  }
  async function boundSnapshots(conditions: readonly SessionTurnAdmissionCondition[] | undefined, fallback: WorkspacePermissionSnapshot): Promise<readonly WorkspacePermissionSnapshot[]> {
    const references = conditions?.filter(item => item.key.startsWith(contextPrefix)) ?? []
    if (references.length === 0) return [fallback]
    if (references.length !== 1) throw new Error("workspace permission ancestry is ambiguous")
    const entry = await options.storage.getConfigEntry(references[0]!.key)
    if (entry === null || entry.key !== `${contextPrefix}${digest(entry.value)}` || !Array.isArray(entry.value) || entry.value.length === 0 || entry.value.length > 8) throw new Error("workspace permission ancestry is missing or corrupt")
    const snapshots = entry.value as unknown as readonly WorkspacePermissionSnapshot[]
    const ids = new Set<string>()
    for (const item of snapshots) {
      if (ids.has(opaque(item.sessionId)) || item.ceilingDigest !== ceilingDigest || !allowedPresets.includes(item.preset) || item.network !== "selected_routes") throw new Error("workspace permission ancestry is invalid")
      ids.add(item.sessionId)
    }
    if (!snapshots.some(item => digest(item) === digest(fallback))) throw new Error("workspace permission ancestry lost its source binding")
    return snapshots
  }
  async function effectiveMany(sessionId: string, snapshots: readonly WorkspacePermissionSnapshot[]): Promise<WorkspacePermissionSnapshot> {
    if (snapshots.length === 0 || snapshots.length > 8) throw new Error("workspace permission ancestry is invalid")
    const rank = (preset: WorkspacePermissionPreset) => presets.indexOf(preset)
    const current = (await snapshot(sessionId)).snapshot
    const limits: WorkspacePermissionPreset[] = [current.preset]
    for (const admitted of snapshots) {
      if (admitted.ceilingDigest !== ceilingDigest || !allowedPresets.includes(admitted.preset)) throw new Error("workspace permission Host ceiling changed")
      limits.push(admitted.preset, (await snapshot(opaque(admitted.sessionId))).snapshot.preset)
    }
    return { sessionId, preset: limits.sort((a, b) => rank(a) - rank(b))[0]!, network: "selected_routes", ceilingDigest }
  }
  return {
    ceilingDigest, fullAccessRoots, snapshot, run, boundSnapshots, effectiveMany, execution,
    async inherit(sessionId: string, conditions: readonly SessionTurnAdmissionCondition[] | undefined, fallback: WorkspacePermissionSnapshot): Promise<readonly SessionTurnAdmissionCondition[]> {
      const parents = await boundSnapshots(conditions, fallback)
      const child = parents.some(item => item.sessionId === sessionId) ? undefined : await snapshot(sessionId)
      const snapshots = [...parents, ...(child === undefined ? [] : [child.snapshot])]
      if (snapshots.length > 8) throw new Error("workspace permission ancestry exceeds eight Sessions")
      const value = json(snapshots), contextKey = `${contextPrefix}${digest(value)}`
      await options.storage.compareAndApplyConfigMutations({ conditions: [{ key: contextKey, expectedRevision: null }], puts: [{ key: contextKey, value }], deletes: [] })
      const entry = await options.storage.getConfigEntry(contextKey)
      if (entry === null || digest(entry.value) !== digest(value)) throw new Error("workspace permission ancestry write failed")
      return [...(conditions?.filter(item => item.key.startsWith(`assistant.workspace.${hostId}.permissions.`)) ?? []), ...(child === undefined ? [] : [child.condition]), condition(contextKey, entry)]
    },
    async read(sessionId?: string): Promise<WorkspacePermissionsReadModel> {
      const entry = sessionId === undefined ? null : await options.storage.getConfigEntry(key(sessionId))
      const settings = parse(entry?.value)
      return {
        hostId,
        revision: entry?.revision ?? null,
        preset: settings.preset,
        network: settings.network,
        allowedPresets,
        reviewer: "user",
        enforcement: filesystemEnforcement,
        execution: execution(settings.preset),
      }
    },
    async configure(request: ConfigureWorkspacePermissionsRequest & { sessionId: string }): Promise<void> {
      if (request.hostId !== hostId) throw new Error("workspace permission Host mismatch")
      if (request.preset === "full_access" && (fullAccessRoots.length === 0 || request.confirmFullAccess !== true)) throw new Error("full access requires Host support and explicit confirmation")
      await run(request.sessionId, async () => {
        const value = { preset: request.preset, network: "selected_routes", ceilingDigest }
        parse(json(value))
        await putChecked(options.storage, key(request.sessionId), json(value), request.expectedRevision)
      })
    },
    async effective(sessionId: string, admitted: WorkspacePermissionSnapshot): Promise<WorkspacePermissionSnapshot> {
      return await effectiveMany(sessionId, [admitted])
    }
  }
}
export type WorkspacePermissions = Awaited<ReturnType<typeof createWorkspacePermissions>>
