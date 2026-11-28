import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import { createWorkspacePermissions } from "../src/workspace/permissions.js"
import { WorkspaceAccessCoordinator } from "../src/workspace/access-coordinator.js"
import { createWorkspaceAccessStore } from "../src/workspace/access.js"
import { LocalToolPermissionPolicy } from "../src/provider/tool-permission.js"
import { digest, json } from "../src/workspace/store.js"
import type { WorkspaceGeneration } from "../src/workspace/model.js"
import type { ToolDefinition, ToolInvocation, ToolPermissionRequest } from "@wanex/runtime/tools"

const directories: string[] = [], stores: StorageTestStore[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  while (stores.length) await stores.pop()!.dispose()
  while (directories.length) await rm(directories.pop()!, { recursive: true, force: true })
})
async function fixture(full = false, readOnly = false) {
  const directory = await mkdtemp(join(tmpdir(), "wanex-permissions-")); directories.push(directory)
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "oneshot", storeDir: join(directory, "store"), serviceBin: join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`) }); stores.push(storage)
  const options = { storage, hostId: "host-permissions", ...(full ? { fullAccessRoots: [directory] } : {}), ...(readOnly ? { permissionCeiling: "read_only" as const } : {}) }
  return { storage, options, permissions: await createWorkspacePermissions(options) }
}
it("defaults to scoped editing, separates service approval, and persists exact Host settings", async () => {
  const { options, permissions } = await fixture()
  const initial = await permissions.read("session")
  expect(initial).toMatchObject({
    revision: null,
    preset: "workspace_edit",
    allowedPresets: ["read_only", "workspace_edit"],
    reviewer: "user",
    enforcement: "library_guard",
    execution: {
      fileSystem: { mode: "workspace_write", scope: "authorized_roots", enforcement: "library_guard" },
      commands: { available: false, mode: "unavailable", scope: "selected_root", programPolicy: "unavailable", enforcement: "none" },
      network: { approval: "selected_routes", commandAccess: "denied" },
      approval: { reviewer: "user", outOfScope: "ask" },
    },
  })
  await permissions.configure({ hostId: initial.hostId, sessionId: "session", expectedRevision: null, preset: "read_only" })
  expect(await (await createWorkspacePermissions(options)).read("session")).toMatchObject({ revision: 1, preset: "read_only", network: "selected_routes" })
  expect((await permissions.read("other-session")).preset).toBe("workspace_edit")
})
it("rejects forged Host, unsupported full access, stale revisions and missing confirmation", async () => {
  const { permissions } = await fixture(true)
  const request = { hostId: "host-permissions", sessionId: "session", expectedRevision: null, preset: "full_access" as const }
  await expect(permissions.configure(request)).rejects.toThrow("explicit confirmation")
  await expect(permissions.configure({ ...request, hostId: "other", confirmFullAccess: true })).rejects.toThrow("Host mismatch")
  await permissions.configure({ ...request, confirmFullAccess: true })
  await expect(permissions.configure({ ...request, preset: "read_only" })).rejects.toThrow("conflict")
  const limited = await fixture()
  await expect(limited.permissions.configure({ ...request, confirmFullAccess: true })).rejects.toThrow("Host support")
})
it("projects the selected preset into separate file, command, network and approval rules", async () => {
  const { options } = await fixture(true)
  const permissions = await createWorkspacePermissions({
    ...options,
    filesystemEnforcement: "os",
    commandExecution: "os",
  })
  const initial = await permissions.read("session")
  expect(initial.execution).toEqual({
    fileSystem: { mode: "workspace_write", scope: "authorized_roots", enforcement: "os" },
    commands: { available: true, mode: "workspace_write", scope: "selected_root", programPolicy: "exact", enforcement: "os" },
    network: { approval: "unrestricted", commandAccess: "unrestricted" },
    approval: { reviewer: "user", outOfScope: "ask" },
  })
  await permissions.configure({
    hostId: options.hostId,
    sessionId: "session",
    expectedRevision: null,
    preset: "full_access",
    confirmFullAccess: true,
  })
  expect((await permissions.read("session")).execution).toEqual({
    fileSystem: { mode: "workspace_write", scope: "authorized_roots", enforcement: "os" },
    commands: { available: true, mode: "workspace_write", scope: "selected_root", programPolicy: "unrestricted", enforcement: "os" },
    network: { approval: "unrestricted", commandAccess: "unrestricted" },
    approval: { reviewer: "user", outOfScope: "auto_within_host_ceiling" },
  })

  const partialNet = await createWorkspacePermissions({
    ...options,
    filesystemEnforcement: "os",
    commandExecution: "os",
    commandNetworkEnforcement: "none",
  })
  await partialNet.configure({
    hostId: options.hostId,
    sessionId: "ro-partial",
    expectedRevision: null,
    preset: "read_only",
  })
  expect((await partialNet.read("ro-partial")).execution).toMatchObject({
    commands: { available: true, mode: "read_only", enforcement: "os" },
    network: { approval: "selected_routes", commandAccess: "unrestricted" },
  })
})
it("never widens an admitted snapshot, applies narrowing, and fails closed on changed ceilings", async () => {
  const { options, permissions } = await fixture(true)
  const admitted = (await permissions.snapshot("session")).snapshot
  await permissions.configure({ hostId: options.hostId, sessionId: "session", expectedRevision: null, preset: "full_access", confirmFullAccess: true })
  expect((await permissions.effective("session", admitted)).preset).toBe("workspace_edit")
  const full = (await permissions.snapshot("session")).snapshot
  await permissions.configure({ hostId: options.hostId, sessionId: "session", expectedRevision: 1, preset: "read_only" })
  expect(await permissions.effective("session", full)).toMatchObject({ preset: "read_only", network: "selected_routes" })
  const changed = await createWorkspacePermissions({ storage: options.storage, hostId: options.hostId })
  await expect(changed.read("session")).rejects.toThrow("ceiling changed")
})
it("acknowledges narrowing only after the entered transaction settles, and gates following operations", async () => {
  const { permissions, options } = await fixture()
  let release!: () => void, entered!: () => void
  const started = new Promise<void>((resolve) => { entered = resolve })
  const blocked = new Promise<void>((resolve) => { release = resolve })
  const events: string[] = []
  const mutation = permissions.run("session", async () => { entered(); await blocked; events.push("settled") })
  await started
  const change = permissions.configure({ hostId: options.hostId, sessionId: "session", expectedRevision: null, preset: "read_only" }).then(() => { events.push("acknowledged") })
  const following = permissions.run("session", async () => { events.push((await permissions.read("session")).preset) })
  expect(events).toEqual([])
  release(); await mutation; await change; await following
  expect(events).toEqual(["settled", "acknowledged", "read_only"])
})
it("enforces a read-only Server ceiling even for explicit client requests", async () => {
  const { permissions, options } = await fixture(false, true)
  expect(await permissions.read()).toMatchObject({ preset: "read_only", allowedPresets: ["read_only"] })
  await expect(permissions.configure({ hostId: options.hostId, sessionId: "session", expectedRevision: null, preset: "workspace_edit" })).rejects.toThrow("configuration is invalid")
})
it("inherits live restrictions from the admitting Session, not just its frozen preset", async () => {
  const { permissions, options } = await fixture()
  const parent = (await permissions.snapshot("parent")).snapshot
  await permissions.configure({ hostId: options.hostId, sessionId: "parent", expectedRevision: null, preset: "read_only" })
  expect((await permissions.effective("child", parent)).preset).toBe("read_only")
  expect((await permissions.read("child")).preset).toBe("workspace_edit")
})
it("makes inherited transactions join source-Session revocation before acknowledgement", async () => {
  const { permissions, options } = await fixture()
  let entered!: () => void, release!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const blocked = new Promise<void>(resolve => { release = resolve })
  const events: string[] = []
  const child = permissions.run("child", async () => { entered(); await blocked; events.push("child settled") }, "parent")
  await started
  const narrowing = permissions.configure({ hostId: options.hostId, sessionId: "parent", expectedRevision: null, preset: "read_only" }).then(() => { events.push("parent revoked") })
  expect(events).toEqual([])
  release(); await child; await narrowing
  expect(events).toEqual(["child settled", "parent revoked"])
})
it("freezes every inheritance level, preserves it across restart, and rejects corrupt ancestry", async () => {
  const { permissions, options, storage } = await fixture(true)
  await permissions.configure({ hostId: options.hostId, sessionId: "parent", expectedRevision: null, preset: "full_access", confirmFullAccess: true })
  const parent = await permissions.snapshot("parent")
  await permissions.configure({ hostId: options.hostId, sessionId: "child", expectedRevision: null, preset: "read_only" })
  const childConditions = await permissions.inherit("child", [parent.condition], parent.snapshot)
  const grandchildConditions = await permissions.inherit("grandchild", childConditions, parent.snapshot)
  const frozen = await permissions.boundSnapshots(grandchildConditions, parent.snapshot)
  expect(frozen.map(item => [item.sessionId, item.preset])).toEqual([["parent", "full_access"], ["child", "read_only"], ["grandchild", "workspace_edit"]])
  await permissions.configure({ hostId: options.hostId, sessionId: "child", expectedRevision: 1, preset: "full_access", confirmFullAccess: true })
  const restarted = await createWorkspacePermissions(options)
  expect(await restarted.boundSnapshots(grandchildConditions, parent.snapshot)).toEqual(frozen)
  expect((await restarted.effectiveMany("grandchild", frozen)).preset).toBe("read_only")
  const context = grandchildConditions.find(item => item.key.includes(".permission-context."))!
  const entry = (await storage.getConfigEntry(context.key))!
  await storage.compareAndApplyConfigMutations({ conditions: [{ key: entry.key, expectedRevision: entry.revision }], puts: [{ key: entry.key, value: [] }], deletes: [] })
  await expect(restarted.boundSnapshots(grandchildConditions, parent.snapshot)).rejects.toThrow("missing or corrupt")
})

it("bounds ancestry without changing existing bindings or leaving locks held after failure", async () => {
  const { permissions } = await fixture()
  const parent = await permissions.snapshot("parent")
  let conditions = [parent.condition]
  for (let i = 1; i < 8; i++) conditions = [...await permissions.inherit(`child-${i}`, conditions, parent.snapshot)]
  await expect(permissions.inherit("too-deep", conditions, parent.snapshot)).rejects.toThrow("eight Sessions")
  expect(await permissions.boundSnapshots(conditions, parent.snapshot)).toHaveLength(8)
  await expect(permissions.run("child", async () => { throw new Error("failed operation") }, ["parent", "ancestor"])).rejects.toThrow("failed operation")
  expect(await permissions.run("parent", async () => "released", ["child", "ancestor"])).toBe("released")
})

it("does not invoke a tool cancelled while waiting for an ancestor authorization lock", async () => {
  const { permissions, storage, options } = await fixture()
  const parent = await permissions.snapshot("parent")
  const inherited = await permissions.inherit("child", [parent.condition], parent.snapshot)
  const generation = { hostId: options.hostId, permissions: parent.snapshot } as WorkspaceGeneration
  const value = json(generation), key = `assistant.workspace.${options.hostId}.generation.${digest(value)}`
  await storage.putConfig(key, value)
  vi.spyOn(storage, "getSessionTurn").mockResolvedValue({ executionBinding: { admissionConditions: [...inherited, { key }] } } as unknown as NonNullable<Awaited<ReturnType<typeof storage.getSessionTurn>>>)
  const coordinator = new WorkspaceAccessCoordinator({ hostId: options.hostId, storage, accessStore: createWorkspaceAccessStore(storage, { hostId: options.hostId }), basePolicy: new LocalToolPermissionPolicy(), permissions })
  let release!: () => void, queued!: () => void
  const blocked = new Promise<void>(resolve => { release = resolve })
  const hasQueued = new Promise<void>(resolve => { queued = resolve })
  const holder = permissions.run("parent", () => blocked)
  const run = permissions.run
  vi.spyOn(permissions, "run").mockImplementation(async (sessionId, action, related) => { queued(); return await run(sessionId, action, related) })
  const signal = new AbortController()
  const invoked = vi.fn(async () => "should not run")
  const tool: ToolDefinition = {
    name: "workspace_apply_changeset", description: "guard fixture", inputSchema: { type: "object" }, risk: "mutating", idempotent: false, concurrency: "exclusive", resultMode: "immediate",
    runtimeBinding: { implementationId: "test.cancelled-guard", implementationRevision: "1" }, invoke: async () => { throw new Error("unexpected invocation") }
  }
  const invocation: ToolInvocation = {
    principalId: "principal", sessionId: "child", inputId: "input", turnId: "turn", attemptId: "attempt", toolCallId: "call", toolName: tool.name, input: {}, idempotencyKey: "cancelled-guard", signal: signal.signal,
    resources: { publish: async () => { throw new Error("unexpected resource publication") }, reference: async () => { throw new Error("unexpected resource read") } }
  }
  const operation = coordinator.runTool(generation, tool, invocation, invoked)
  const rejected = expect(operation).rejects.toThrow("workspace operation cancelled")
  try { await hasQueued; signal.abort() } finally { release() }
  await holder; await rejected
  expect(invoked).not.toHaveBeenCalled()
})

it("preserves selected media policy without granting files to a Turn that has no Workspace binding", async () => {
  const { permissions, storage, options } = await fixture()
  vi.spyOn(storage, "getSessionTurn").mockResolvedValue({ executionBinding: { admissionConditions: [] } } as unknown as NonNullable<Awaited<ReturnType<typeof storage.getSessionTurn>>>)
  const coordinator = new WorkspaceAccessCoordinator({ hostId: options.hostId, storage, accessStore: createWorkspaceAccessStore(storage, { hostId: options.hostId }), basePolicy: new LocalToolPermissionPolicy(), permissions })
  const media: ToolPermissionRequest = {
    principalId: "principal", sessionId: "background", turnId: "turn", inputId: "input", attemptId: "attempt",
    call: { id: "image-part", type: "tool_call", toolCallId: "image", toolName: "image_generate", input: { prompt: "generate" } },
    descriptor: { name: "image_generate", description: "selected media route", inputSchema: { type: "object" }, risk: "external", idempotent: true, concurrency: "exclusive", resultMode: "deferred", requiredCapabilities: [{ operation: "image.generate", inputModalities: ["text"], outputModalities: ["image"], features: [] }] }
  }
  expect(await coordinator.authorize(media)).toEqual({ status: "allow", reason: "assistant_local_image_generation_tool" })
  expect(await coordinator.authorize({ ...media, descriptor: { ...media.descriptor, name: "unknown_external" } })).toEqual({ status: "deny", reason: "assistant_local_tool_not_allowed" })
  await expect(coordinator.authorize({ ...media, descriptor: { ...media.descriptor, name: "workspace_apply_changeset", risk: "mutating" } })).rejects.toThrow("bound generation")
})
