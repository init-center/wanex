import { execFile } from "node:child_process"
import { link, chmod, stat, readdir, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir, userInfo } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { sha256Text, type ChangeSet } from "../src/changesets/index.js"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import { WorkspaceRuntime, WorkspaceTransactionFailedError, type WorkspaceMutationIdentity } from "../src/index.js"
import {
  createWorkspaceTestExecution,
  disposeWorkspaceTestExecution
} from "./execution.js"

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`
)

const tempDirs: string[] = []
const clients: StorageTestStore[] = []
const execFileAsync = promisify(execFile)

afterEach(async () => {
  vi.restoreAllMocks()
  await disposeWorkspaceTestExecution()
  while (clients.length > 0) await clients.pop()?.dispose()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  }
})

describe("@wanex/workspace transaction runtime", () => {
  it.runIf(process.platform === "darwin")("uses native access preservation for edits and current system metadata for deletion restoration", async () => {
    const { rootDir, runtime, client, executionScope } = await createRuntime()
    const path = join(rootDir, "note.md")
    const before = "# 山湖\n\n原有内容。\n", after = before + "新增总结。\n"
    const macl = "0100" + "11".repeat(16) + "00".repeat(54)
    await writeFile(path, before, { mode: 0o640 })
    await execFileAsync("/usr/bin/xattr", ["-wx", "com.apple.macl", macl, path])
    const readMacl = async () => (await execFileAsync("/usr/bin/xattr", ["-px", "com.apple.macl", path])).stdout.replace(/\s/g, "").toLowerCase()
    const initial = await readdir(rootDir)
    const changeSet = { id: "cs_macl", changes: [{ path: "note.md", kind: "update" as const, baseSha256: sha256Text(before), edits: [{ oldText: "原有内容。\n", newText: "原有内容。\n新增总结。\n" }] }] }
    const prepared = await runtime.prepareChangeSet({ changeSet })
    expect(await readdir(rootDir)).toEqual(initial)
    expect(prepared.changeSet.changes[0]).toMatchObject({ metadataPolicy: "platform-v1", baseAttributes: {}, targetAttributes: {} })
    const applied = await runtime.applyChangeSet({ changeSet, mutation: mutation("macl_apply") })
    expect(applied.receipt.status).toBe("applied")
    expect(await readFile(path, "utf8")).toBe(after)
    expect(await readMacl()).toBe(macl)
    const restarted = new WorkspaceRuntime({ rootDir, storage: client, serviceBin, executionScope, workspaceId: "workspace_test", principalId: "agent_test" })
    await restarted.undoChangeSet({ changeSetId: changeSet.id, mutation: mutation("macl_undo") })
    expect(await readFile(path, "utf8")).toBe(before)
    expect(await readMacl()).toBe(macl)
    await restarted.reapplyChangeSet({ changeSetId: changeSet.id, mutation: mutation("macl_reapply") })
    expect(await readFile(path, "utf8")).toBe(after)
    expect(await readMacl()).toBe(macl)
    await restarted.applyChangeSet({ changeSet: { id: "cs_macl_delete", changes: [{ path: "note.md", kind: "delete", baseSha256: sha256Text(after) }] }, mutation: mutation("macl_delete") })
    await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" })
    await restarted.undoChangeSet({ changeSetId: "cs_macl_delete", mutation: mutation("macl_restore") })
    expect(await readFile(path, "utf8")).toBe(after)
    // Restoration creates a new inode. Do not resurrect historical OS grants.
    const restored = await runtime.prepareChangeSet({ changeSet: { id: "cs_restored", changes: [{ path: "note.md", kind: "update", baseText: after, targetText: before }] } })
    expect(restored.changeSet.changes[0]).toMatchObject({ metadataPolicy: "platform-v1", baseAttributes: {}, targetAttributes: {} })
    expect((await stat(path)).mode & 0o777).toBe(0o640)
  })

  it.runIf(process.platform === "darwin")("accepts changed OS access records after planning and preserves the current record", async () => {
    const { rootDir, runtime } = await createRuntime()
    const path = join(rootDir, "note.md")
    const macl = "0100" + "22".repeat(16) + "00".repeat(54)
    await writeFile(path, "before")
    const changeSet = { id: "cs_macl_race", changes: [{ path: "note.md", kind: "update" as const, baseText: "before", targetText: "after" }] }
    await runtime.prepareChangeSet({ changeSet })
    await execFileAsync("/usr/bin/xattr", ["-wx", "com.apple.macl", macl, path])
    expect((await runtime.applyChangeSet({ changeSet, mutation: mutation("macl_race") })).receipt.status).toBe("applied")
    expect(await readFile(path, "utf8")).toBe("after")
    expect((await execFileAsync("/usr/bin/xattr", ["-px", "com.apple.macl", path])).stdout.replace(/\s/g, "").toLowerCase()).toBe(macl)
  })

  it.runIf(process.platform === "darwin")("persists native failure evidence when preparation rolls back without publishing targets", async () => {
    const { rootDir, runtime, client } = await createRuntime()
    const path = join(rootDir, "note.txt")
    await writeFile(path, "before")
    const original = client.recordWorkspaceChangeTransactionPlan.bind(client)
    vi.spyOn(client, "recordWorkspaceChangeTransactionPlan").mockImplementationOnce(async request => {
      const result = await original(request)
      await execFileAsync("/usr/bin/xattr", ["-w", "user.wanex-test", "unsupported", path])
      return result
    })
    const attempt = runtime.applyChangeSet({ changeSet: { id: "cs_prepare_failed", changes: [{ path: "note.txt", kind: "update", baseText: "before", targetText: "after" }] }, mutation: mutation("prepare_failed") })
    await expect(attempt).rejects.toBeInstanceOf(WorkspaceTransactionFailedError)
    await expect(attempt).rejects.toMatchObject({ phase: "prepare", failureCode: "unsupported_attributes" })
    expect(await readFile(path, "utf8")).toBe("before")
    expect((await readdir(rootDir)).some(name => name.endsWith(".tmp"))).toBe(false)
    const transactions = await client.listWorkspaceChangeTransactions({ workspaceId: "workspace_test" })
    expect(transactions).toHaveLength(1)
    expect(transactions[0]?.transaction).toMatchObject({ state: "rolled_back", failure: { phase: "prepare", nativeFailure: { phase: "prepare", code: "unsupported_attributes" }, message: expect.stringContaining("does not support extended attributes") } })
    const attempts = await client.listWorkspaceChangeTransactionAttempts({ transactionId: transactions[0]!.transaction.id })
    expect(attempts[0]?.failure).toEqual(transactions[0]?.transaction.failure)
    // Reusing the same execution identity returns the durable failure, never a replay.
    await execFileAsync("/usr/bin/xattr", ["-d", "user.wanex-test", path])
    await expect(runtime.applyChangeSet({ changeSet: { id: "cs_prepare_failed", changes: [{ path: "note.txt", kind: "update", baseText: "before", targetText: "after" }] }, mutation: mutation("prepare_failed") })).rejects.toMatchObject({ phase: "prepare", failureCode: "unsupported_attributes" })
    expect(await readFile(path, "utf8")).toBe("before")
  })

  it("applies, persists, undoes, and reapplies through durable transactions", async () => {
    const { rootDir, runtime } = await createRuntime()
    await mkdir(join(rootDir, "src"), { recursive: true })
    await writeFile(join(rootDir, "src/app.ts"), "one\n", "utf8")
    const changeSet: ChangeSet = {
      id: "cs_workspace_apply",
      changes: [{
        path: "src/app.ts",
        kind: "update",
        baseText: "one\n",
        targetText: "two\n"
      }]
    }

    const applied = await runtime.applyChangeSet({
      changeSet,
      mutation: mutation("apply-first")
    })
    expect(applied).toMatchObject({
      receipt: { status: "applied" },
      changeSet: { currentState: "applied" },
      transaction: { snapshot: { transaction: { state: "applied" } } }
    })
    await expect(readFile(join(rootDir, "src/app.ts"), "utf8")).resolves.toBe("two\n")

    const undone = await runtime.undoChangeSet({
      changeSetId: changeSet.id,
      mutation: mutation("undo")
    })
    expect(undone.changeSet.currentState).toBe("undone")
    await expect(readFile(join(rootDir, "src/app.ts"), "utf8")).resolves.toBe("one\n")

    await runtime.reapplyChangeSet({
      changeSetId: changeSet.id,
      mutation: mutation("reapply")
    })
    const history = await runtime.getHistory(changeSet.id)
    expect(history?.operations.map((operation) => operation.operation)).toEqual([
      "apply", "undo", "apply"
    ])
  })

  it("does not guess missing historical attributes when restoring a deletion", async () => {
    const { rootDir, runtime, client } = await createRuntime()
    const path = join(rootDir, "deleted.txt")
    await writeFile(path, "before")
    await runtime.applyChangeSet({ changeSet: { id: "cs_historical_delete", changes: [{ path: "deleted.txt", kind: "delete", baseText: "before" }] }, mutation: mutation("historical_delete") })
    const operations = await client.listWorkspaceChangeOperations({ changeSetId: "cs_historical_delete" })
    vi.spyOn(client, "listWorkspaceChangeOperations").mockResolvedValue(operations.map(operation => ({ ...operation, receipt: { ...operation.receipt, files: operation.receipt.files.map(({ beforeAttributes: _before, afterAttributes: _after, ...file }) => file) } })))
    await expect(runtime.undoChangeSet({ changeSetId: "cs_historical_delete", mutation: mutation("historical_undo") })).rejects.toMatchObject({ code: "unsupported_attributes" })
    await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("atomically records conflicts without mutating files", async () => {
    const { rootDir, runtime } = await createRuntime()
    await writeFile(join(rootDir, "file.txt"), "current\n", "utf8")
    const result = await runtime.applyChangeSet({
      changeSet: {
        id: "cs_workspace_conflict",
        changes: [{
          path: "file.txt",
          kind: "update",
          baseText: "base\n",
          targetText: "target\n"
        }]
      },
      mutation: mutation("conflict")
    })
    expect(result).toMatchObject({
      receipt: { status: "conflicted", conflicts: [{ reason: "base_hash_mismatch" }] },
      changeSet: { currentState: "conflicted" },
      transaction: { snapshot: { transaction: { state: "rolled_back" } } }
    })
    await expect(readFile(join(rootDir, "file.txt"), "utf8")).resolves.toBe("current\n")
  })

  it("records a proven already-applied operation without a mutation plan", async () => {
    const { rootDir, runtime } = await createRuntime()
    await writeFile(join(rootDir, "file.txt"), "after\n", "utf8")
    const result = await runtime.applyChangeSet({
      changeSet: {
        id: "cs_workspace_noop",
        changes: [{
          path: "file.txt",
          kind: "update",
          baseText: "before\n",
          targetText: "after\n"
        }]
      },
      mutation: mutation("noop")
    })
    expect(result).toMatchObject({
      receipt: { status: "already_applied" },
      operation: { status: "already_applied" },
      transaction: { snapshot: { files: [], transaction: { state: "applied" } } }
    })
  })

  it("freezes snippet plans through replay and external edits regardless of input property order", async () => {
    const { rootDir, runtime } = await createRuntime()
    await writeFile(join(rootDir, "file.txt"), "hello world")
    const request = { changeSet: { id: "cs_snippets", changes: [{ path: "file.txt", kind: "update" as const, baseSha256: sha256Text("hello world"), edits: [{ oldText: "world", newText: "Earth" }] }] }, mutation: mutation("snippet") }
    const first = await runtime.applyChangeSet(request)
    expect(first.changeSet.changeSet.changes[0]).toMatchObject({ baseText: "hello world", targetText: "hello Earth" })
    await writeFile(join(rootDir, "file.txt"), "external content")
    const replay = await runtime.applyChangeSet(request)
    expect(replay.operation.id).toBe(first.operation.id)
    const reordered = await runtime.applyChangeSet({ ...request, changeSet: {
      ...request.changeSet, changes: [{ ...request.changeSet.changes[0]!, edits: [{ newText: "Earth", oldText: "world" }] }]
    } })
    expect(reordered.operation.id).toBe(first.operation.id)
    expect(await readFile(join(rootDir, "file.txt"), "utf8")).toBe("external content")
    await expect(runtime.applyChangeSet({ ...request, changeSet: { ...request.changeSet, title: "different intent" } })).rejects.toThrow("different content")
  })

  it.skipIf(process.platform === "win32")("preserves permissions across update, delete and durable undo", async () => {
    const { rootDir, runtime } = await createRuntime()
    for (const mode of [0o600, 0o755]) {
      const path = `mode-${mode}.txt`
      await writeFile(join(rootDir, path), "old")
      await chmod(join(rootDir, path), mode)
      const applied = await runtime.applyChangeSet({ changeSet: { id: `cs_mode_${mode}`, changes: [{ path, kind: "update", baseSha256: sha256Text("old"), targetText: "new" }] }, mutation: mutation(`mode-${mode}`) })
      expect((await stat(join(rootDir, path))).mode & 0o777).toBe(mode)
      expect(applied.operation.receipt.files[0]).toMatchObject({ beforeMode: mode, afterMode: mode })
      await runtime.undoChangeSet({ changeSetId: applied.changeSet.id, mutation: mutation(`undo-mode-${mode}`) })
      expect((await stat(join(rootDir, path))).mode & 0o777).toBe(mode)
      const deleted = await runtime.applyChangeSet({ changeSet: { id: `cs_delete_mode_${mode}`, changes: [{ path, kind: "delete", baseSha256: sha256Text("old") }] }, mutation: mutation(`delete-mode-${mode}`) })
      await runtime.undoChangeSet({ changeSetId: deleted.changeSet.id, mutation: mutation(`restore-mode-${mode}`) })
      expect((await stat(join(rootDir, path))).mode & 0o777).toBe(mode)
      expect(await readFile(join(rootDir, path), "utf8")).toBe("old")
    }
  })

  it.skipIf(process.platform === "win32")("refuses unsupported link attributes before target changes", async () => {
    const { rootDir, runtime } = await createRuntime()
    await writeFile(join(rootDir, "linked.txt"), "before")
    await link(join(rootDir, "linked.txt"), join(rootDir, "alias.txt"))
    await expect(runtime.applyChangeSet({ changeSet: { id: "cs_link", changes: [{ path: "linked.txt", kind: "update", baseText: "before", targetText: "after" }] }, mutation: mutation("link") })).rejects.toMatchObject({ code: "unsupported_attributes" })
    expect(await readFile(join(rootDir, "linked.txt"), "utf8")).toBe("before")
    expect(await readFile(join(rootDir, "alias.txt"), "utf8")).toBe("before")
  })

  it.skipIf(process.platform === "win32")("rejects attribute changes while a plan is waiting for approval", async () => {
    const { rootDir, runtime } = await createRuntime()
    await writeFile(join(rootDir, "f"), "before")
    await chmod(join(rootDir, "f"), 0o600)
    const request = { changeSet: { id: "cs_frozen_mode", changes: [{ path: "f", kind: "update" as const, baseSha256: sha256Text("before"), targetText: "after" }] }, mutation: mutation("frozen-mode") }
    await runtime.prepareChangeSet(request)
    await chmod(join(rootDir, "f"), 0o644)
    expect((await runtime.applyChangeSet(request)).receipt).toMatchObject({ status: "conflicted", conflicts: [{ reason: "file_attributes_changed" }] })
    expect(await readFile(join(rootDir, "f"), "utf8")).toBe("before")
  })

  it.skipIf(process.platform !== "darwin").each(["xattr", "acl"])("refuses macOS %s without losing file content or metadata", async attribute => {
    const { rootDir, runtime } = await createRuntime()
    const target = join(rootDir, "attributed.txt")
    await writeFile(target, "before")
    if (attribute === "xattr") {
      await execFileAsync("/usr/bin/xattr", ["-w", "com.wanex.test", "retained", target])
    } else {
      await execFileAsync("/bin/chmod", ["+a", `user:${userInfo().username} allow read`, target])
    }
    const metadata = () => attribute === "xattr"
      ? execFileAsync("/usr/bin/xattr", ["-p", "com.wanex.test", target])
      : execFileAsync("/bin/ls", ["-le", target])
    const before = await metadata()
    await expect(runtime.applyChangeSet({ changeSet: {
      id: `cs_attribute_${attribute}`, changes: [{ path: "attributed.txt", kind: "update", baseSha256: sha256Text("before"), edits: [{ oldText: "before", newText: "after" }] }]
    }, mutation: mutation(`attribute-${attribute}`) })).rejects.toMatchObject({ code: "unsupported_attributes" })
    expect(await readFile(target, "utf8")).toBe("before")
    expect((await metadata()).stdout).toBe(before.stdout)
  })

  it("undoes only actual changes when a no-op file was edited later", async () => {
    const { rootDir, runtime } = await createRuntime()
    await writeFile(join(rootDir, "changed"), "before")
    await writeFile(join(rootDir, "same"), "same")
    const applied = await runtime.applyChangeSet({ changeSet: { id: "cs_noop_undo", changes: [
      { path: "changed", kind: "update", baseText: "before", targetText: "after" },
      { path: "same", kind: "update", baseText: "same", targetText: "same" }
    ] }, mutation: mutation("noop-undo-apply") })
    await writeFile(join(rootDir, "same"), "external edit")
    const undone = await runtime.undoChangeSet({ changeSetId: applied.changeSet.id, mutation: mutation("noop-undo") })
    expect(undone.receipt.status).toBe("applied")
    expect(await readFile(join(rootDir, "changed"), "utf8")).toBe("before")
    expect(await readFile(join(rootDir, "same"), "utf8")).toBe("external edit")
  })

  it("replays the same idempotency identity without creating another operation", async () => {
    const { rootDir, runtime } = await createRuntime()
    await writeFile(join(rootDir, "file.txt"), "before\n", "utf8")
    const request = {
      changeSet: {
        id: "cs_workspace_replay",
        changes: [{
          path: "file.txt",
          kind: "update" as const,
          baseText: "before\n",
          targetText: "after\n"
        }]
      },
      mutation: mutation("replay")
    }
    const first = await runtime.applyChangeSet(request)
    const second = await runtime.applyChangeSet(request)
    expect(second.operation.id).toBe(first.operation.id)
    expect((await runtime.getHistory("cs_workspace_replay"))?.operations).toHaveLength(1)
  })

  it("can undo from durable history after recreating the runtime", async () => {
    const environment = await createRuntime()
    await writeFile(join(environment.rootDir, "file.txt"), "before\n", "utf8")
    const changeSet: ChangeSet = {
      id: "cs_workspace_restart",
      changes: [{
        path: "file.txt",
        kind: "update",
        baseText: "before\n",
        targetText: "after\n"
      }]
    }
    await environment.runtime.applyChangeSet({
      changeSet,
      mutation: mutation("restart-apply")
    })
    await environment.client.dispose()

    const restarted = new WorkspaceRuntime({
      storage: clientFor(environment.storeDir),
      rootDir: environment.rootDir,
      serviceBin,
      executionScope: environment.executionScope,
      workspaceId: "workspace_test"
    })
    expect((await restarted.getHistory(changeSet.id))?.operations[0]?.receipt.files[0]).toMatchObject({
      afterSha256: sha256Text("after\n")
    })
    await restarted.undoChangeSet({
      changeSetId: changeSet.id,
      mutation: mutation("restart-undo")
    })
    await expect(readFile(join(environment.rootDir, "file.txt"), "utf8")).resolves.toBe("before\n")
  })

  it("serializes independent concurrent mutations with native workspace ownership", async () => {
    const storeDir = await temporaryDirectory("wanex-workspace-store-")
    const rootDir = await temporaryDirectory("wanex-workspace-root-")
    const execution = await createWorkspaceTestExecution({
      rootDir,
      managedProcess: true
    })
    const runtimeA = new WorkspaceRuntime({
      storage: clientFor(storeDir), rootDir, serviceBin,
      executionScope: execution.scope,
      workspaceId: "workspace_test", principalId: "agent_a"
    })
    const runtimeB = new WorkspaceRuntime({
      storage: clientFor(storeDir), rootDir, serviceBin,
      executionScope: execution.scope,
      workspaceId: "workspace_test", principalId: "agent_b"
    })
    await writeFile(join(rootDir, "a.txt"), "base-a\n", "utf8")
    await writeFile(join(rootDir, "b.txt"), "base-b\n", "utf8")

    const [first, second] = await Promise.all([
      runtimeA.applyChangeSet({
        changeSet: { id: "cs_concurrent_a", changes: [{
          path: "a.txt", kind: "update", baseText: "base-a\n", targetText: "target-a\n"
        }] },
        mutation: mutation("concurrent-a", "agent_a")
      }),
      runtimeB.applyChangeSet({
        changeSet: { id: "cs_concurrent_b", changes: [{
          path: "b.txt", kind: "update", baseText: "base-b\n", targetText: "target-b\n"
        }] },
        mutation: mutation("concurrent-b", "agent_b")
      })
    ])
    expect([first.receipt.status, second.receipt.status]).toEqual(["applied", "applied"])
    await expect(readFile(join(rootDir, "a.txt"), "utf8")).resolves.toBe("target-a\n")
    await expect(readFile(join(rootDir, "b.txt"), "utf8")).resolves.toBe("target-b\n")
  })
})

async function createRuntime() {
  const storeDir = await temporaryDirectory("wanex-workspace-store-")
  const rootDir = await temporaryDirectory("wanex-workspace-root-")
  const client = clientFor(storeDir)
  const execution = await createWorkspaceTestExecution({
    rootDir,
    managedProcess: true
  })
  const runtime = new WorkspaceRuntime({
    storage: client,
    rootDir,
    serviceBin,
    executionScope: execution.scope,
    workspaceId: "workspace_test",
    principalId: "agent_test"
  })
  return { storeDir, rootDir, client, runtime, executionScope: execution.scope }
}

function clientFor(storeDir: string): StorageTestStore {
  const client = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir,
    serviceBin
  })
  clients.push(client)
  return client
}

async function temporaryDirectory(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function mutation(label: string, ownerId = "agent_test"): WorkspaceMutationIdentity {
  return {
    sourceKind: "host",
    sourceId: `host:${label}`,
    idempotencyKey: `workspace-test:${label}`,
    ownerId
  }
}
