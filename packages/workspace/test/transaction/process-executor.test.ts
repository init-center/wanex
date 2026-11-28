import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdir, chmod, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vite-plus/test"
import { spawnWorkspaceTransaction } from "../../src/transaction/process-executor.js"
import type { WorkspaceTransactionExecutor } from "../../src/transaction/types.js"
import type { WorkspaceExecutionFilePlan } from "../../src/transaction/types.js"
import {
  createWorkspaceTestExecution,
  disposeWorkspaceTestExecution
} from "../execution.js"
import type { WorkspaceChangeTransactionFilePlan } from "@wanex/protocol"

const serviceBin = join(
  import.meta.dirname,
  `../../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`
)

const tempDirs: string[] = []
const executors: WorkspaceTransactionExecutor[] = []

afterEach(async () => {
  while (executors.length > 0) await executors.pop()?.terminate()
  await disposeWorkspaceTestExecution()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  }
})

describe("workspace transaction process executor", () => {
  it.each([
    { metadataPolicy: "platform-v2" },
    { metadataPolicy: "platform-v1", beforeAttributes: { "com.apple.macl": "0100" } },
  ])("rejects unsupported or contradictory metadata policy %j before staging", async policy => {
    const root = await temporaryDirectory("wanex-invalid-metadata-policy-")
    const files = [{ ordinal: 0, path: "new.txt", afterText: "new", afterSha256: sha256("new"), ...policy }] as unknown as WorkspaceExecutionFilePlan[]
    const executor = await createExecutor(root, "wtx_invalid_metadata_policy")
    await expect(executor.prepare(files)).rejects.toMatchObject({ code: "native_failure", nativeFailure: { code: "invalid_plan", phase: "prepare" } })
    expect((await readdir(root)).filter(name => name.endsWith(".tmp") || name === "new.txt")).toEqual([])
  })
  it.runIf(process.platform === "darwin")("accepts system access records appearing on a newly staged file, including after restart", async () => {
    const root = await temporaryDirectory("wanex-created-access-record-")
    const files: WorkspaceExecutionFilePlan[] = [{ ordinal: 0, path: "new.md", metadataPolicy: "platform-v1", beforeAttributes: {}, afterAttributes: {}, afterText: "# 山湖\n", afterSha256: sha256("# 山湖\n") }]
    const executor = await createExecutor(root, "wtx_new_access_record")
    await executor.prepare(files, async () => {
      const staging = (await readdir(root)).find(name => name.endsWith(".tmp"))!
      // Deterministically model the OS attaching metadata after inode creation.
      setAccessRecord(join(root, staging), "11")
    })
    expect(await executor.inspect(files)).toEqual([{ ordinal: 0, current: "before" }])
    await executor.commit(files, [0], async () => {})
    expect(await readFile(join(root, "new.md"), "utf8")).toBe("# 山湖\n")
    setAccessRecord(join(root, "new.md"), "22")
    await executor.terminate()
    const restarted = await createExecutor(root, "wtx_new_access_record")
    expect(await restarted.inspect(files)).toEqual([{ ordinal: 0, current: "after" }])
    await restarted.cleanup(files)
  })

  it.runIf(process.platform === "darwin")("preserves current access records at publication without making them content conflicts", async () => {
    const root = await temporaryDirectory("wanex-updated-access-record-")
    const path = join(root, "note.md")
    await writeFile(path, "before")
    setAccessRecord(path, "11")
    const files: WorkspaceExecutionFilePlan[] = [{ ordinal: 0, path: "note.md", metadataPolicy: "platform-v1", beforeAttributes: {}, afterAttributes: {}, beforeSha256: sha256("before"), afterText: "after", afterSha256: sha256("after") }]
    const executor = await createExecutor(root, "wtx_live_access_record")
    await executor.prepare(files)
    const expected = setAccessRecord(path, "33")
    expect(await executor.inspect(files)).toEqual([{ ordinal: 0, current: "before" }])
    await executor.commit(files, [0], async () => {})
    expect(await readFile(path, "utf8")).toBe("after")
    expect(execFileSync("/usr/bin/xattr", ["-px", "com.apple.macl", path], { encoding: "utf8" }).replace(/\s/g, "").toLowerCase()).toBe(expected)
    await executor.cleanup(files)
  })

  it("still rejects actual content changes after preparation with a structured native reason", async () => {
    const root = await temporaryDirectory("wanex-content-conflict-")
    await writeFile(join(root, "note.md"), "before")
    const files: WorkspaceExecutionFilePlan[] = [{ ordinal: 0, path: "note.md", metadataPolicy: "platform-v1", beforeSha256: sha256("before"), afterText: "after", afterSha256: sha256("after") }]
    const executor = await createExecutor(root, "wtx_content_conflict")
    await executor.prepare(files)
    await writeFile(join(root, "note.md"), "external change")
    await expect(executor.commit(files, [0], async () => {})).rejects.toMatchObject({ code: "native_failure", nativeFailure: { phase: "commit", code: "content_conflict" } })
    expect(await readFile(join(root, "note.md"), "utf8")).toBe("external change")
  })

  it.runIf(process.platform === "darwin")("keeps new system access records when the original file has none", async () => {
    const root = await temporaryDirectory("wanex-new-system-access-")
    await writeFile(join(root, "note.md"), "before")
    const files: WorkspaceExecutionFilePlan[] = [{ ordinal: 0, path: "note.md", metadataPolicy: "platform-v1", beforeSha256: sha256("before"), afterText: "after", afterSha256: sha256("after") }]
    const executor = await createExecutor(root, "wtx_no_original_access")
    let expected = ""
    await executor.prepare(files, async () => {
      expected = setAccessRecord(join(root, (await readdir(root)).find(name => name.endsWith(".tmp"))!), "66")
    })
    await executor.commit(files, [0], async () => {})
    expect(execFileSync("/usr/bin/xattr", ["-px", "com.apple.macl", join(root, "note.md")], { encoding: "utf8" }).replace(/\s/g, "").toLowerCase()).toBe(expected)
    await executor.cleanup(files)
  })

  it.runIf(process.platform === "darwin")("retains historical exact-attribute policy for unversioned plans", async () => {
    const root = await temporaryDirectory("wanex-legacy-access-record-")
    const files: WorkspaceExecutionFilePlan[] = [{ ordinal: 0, path: "new.md", beforeAttributes: {}, afterAttributes: {}, afterText: "new", afterSha256: sha256("new") }]
    const executor = await createExecutor(root, "wtx_legacy_access_record")
    await executor.prepare(files, async () => {
      setAccessRecord(join(root, (await readdir(root)).find(name => name.endsWith(".tmp"))!), "11")
    })
    await expect(executor.commit(files, [0], async () => {})).rejects.toThrow("temporary access metadata changed")
    await expect(readFile(join(root, "new.md"))).rejects.toMatchObject({ code: "ENOENT" })
  })
  it("serializes the same target across parent and nested workspace roots", async () => {
    const root = await temporaryDirectory("wanex-overlapping-target-")
    const child = join(root, "child")
    await mkdir(child)
    await writeFile(join(child, "f"), "before")
    const parent = await createExecutor(root, "wtx_parent")
    const nested = await createExecutor(child, "wtx_nested")
    const parentFiles = [{ ordinal: 0, path: "child/f", beforeSha256: sha256("before"), afterText: "parent", afterSha256: sha256("parent") }]
    const nestedFiles = [{ ordinal: 0, path: "f", beforeSha256: sha256("before"), afterText: "nested", afterSha256: sha256("nested") }]
    await parent.prepare(parentFiles)
    let finished = false
    const pending = nested.prepare(nestedFiles).then(() => { finished = true; return "prepared" }, () => { finished = true; return "rejected" })
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(finished).toBe(false)
    await parent.commit(parentFiles, [0], async () => {})
    await parent.cleanup(parentFiles)
    expect(await pending).toBe("rejected")
    expect(await readFile(join(child, "f"), "utf8")).toBe("parent")
  })

  it("keeps prepare invisible and acknowledges exact commit progress", async () => {
    const rootDir = await temporaryDirectory("wanex-native-transaction-")
    const destination = join(rootDir, "source file 世界.txt")
    await writeFile(destination, "before\n", "utf8")
    const files: readonly WorkspaceChangeTransactionFilePlan[] = [
      {
        ordinal: 0,
        path: "source file 世界.txt",
        beforeText: "before\n",
        beforeSha256: sha256("before\n"),
        afterText: "after\n",
        afterSha256: sha256("after\n")
      },
      {
        ordinal: 1,
        path: "created.txt",
        afterText: "created\n",
        afterSha256: sha256("created\n")
      }
    ]
    const executor = await createExecutor(rootDir, "wtx_ts_exact_progress")
    const prepared: number[] = []
    await executor.prepare(files, async (progress) => {
      prepared.push(progress.ordinal)
      expect(progress.state).toBe("prepared")
    })
    expect(prepared).toEqual([0, 1])
    await expect(readFile(destination, "utf8")).resolves.toBe("before\n")
    await expect(readFile(join(rootDir, "created.txt"), "utf8")).rejects.toMatchObject({
      code: "ENOENT"
    })
    await expect(executor.inspect(files)).resolves.toEqual([
      { ordinal: 0, current: "before" },
      { ordinal: 1, current: "before" }
    ])

    const committed: number[] = []
    await executor.commit(files, [0, 1], async (progress) => {
      committed.push(progress.ordinal)
      expect(progress.state).toBe("committed")
      if (progress.ordinal === 0) {
        await expect(readFile(destination, "utf8")).resolves.toBe("after\n")
      }
    })
    expect(committed).toEqual([0, 1])
    await expect(executor.inspect(files)).resolves.toEqual([
      { ordinal: 0, current: "after" },
      { ordinal: 1, current: "after" }
    ])
    await executor.cleanup(files)
    executors.pop()
  })

  it("consumes the complete commit response before surfacing an acknowledgment failure", async () => {
    const rootDir = await temporaryDirectory("wanex-native-transaction-ack-")
    const files: readonly WorkspaceChangeTransactionFilePlan[] = [
      {
        ordinal: 0,
        path: "first.txt",
        afterText: "first\n",
        afterSha256: sha256("first\n")
      },
      {
        ordinal: 1,
        path: "second.txt",
        afterText: "second\n",
        afterSha256: sha256("second\n")
      }
    ]
    const executor = await createExecutor(rootDir, "wtx_ts_ack_failure")
    await executor.prepare(files)

    await expect(executor.commit(files, [0, 1], async ({ ordinal }) => {
      throw new Error(`durable acknowledgment failed at ${ordinal}`)
    })).rejects.toThrow("durable acknowledgment failed at 0")
    await expect(executor.inspect(files)).resolves.toEqual([
      { ordinal: 0, current: "after" },
      { ordinal: 1, current: "after" }
    ])
    await executor.cleanup(files)
    executors.pop()
  })

  it("accepts forward-compatible extra fields and rejects malformed required frame fields", async () => {
    const rootDir = await temporaryDirectory("wanex-native-transaction-protocol-")
    const extraFieldFixture = await fixtureScript(`
      process.stdout.write(JSON.stringify({
        protocol: 4,
        kind: "workspace_transaction_ready",
        extra: true
      }) + "\\n")
      process.stdin.resume()
    `)
    const execution = await createWorkspaceTestExecution({
      rootDir,
      managedProcess: true
    })
    const executor = await spawnWorkspaceTransaction({
      rootDir,
      serviceBin: process.execPath,
      serviceArgsPrefix: [extraFieldFixture],
      transactionId: "wtx_ts_forward_compat",
      startupTimeoutMs: 1_000,
      executionScope: execution.scope
    })
    await executor.terminate()

    const malformedFixture = await fixtureScript(`
      process.stdout.write(JSON.stringify({
        protocol: 4,
        kind: "workspace_transaction_unexpected"
      }) + "\\n")
      process.stdin.resume()
    `)
    await expect(spawnWorkspaceTransaction({
      rootDir,
      serviceBin: process.execPath,
      serviceArgsPrefix: [malformedFixture],
      transactionId: "wtx_ts_invalid_protocol",
      startupTimeoutMs: 1_000,
      executionScope: execution.scope
    })).rejects.toMatchObject({ code: "invalid_protocol" })
  })
})

function setAccessRecord(path: string, value: string): string {
  const hex = "0100" + value.repeat(16) + "00".repeat(54)
  execFileSync("/usr/bin/xattr", ["-wx", "com.apple.macl", hex, path])
  return hex
}

async function createExecutor(
  rootDir: string,
  transactionId: string
): Promise<WorkspaceTransactionExecutor> {
  const execution = await createWorkspaceTestExecution({
    rootDir,
    managedProcess: true
  })
  const executor = await spawnWorkspaceTransaction({
    rootDir,
    serviceBin,
    transactionId,
    executionScope: execution.scope
  })
  executors.push(executor)
  return executor
}

async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(directory)
  return directory
}

async function fixtureScript(source: string): Promise<string> {
  const directory = await temporaryDirectory("wanex-transaction-helper-fixture-")
  const path = join(directory, "fixture.mjs")
  await writeFile(path, source, "utf8")
  await chmod(path, 0o644)
  return path
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}
