import { mkdtemp, readFile, readdir, rm, writeFile, rename, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it } from "vite-plus/test"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import { createWorkspaceAccessStore } from "../src/workspace/access.js"
import { createTaskDirectoryManager } from "../src/workspace/task-directory.js"

const directories: string[] = []
const stores: StorageTestStore[] = []
afterEach(async () => {
  while (stores.length) await stores.pop()!.dispose()
  while (directories.length) await rm(directories.pop()!, { recursive: true, force: true })
})
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "wanex-task-directory-")); directories.push(directory)
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "oneshot", storeDir: join(directory, "store"), serviceBin: join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`) }); stores.push(storage)
  const accessStore = createWorkspaceAccessStore(storage, { hostId: "tasks" })
  const options = { storage, accessStore, hostId: "tasks", directory: join(directory, "outputs") }
  return { options, accessStore, manager: createTaskDirectoryManager(options) }
}
it("allocates nothing at composition and reuses one Session grant across concurrent calls and manager restart", async () => {
  const { options, accessStore, manager } = await fixture()
  await expect(readdir(options.directory)).rejects.toMatchObject({ code: "ENOENT" })
  const first = await manager.prepare("session-one")
  expect(await manager.prepare("session-one")).toEqual(first)
  const a = manager.prepare("session-two"), b = manager.prepare("session-two")
  expect(await a).toEqual(await b)
  const grant = await accessStore.getGrant(first.grantId)
  await writeFile(join(grant!.root.path, "deliverable.txt"), "keep")
  expect(await createTaskDirectoryManager(options).prepare("session-one")).toEqual(first)
  expect(await readFile(join(grant!.root.path, "deliverable.txt"), "utf8")).toBe("keep")
  expect(await readdir(options.directory)).toHaveLength(2)
})
it("fails closed on ownership or directory replacement and does not delete outputs", async () => {
  const { options, accessStore, manager } = await fixture()
  const prepared = await manager.prepare("session-one")
  const grant = (await accessStore.getGrant(prepared.grantId))!
  const marker = join(grant.root.path, ".wanex-task-owner")
  const token = await readFile(marker, "utf8")
  await writeFile(marker, "other")
  await expect(createTaskDirectoryManager(options).prepare("session-one")).rejects.toThrow("ownership changed")
  await writeFile(marker, token)
  await rename(grant.root.path, `${grant.root.path}-old`)
  await mkdir(grant.root.path)
  await writeFile(marker, token)
  await expect(manager.prepare("session-one")).rejects.toThrow("identity changed")
  expect(await readFile(join(`${grant.root.path}-old`, ".wanex-task-owner"), "utf8")).toBe(token)
})
it("does not recreate revoked task directory grants", async () => {
  const { manager, accessStore } = await fixture()
  const prepared = await manager.prepare("session-one")
  const grant = (await accessStore.getGrant(prepared.grantId))!
  await accessStore.revokeGrant({ grantId: grant.id, expectedRevision: grant.revision, actorId: "user", reason: "removed", idempotencyKey: "revoke", now: Date.now() })
  await expect(manager.prepare("session-one")).rejects.toThrow("revoked")
})
it("never allocates a replacement when allocation evidence is removed but its grant remains", async () => {
  const { manager, options } = await fixture()
  const binding = await manager.prepare("session-one")
  const entry = (await options.storage.getConfigEntry(binding.condition.key))!
  await options.storage.compareAndApplyConfigMutations({ conditions: [{ key: entry.key, expectedRevision: entry.revision }], puts: [], deletes: [entry.key] })
  await expect(manager.assert(binding)).rejects.toThrow("missing or changed")
  await expect(manager.prepare("session-one")).rejects.toThrow("existing authority cannot be replaced")
  expect(await readdir(options.directory)).toHaveLength(1)
})
