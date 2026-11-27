import { handleSessionTitleRequest } from "./support/session-title.js";
import { browserAssets } from "./support/browser-assets.js"
import { createServer, request as httpRequest } from "node:http"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import type { ModelEndpoint, SubmitSessionTurnRequest } from "@wanex/protocol"
import { WorkspaceReadTextTool } from "@wanex/workspace/tools/read"
import { WorkspaceRuntime, WorkspaceTransactionCleanupRequiredError, WorkspaceTransactionRecoveryRequiredError } from "@wanex/workspace"
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets"
import { createAssistantHostHandle, startAssistantHostInternal, type StartedAssistantHost } from "../src/application/assistant.js"
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js"
import type { WorkspaceControllerDependencies, WorkspaceHostOptions } from "../src/workspace/model.js"
import { parseLocalCliOptions } from "../src/cli/options.js"
import { startAssistantWebApp } from "../src/index.js"
import { digest } from "../src/workspace/store.js"
import { createWorkspaceAccessStore } from "../src/workspace/access.js"
import { createWorkspaceStore } from "@wanex/storage/workspace"
import { createStorageTestStore } from "@wanex/storage/testing"
import { createWorkspaceMutationTools } from "../src/workspace/mutation-tools.js"
import { createIsolatedChangeTools } from "../src/workspace/isolated-changes/tools.js"
import { createWorkspaceController } from "../src/workspace/controller.js"
import { resolveAssistantContext } from "../src/context/resolve.js"
import { agentTaskPolicy } from "../src/agent-tasks/context.js"
import { publicQueryPolicy, publicQueryTools } from "../src/public-query/tools.js"
import { LocalToolPermissionPolicy } from "../src/provider/tool-permission.js"

const serviceBin = join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`)
const execFileAsync = promisify(execFile)
const closers: (() => Promise<void>)[] = []
const directories: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  while (closers.length) await closers.pop()!()
  while (directories.length) await rm(directories.pop()!, { recursive: true, force: true })
})

describe("Assistant Host durable workspace", () => {
  it("finds files and matching lines without a command or wider folder access", async () => {
    const { started, first, second, outside, provider } = await setup()
    await mkdir(join(first, "src"))
    await writeFile(join(first, "src", "settings.ts"), "first\nconst retryLimit = 3\nlast\n")
    await writeFile(join(second, "settings.ts"), "const retryLimit = 9\n")
    await writeFile(join(first, ".env"), "retryLimit=secret")
    await writeFile(join(outside, "secret.txt"), "retryLimit=outside-secret")
    const turn = await submit(started, "workspace-search", `CALLS:${JSON.stringify([
      { name: "workspace_find_files", input: { rootId: "first", pattern: "**/*.ts" } },
      { name: "workspace_search_text", input: { rootId: "first", query: "retryLimit" } },
    ])}`)
    const calls = await started.runtime.storage.listToolExecutions({ turnId: turn.id })
    expect(calls.map(call => call.state)).toEqual(["succeeded", "succeeded"])
    expect(calls[0]?.content?.[0]).toMatchObject({ type: "json", value: {
      rootId: "first", matches: [{ path: "src/settings.ts" }], truncated: false,
    } })
    expect(calls[1]?.content?.[0]).toMatchObject({ type: "json", value: {
      rootId: "first", matches: [{ path: "src/settings.ts", line: 2, preview: "const retryLimit = 3" }], truncated: false,
    } })
    expect(JSON.stringify(calls[1]?.content)).not.toContain("secret")
    expect(JSON.stringify(provider.requests[0])).not.toContain("workspace_exec")
  })

  it("reads PDF, Word and Excel through a text-only model with source locations", async () => {
    const { started, first } = await setup()
    const files = ["reference.pdf", "report.docx", "metrics.xlsx"]
    for (const file of files) await writeFile(join(first, file),
      await readFile(new URL("./fixtures/documents/" + file, import.meta.url)))
    await writeFile(join(first, "broken.docx"), "not a document")
    const turn = await submit(started, "read-documents", `CALLS:${JSON.stringify(
      [...files, "broken.docx", "escape.txt"].map(path => ({
        name: "workspace_read_document", input: { rootId: "first", path },
      })),
    )}`)
    const calls = await started.runtime.storage.listToolExecutions({ turnId: turn.id })
    expect(calls.map(call => call.state)).toEqual(["succeeded", "succeeded", "succeeded", "failed", "failed"])
    expect(calls[0]?.content?.[0]).toMatchObject({ type: "json", value: { format: "pdf",
      sections: [{ page: 1, text: "Page one source" }],
    } })
    expect(calls[1]?.content?.[0]).toMatchObject({ type: "json", value: { format: "docx",
      sections: [{ paragraph: 1, heading: true, text: "Release notes" }, { paragraph: 2, text: "Retry window: 20 seconds." }],
    } })
    expect(calls[2]?.content?.[0]).toMatchObject({ type: "json", value: { format: "xlsx", sheet: "Results",
      sections: [{ row: 2, cells: [{ ref: "A2", value: "深圳" }, { ref: "C2", value: "19" }] }],
    } })
  })

  it.runIf(process.platform === "darwin")("file delivery: command-created Markdown is presented, observed and immutable after restart", async () => {
    const { started, first, storeDir, workspace, provider } = await setup({ writable: true, executionEnvironment: "macos-seatbelt", commandPrograms: ["node"] })
    const turn = await submit(started, "delivery", `CALLS:${JSON.stringify([
      { name: "workspace_exec", input: { rootId: "first", program: "node", args: ["-e", "require('node:fs').writeFileSync('报告.md','# Delivered\\nOriginal version\\n');require('node:fs').writeFileSync('raw.json','{}')"] } },
      { name: "workspace_present_files", input: { files: [{ rootId: "first", path: "报告.md" }] } },
    ])}`)
    const executions = await started.runtime.storage.listToolExecutions({ turnId: turn.id })
    expect(executions.map(item => item.state)).toEqual(["succeeded", "succeeded"])
    const resource = executions[1]!.content!.find(part => part.type === "resource")!
    expect(resource).toMatchObject({ type: "resource", kind: "document", mediaType: "text/markdown" })
    if (resource.type !== "resource") throw new Error("missing delivered resource")
    const history = await started.shell.readSessionTranscript({ sessionId: "delivery" })
    expect(history.kind).toBe("assistant.session-transcript.found")
    if (history.kind !== "assistant.session-transcript.found") throw new Error("missing history")
    const observed = history.transcript.rows.flatMap(row => row.workspaceChanges ?? []).filter(change => change.changeKind === "observed")
    expect(observed).toHaveLength(1)
    expect(observed[0]!.files.map(file => file.path).sort()).toEqual(["raw.json", "报告.md"])
    expect(observed[0]!.actions).toEqual([])
    await expect(started.workspace!.review.undoChange({ sessionId: "delivery", changeRef: observed[0]!.changeRef, idempotencyKey: "no-observed-undo" })).rejects.toThrow()
    await writeFile(join(first, "报告.md"), "Changed on disk")
    await createAssistantHostHandle(started).close()
    const reopened = await start(storeDir, provider.endpoint, workspace)
    const record = await reopened.runtime.storage.getResource({ resourceId: resource.resourceId })
    expect(record?.label).toBe("报告.md")
    const bytes = await reopened.runtime.storage.readResourceContent({ resourceId: resource.resourceId, expectedSha256: resource.sha256, offset: 0, limit: 1000 })
    expect(bytes).not.toBeNull()
    expect(new TextDecoder().decode(bytes!.content)).toBe("# Delivered\nOriginal version\n")
    const again = await reopened.shell.readSessionTranscript({ sessionId: "delivery" })
    expect(JSON.stringify(again)).toContain(resource.resourceId)
    expect(JSON.stringify(again)).toContain(observed[0]!.changeRef)
  })

  it.runIf(process.platform === "darwin")("file delivery: failed commands retain net changes, exclude preexisting dirt, and respect revoked authority", async () => {
    const { started, first } = await setup({ writable: true, executionEnvironment: "macos-seatbelt", commandPrograms: ["node"] })
    await initializeRepository(first)
    await writeFile(join(first, "same.txt"), "preexisting dirty content")
    await writeFile(join(first, "untracked.txt"), "preexisting untracked content")
    const index = await readFile(join(first, ".git/index"))
    const turn = await submit(started, "failed-command-files", `CALL:${JSON.stringify({ name: "workspace_exec", input: { rootId: "first", program: "node", args: ["-e", "const fs=require('node:fs');fs.writeFileSync('partial.md','partial result');fs.unlinkSync('remove.txt');process.exit(1)"] } })}`)
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!
    expect(execution.state).toBe("failed")
    const history = await started.shell.readSessionTranscript({ sessionId: "failed-command-files" })
    if (history.kind !== "assistant.session-transcript.found") throw new Error("missing transcript")
    const observed = history.transcript.rows.flatMap(row => row.workspaceChanges ?? []).find(change => change.changeKind === "observed")!
    expect(observed.files).toEqual([{ path: "partial.md", kind: "create" }, { path: "remove.txt", kind: "delete" }])
    expect(observed.actions).toEqual([])
    const detail = await started.workspace!.review.readChange({ sessionId: "failed-command-files", changeRef: observed.changeRef })
    expect(detail.files[0]?.after?.text).toBe("partial result")
    expect(detail.files[1]?.before?.text).toBe("REMOVE_FILE")
    expect(await readFile(join(first, ".git/index"))).toEqual(index)
    const authority = await started.workspace!.port.readAuthority()
    await started.workspace!.port.setAuthority({ expectedRevision: authority.revision, roots: [] })
    await expect(started.workspace!.review.readChange({ sessionId: "failed-command-files", changeRef: observed.changeRef })).rejects.toThrow()
  })

  it.runIf(process.platform === "darwin")("file delivery: cancellation joins the command before observing its remaining file", async () => {
    const { started, first } = await setup({ writable: true, executionEnvironment: "macos-seatbelt", commandPrograms: ["node"] })
    const submission = await started.shell.submitConversationOperation({ sessionId: "cancelled-files", text: `CALL:${JSON.stringify({ name: "workspace_exec", input: { rootId: "first", program: "node", args: ["-e", "require('node:fs').writeFileSync('remaining.md','written before cancel');setInterval(()=>{},1000)"] } })}` })
    expect(submission.kind).toBe("assistant.conversation-operation.found")
    await expect.poll(async () => readFile(join(first, "remaining.md"), "utf8").catch(() => ""), { timeout: 10000 }).toBe("written before cancel")
    const operation = await started.shell.readTrackedConversationOperation({ sessionId: "cancelled-files" })
    if (operation.kind !== "assistant.conversation-operation.found") throw new Error("missing operation")
    await started.shell.cancelTrackedConversationOperation({ sessionId: "cancelled-files", operationId: operation.operation.operationId, reason: "stop fixture" })
    const turn = (await started.runtime.storage.listSessionTurns({ sessionId: "cancelled-files" })).at(-1)!
    await expect.poll(async () => (await started.runtime.storage.getSessionTurn(turn.id))?.state, { timeout: 10000 }).toBe("cancelled")
    const history = await started.shell.readSessionTranscript({ sessionId: "cancelled-files" })
    if (history.kind !== "assistant.session-transcript.found") throw new Error("missing history")
    const observed = history.transcript.rows.flatMap(row => row.workspaceChanges ?? []).find(change => change.changeKind === "observed")
    expect(observed?.files).toEqual([{ path: "remaining.md", kind: "create" }])
    expect(observed?.actions).toEqual([])
    expect((await started.runtime.storage.listToolExecutions({ turnId: turn.id }))).toHaveLength(1)
  })

  it("file delivery: refuses an unauthorized path and a mixed invalid selection before publishing", async () => {
    const { started, first, outside } = await setup()
    await writeFile(join(first, "ready.md"), "# Ready")
    const turn = await submit(started, "invalid-delivery", `CALL:${JSON.stringify({ name: "workspace_present_files", input: { files: [{ rootId: "first", path: "ready.md" }, { rootId: "first", path: join(outside, "secret.txt") }] } })}`)
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!
    expect(execution.state).toBe("failed")
    expect(execution.content?.some(part => part.type === "resource") ?? false).toBe(false)
    expect(await started.runtime.storage.listResourceProvenance({ causeKind: "tool_execution", causeId: execution.id })).toEqual([])
  })

  it("stores failed inspection diagnostics without returning private details to the model", async () => {
    const { started, first } = await setup({ writable: true })
    vi.spyOn(WorkspaceRuntime.prototype, "prepareChangeSet").mockRejectedValueOnce(new Error("PRIVATE_INSPECTION /private/source errno=13"))
    const turn = await submit(started, "ses_inspection_failure", `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [{ rootId: "first", path: "created.md", kind: "create", targetText: "new" }] } })}`)
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!
    expect(execution.state).toBe("failed")
    expect(JSON.stringify(execution.content)).toContain("workspace_edit_failed")
    expect(JSON.stringify(execution.content)).not.toMatch(/PRIVATE_INSPECTION|private\/source|errno/)
    expect(execution.error).toMatchObject({ roots: [{ rootId: "first", failure: { phase: "planning", message: "PRIVATE_INSPECTION /private/source errno=13" } }] })
    await expect(readFile(join(first, "created.md"))).rejects.toMatchObject({ code: "ENOENT" })
  })

  it.runIf(process.platform === "darwin")("creates, reads, edits and undoes through Seatbelt while OS access records change", async () => {
    const { started, first } = await setup({ writable: true, executionEnvironment: "macos-seatbelt" })
    const path = join(first, "created.md")
    const invoke = async (name: string, input: import("@wanex/protocol").JsonValue) => {
      const turn = await submit(started, "ses_new_access", `CALL:${JSON.stringify({ name, input })}`)
      const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!
      expect(execution.state, JSON.stringify(execution.content)).toBe("succeeded")
      return execution
    }
    await invoke("workspace_apply_changeset", { changes: [{ rootId: "first", path: "created.md", kind: "create", targetText: "# 图片描述\n" }] })
    const macl = "0100" + "66".repeat(16) + "00".repeat(54)
    await execFileAsync("/usr/bin/xattr", ["-wx", "com.apple.macl", macl, path])
    const read = await invoke("workspace_read_text", { rootId: "first", path: "created.md" })
    const content = read.content?.find(part => part.type === "json")
    const sha256 = (JSON.parse(JSON.stringify(content)) as { value: { sha256: string } }).value.sha256
    await invoke("workspace_apply_changeset", { changes: [{ rootId: "first", path: "created.md", kind: "update", baseSha256: sha256, edits: [{ oldText: "# 图片描述\n", newText: "# 图片描述\n\n山湖。\n" }] }] })
    expect(await readFile(path, "utf8")).toBe("# 图片描述\n\n山湖。\n")
    const changes = await createWorkspaceStore(started.runtime.transport).listWorkspaceChangeSets({})
    const update = changes.find(item => item.changeSet.changes[0]?.kind === "update")!
    expect(update.changeSet.changes[0]).toMatchObject({ metadataPolicy: "platform-v1", baseAttributes: {}, targetAttributes: {} })
    const latestMacl = "0100" + "77".repeat(16) + "00".repeat(54)
    await execFileAsync("/usr/bin/xattr", ["-wx", "com.apple.macl", latestMacl, path])
    await invoke("workspace_undo_changeset", { rootId: "first", changeSetId: update.id })
    expect(await readFile(path, "utf8")).toBe("# 图片描述\n")
    expect((await execFileAsync("/usr/bin/xattr", ["-px", "com.apple.macl", path])).stdout.replace(/\s/g, "").toLowerCase()).toBe(latestMacl)
  })

  it.runIf(process.platform === "darwin")("edits an attributed Chinese file through the actual Host Seatbelt tool and preserves access metadata", async () => {
    const { started, first } = await setup({ writable: true, executionEnvironment: "macos-seatbelt" })
    const path = join(first, "lake.md"), before = "# 山湖\n\n原文。\n"
    const macl = "0100" + "44".repeat(16) + "00".repeat(54)
    await writeFile(path, before)
    await execFileAsync("/usr/bin/xattr", ["-wx", "com.apple.macl", macl, path])
    const readTurn = await submit(started, "ses_macl", `CALL:${JSON.stringify({ name: "workspace_read_text", input: { rootId: "first", path: "lake.md" } })}`)
    const reads = await started.runtime.storage.listToolExecutions({ turnId: readTurn.id })
    const captured = JSON.parse(JSON.stringify(reads[0]!.content?.[0])).value as { sha256: string }
    expect(reads[0]?.state).toBe("succeeded")
    const edit = { path: "lake.md", kind: "update", baseSha256: captured.sha256, edits: [{ oldText: "原文。\n", newText: "原文。\n总结。\n" }] }
    // Proposal uses a read-only filesystem and cannot create staging artifacts.
    const beforePaths = await readdir(first)
    const proposal = await submit(started, "ses_macl", `CALL:${JSON.stringify({ name: "workspace_propose_changes", input: { rootId: "first", changes: [edit] } })}`)
    expect((await started.runtime.storage.listToolExecutions({ turnId: proposal.id }))[0]?.state).toBe("succeeded")
    expect(await readdir(first)).toEqual(beforePaths)
    expect(await readFile(path, "utf8")).toBe(before)
    const turn = await submit(started, "ses_macl", `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [{ rootId: "first", ...edit }] } })}`)
    const executions = await started.runtime.storage.listToolExecutions({ turnId: turn.id })
    expect(executions[0]?.state, JSON.stringify(executions[0]?.content)).toBe("succeeded")
    expect(await readFile(path, "utf8")).toBe(before + "总结。\n")
    expect((await execFileAsync("/usr/bin/xattr", ["-px", "com.apple.macl", path])).stdout.replace(/\s/g, "").toLowerCase()).toBe(macl)
    const changeSets = await createWorkspaceStore(started.runtime.transport).listWorkspaceChangeSets({})
    const applied = changeSets.find(changeSet => changeSet.currentState === "applied")!
    const review = await submit(started, "ses_macl", `CALL:${JSON.stringify({ name: "workspace_review_changeset", input: { rootId: "first", changeSetId: applied.id } })}`)
    const reviewExecution = (await started.runtime.storage.listToolExecutions({ turnId: review.id }))[0]!
    expect(reviewExecution.state).toBe("succeeded")
    expect(JSON.stringify(reviewExecution.content)).not.toMatch(/com\.apple\.macl|baseAttributes|beforeAttributes/)
    const undo = await submit(started, "ses_macl", `CALL:${JSON.stringify({ name: "workspace_undo_changeset", input: { rootId: "first", changeSetId: applied.id } })}`)
    const undoExecution = (await started.runtime.storage.listToolExecutions({ turnId: undo.id }))[0]!
    expect(undoExecution.state).toBe("succeeded")
    expect(JSON.stringify(undoExecution.content)).not.toMatch(/com\.apple\.macl|baseAttributes|beforeAttributes/)
    expect(await readFile(path, "utf8")).toBe(before)
    expect((await execFileAsync("/usr/bin/xattr", ["-px", "com.apple.macl", path])).stdout.replace(/\s/g, "").toLowerCase()).toBe(macl)
  })

  it.runIf(process.platform === "darwin")("runs structured commands under the selected access preset and OS sandbox", async () => {
    const { started, first } = await setup({
      writable: true,
      executionEnvironment: "macos-seatbelt",
      commandPrograms: ["node"],
    })
    const turn = await submit(started, "exec-command", `CALL:${JSON.stringify({
      name: "workspace_exec",
      input: {
        rootId: "first",
        program: "node",
        args: ["-e", "process.stdout.write(require('node:fs').readFileSync('same.txt','utf8'))"],
      },
    })}`)
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!
    const result = execution.content?.find(part => part.type === "json")?.value as any
    expect(execution.state, JSON.stringify(execution.content)).toBe("succeeded")
    expect(result.stdout.text).toBe("FIRST_FILE")
    expect(result.exitCode).toBe(0)
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")

    const denied = await submit(started, "exec-command", `CALL:${JSON.stringify({
      name: "workspace_exec",
      input: { rootId: "first", program: "sh", args: ["-c", "touch shell.txt"] },
    })}`)
    const deniedExecution = (await started.runtime.storage.listToolExecutions({ turnId: denied.id }))[0]!
    expect(deniedExecution.state).toBe("failed")
    expect(JSON.stringify(deniedExecution.content)).toContain("program_not_allowed")
    await expect(readFile(join(first, "shell.txt"), "utf8")).rejects.toMatchObject({ code: "ENOENT" })
  })

  it.runIf(process.platform === "darwin")("denies command writes under a read-only preset", async () => {
    const { started, first } = await setup({
      writable: true,
      executionEnvironment: "macos-seatbelt",
      commandPrograms: ["node"],
    })
    await started.workspace!.port.setAuthority({
      expectedRevision: (await started.workspace!.port.readAuthority()).revision,
      roots: [{ id: "first", path: first }],
    })
    await started.shell.workspaceFolders.configureWorkspacePermissions({
      sessionId: "exec-read-only",
      hostId: "test",
      expectedRevision: null,
      preset: "read_only",
    })
    const turn = await submit(started, "exec-read-only", `CALL:${JSON.stringify({
      name: "workspace_exec",
      input: {
        rootId: "first",
        program: "node",
        args: ["-e", "require('node:fs').writeFileSync('created.txt','blocked')"],
      },
    })}`)
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!
    expect(execution.state).toBe("failed")
    await expect(readFile(join(first, "created.txt"), "utf8")).rejects.toMatchObject({ code: "ENOENT" })
  })

  it.runIf(process.platform === "darwin")("allows workspace-edit network and denies it after narrowing to read-only", async () => {
    let reached = false
    const server = createServer((_request, response) => {
      reached = true
      response.end("WORKSPACE_EDIT_NETWORK")
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    closers.push(() => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
      server.closeAllConnections()
    }))
    const address = server.address()
    if (address === null || typeof address === "string") throw new Error("network fixture did not start")
    const { started } = await setup({
      writable: true,
      executionEnvironment: "macos-seatbelt",
      commandPrograms: ["node"],
    })
    const url = `http://127.0.0.1:${address.port}/`
    const command = `CALL:${JSON.stringify({
      name: "workspace_exec",
      input: {
        rootId: "first",
        program: "node",
        args: ["-e", `fetch(${JSON.stringify(url)}).then(r=>r.text()).then(t=>process.exit(t==="WORKSPACE_EDIT_NETWORK"?0:7),()=>process.exit(7))`],
      },
    })}`
    const allowed = await submit(started, "exec-network", command)
    const allowedExecution = (await started.runtime.storage.listToolExecutions({ turnId: allowed.id }))[0]!
    expect(allowedExecution.state, JSON.stringify(allowedExecution.content)).toBe("succeeded")
    expect(reached).toBe(true)
    await started.shell.workspaceFolders.configureWorkspacePermissions({
      sessionId: "exec-network",
      hostId: "test",
      expectedRevision: null,
      preset: "read_only",
    })
    reached = false
    const denied = await submit(started, "exec-network", command)
    const deniedExecution = (await started.runtime.storage.listToolExecutions({ turnId: denied.id }))[0]!
    expect(deniedExecution.state).toBe("failed")
    expect(reached).toBe(false)
  })

  it.runIf(process.platform === "darwin")("lets fully confirmed commands use the complete program profile and network", async () => {
    let reached = false
    const server = createServer((_request, response) => {
      reached = true
      response.end("FULL_ACCESS_NETWORK")
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    closers.push(() => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
      server.closeAllConnections()
    }))
    const address = server.address()
    if (address === null || typeof address === "string") throw new Error("network fixture did not start")
    const { started, first } = await setup({
      writable: true,
      fullAccess: true,
      executionEnvironment: "macos-seatbelt",
      commandPrograms: ["node"],
    })
    await started.shell.workspaceFolders.configureWorkspacePermissions({
      sessionId: "exec-full",
      hostId: "test",
      expectedRevision: null,
      preset: "full_access",
      confirmFullAccess: true,
    })
    const url = `http://127.0.0.1:${address.port}/`
    const turn = await submit(started, "exec-full", `CALL:${JSON.stringify({
      name: "workspace_exec",
      input: {
        rootId: "first",
        program: "node",
        args: ["-e", `fetch(${JSON.stringify(url)}).then(r=>r.text()).then(t=>require('node:fs').writeFileSync('full.txt',t),()=>process.exit(7))`],
      },
    })}`)
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!
    expect(execution.state, JSON.stringify(execution.content)).toBe("succeeded")
    expect(reached).toBe(true)
    expect(await readFile(join(first, "full.txt"), "utf8")).toBe("FULL_ACCESS_NETWORK")
  })

  it("directs unapproved absolute image reads through scoped access approval", async () => {
    const { started, storeDir } = await setup()
    const outside = join(storeDir, "outside.png")
    await writeFile(outside, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"))
    const turn = await submit(started, "image-outside", `CALL:${JSON.stringify({
      name: "workspace_read_image",
      input: { path: outside },
    })}`)
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!
    expect(execution.state).toBe("failed")
    expect(JSON.stringify(execution.content)).toContain("workspace_request_access")
  })

  it.runIf(process.platform === "darwin")("keeps a per-folder read-only lock under full access", async () => {
    const { started, first } = await setup({
      writable: true,
      fullAccess: true,
      executionEnvironment: "macos-seatbelt",
      commandPrograms: ["node"],
    })
    await started.workspace!.port.setAuthority({
      expectedRevision: (await started.workspace!.port.readAuthority()).revision,
      roots: [{ id: "first", path: first }],
    })
    await started.shell.workspaceFolders.configureWorkspacePermissions({
      sessionId: "exec-locked",
      hostId: "test",
      expectedRevision: null,
      preset: "full_access",
      confirmFullAccess: true,
    })
    const turn = await submit(started, "exec-locked", `CALL:${JSON.stringify({
      name: "workspace_exec",
      input: {
        rootId: "first",
        program: "sh",
        args: ["-c", "printf 'MUST_NOT_WRITE' > locked.txt"],
      },
    })}`)
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!
    expect(execution.state).toBe("failed")
    await expect(readFile(join(first, "locked.txt"), "utf8")).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("creates a Git-free proposal without modifying the original workspace", async () => {
    const { started, first } = await setup({ writable: true });
    const sessionId = "proposal-without-git";
    const turn = await submit(started, sessionId, `CALL:${JSON.stringify({
      name: "workspace_propose_changes",
      input: {
        rootId: "first",
        title: "Review update",
        changes: [{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "PROPOSED_FILE" }]
      }
    })}`);
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    expect(execution).toMatchObject({ state: "succeeded", toolName: "workspace_propose_changes" });
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE");
    expect(await hasGitDirectory(first)).toBe(false);

    const workspace = createWorkspaceStore(started.runtime.transport);
    const changeSets = await workspace.listWorkspaceChangeSets({});
    expect(changeSets).toHaveLength(1);
    const proposals = await workspace.listWorkspaceChangeProposals({});
    expect(proposals).toMatchObject([{ state: "open", changeSetId: changeSets[0]!.id }]);
    const entries = await started.workspace!.review.listChanges({ sessionId, toolCalls: [{
      key: "proposal",
      turnId: execution.turnId,
      sourceMessageId: execution.sourceMessageId,
      toolCallId: execution.toolCallId,
      toolName: execution.toolName
    }] });
    expect(entries[0]?.changes[0]).toMatchObject({ changeKind: "proposal", status: "proposed", actions: ["approve", "reject"] });
    const reference = { sessionId, changeRef: entries[0]!.changes[0]!.changeRef };
    await started.workspace!.review.decideChange({ ...reference, decision: "approve", idempotencyKey: "approve-proposal" });
    await started.workspace!.review.applyChange({ ...reference, idempotencyKey: "apply-proposal" });
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("PROPOSED_FILE");
  });

  it("runs an authorized structured task profile before and after isolated editing", async () => {
    const authorize = vi.fn(async (
      _request: Parameters<NonNullable<WorkspaceControllerDependencies["taskProfilePolicy"]>["authorize"]>[0]
    ) => true);
    const { started, first } = await setup({
      writable: true,
      isolation: true,
      taskProfilePolicy: {
        allowedPrograms: new Set(["node"]),
        authorize
      }
    });
    await initializeRepository(first);
    await writeFile(join(first, ".gitignore"), "escape.txt\n.env.local\nconfig/local.*\nreuse-cache/\n");
    await mkdir(join(first, ".wanex"), { recursive: true });
    await mkdir(join(first, "config"), { recursive: true });
    await mkdir(join(first, "reuse-cache"), { recursive: true });
    await writeFile(join(first, ".env.local"), "LOCAL_ONLY");
    await writeFile(join(first, "config/local.json"), "CONFIG");
    await writeFile(join(first, "reuse-cache/value.txt"), "CACHE");
    await writeFile(join(first, ".wanex/task-profile.json"), JSON.stringify({
      version: 1,
      materialize: {
        copy: [".env.local", "config/local.*"],
        reuse: ["reuse-cache"]
      },
      prepare: [{ program: "node", args: ["-e", "process.exit(0)"] }],
      verify: [{
        program: "node",
        args: ["-e", "const fs=require('node:fs');const read=p=>fs.readFileSync(p,'utf8');if(read('same.txt')!=='PROFILE_EDIT'||read('.env.local')!=='LOCAL_ONLY'||read('config/local.json')!=='CONFIG'||read('reuse-cache/value.txt')!=='CACHE')process.exit(1);fs.writeFileSync('reuse-cache/value.txt','WORKTREE_MUTATION');fs.writeFileSync('generated.txt','DO_NOT_PROPOSE')"]
      }]
    }));
    const turn = await submit(started, "task-profile", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "PROFILE_EDIT" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    const result = execution.content?.find(part => part.type === "json")?.value as any;
    expect(execution.state, JSON.stringify(execution.content)).toBe("succeeded");
    expect(result.profile).toEqual({
      materialization: {
        status: "passed",
        configuredPaths: 3,
        matchedPaths: 3,
        materializedEntries: 4,
        copiedFiles: 2,
        reusedFiles: 1,
        skippedFiles: 0,
        bytes: 21
      },
      preparation: { status: "passed", commandCount: 1, optionalFailures: 0 },
      verification: { status: "passed", commandCount: 1, optionalFailures: 0 }
    });
    expect(result.profileDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(authorize.mock.calls[0]?.[0]).toMatchObject({ rootId: "first", digest: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE");
    expect(await readFile(join(first, "reuse-cache/value.txt"), "utf8")).toBe("CACHE");
    const workspace = createWorkspaceStore(started.runtime.transport);
    const proposals = await workspace.listWorkspaceChangeProposals({});
    expect(proposals).toHaveLength(1);
    const changes = await workspace.getWorkspaceChangeSet({ changeSetId: proposals[0]!.changeSetId });
    expect(JSON.stringify(changes)).toContain("PROFILE_EDIT");
    expect(JSON.stringify(changes)).not.toContain("LOCAL_ONLY");
    expect(JSON.stringify(changes)).not.toContain("DO_NOT_PROPOSE");
    expect(JSON.stringify(changes)).not.toContain("CACHE");
  });

  it("fails closed before creating a worktree when a profile is not authorized", async () => {
    const { started, first } = await setup({ writable: true, isolation: true });
    await initializeRepository(first);
    await mkdir(join(first, ".wanex"), { recursive: true });
    await writeFile(join(first, ".wanex/task-profile.json"), JSON.stringify({
      version: 1,
      materialize: { copy: [".env.local"] }
    }));
    const before = (await execFileAsync("git", ["-C", first, "worktree", "list", "--porcelain"])).stdout;
    const turn = await submit(started, "unauthorized-profile", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "WRONG" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    expect(execution.state).toBe("failed");
    expect(JSON.stringify(execution.content)).toContain("profile_not_authorized");
    expect((await execFileAsync("git", ["-C", first, "worktree", "list", "--porcelain"])).stdout).toBe(before);
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE");
  });

  it("serves a retained worktree preview and releases it when stopped", async () => {
    const { started, first } = await setupPreviewProject();
    const turn = await submit(started, "preview-session", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "PREVIEW_EDIT" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    const result = execution.content?.find(part => part.type === "json")?.value as any;
    expect(execution.state, JSON.stringify(execution.content)).toBe("succeeded");
    expect(result.preview).toMatchObject({
      status: "ready",
      id: expect.stringMatching(/^wprev_[0-9a-f]{64}$/),
      url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/$/)
    });
    expect(await httpText(result.preview.url)).toBe("PREVIEW");
    const workspace = createWorkspaceStore(started.runtime.transport);
    expect(await workspace.listWorkspaceTaskRuns({})).toMatchObject([
      { run: { state: "proposed", outcome: "proposed" } }
    ]);
    expect(await isolatedWorktreePaths(first)).toHaveLength(1);

    const stopped = await submit(started, "preview-session", `CALL:${JSON.stringify({
      name: "workspace_stop_preview",
      input: { previewId: result.preview.id }
    })}`);
    const stopExecution = (await started.runtime.storage.listToolExecutions({ turnId: stopped.id }))[0]!;
    expect(stopExecution.state, JSON.stringify(stopExecution.content)).toBe("succeeded");
    expect((await workspace.listWorkspaceTaskRuns({}))[0]?.run.state).toBe("released");
    expect(await isolatedWorktreePaths(first)).toHaveLength(0);
    await expect.poll(async () => await httpText(result.preview.url)).toBe("unavailable");
  });

  it("stops a retained preview when its proposal is rejected", async () => {
    const { started, first } = await setupPreviewProject();
    const sessionId = "preview-reject";
    const turn = await submit(started, sessionId, isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "REJECT_EDIT" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    const result = execution.content?.find(part => part.type === "json")?.value as any;
    expect(await httpText(result.preview.url)).toBe("PREVIEW");
    const changes = await started.workspace!.review.listChanges({
      sessionId,
      toolCalls: [{
        key: "preview-reject",
        turnId: execution.turnId,
        sourceMessageId: execution.sourceMessageId,
        toolCallId: execution.toolCallId,
        toolName: execution.toolName
      }]
    });
    await started.workspace!.review.decideChange({
      sessionId,
      changeRef: changes[0]!.changes[0]!.changeRef,
      decision: "reject",
      idempotencyKey: "reject-preview"
    });
    expect((await createWorkspaceStore(started.runtime.transport).listWorkspaceTaskRuns({}))[0]?.run.state).toBe("released");
    await expect.poll(async () => await httpText(result.preview.url)).toBe("unavailable");
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE");
  });

  it("applies an approved preview candidate and releases its retained worktree", async () => {
    const { started, first } = await setupPreviewProject();
    const sessionId = "preview-apply";
    const turn = await submit(started, sessionId, isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "APPLIED_PREVIEW" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    const result = execution.content?.find(part => part.type === "json")?.value as any;
    const changes = await started.workspace!.review.listChanges({
      sessionId,
      toolCalls: [{
        key: "preview-apply",
        turnId: execution.turnId,
        sourceMessageId: execution.sourceMessageId,
        toolCallId: execution.toolCallId,
        toolName: execution.toolName
      }]
    });
    const reference = { sessionId, changeRef: changes[0]!.changes[0]!.changeRef };
    await started.workspace!.review.decideChange({ ...reference, decision: "approve", idempotencyKey: "approve-preview" });
    await expect.poll(async () => await httpText(result.preview.url)).toBe("PREVIEW");
    await started.workspace!.review.applyChange({ ...reference, idempotencyKey: "apply-preview" });
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("APPLIED_PREVIEW");
    expect((await createWorkspaceStore(started.runtime.transport).listWorkspaceTaskRuns({}))[0]?.run.state).toBe("released");
    await expect.poll(async () => await httpText(result.preview.url)).toBe("unavailable");
  });

  it("keeps preview failure in attention without publishing a proposal", async () => {
    const { started, first } = await setup({
      writable: true,
      isolation: true,
      taskProfilePolicy: {
        allowedPrograms: new Set(["node"]),
        authorize: async () => true
      }
    });
    await initializeRepository(first);
    await mkdir(join(first, ".wanex"), { recursive: true });
    await writeFile(join(first, ".wanex/task-profile.json"), JSON.stringify({
      version: 1,
      preview: {
        provider: "web",
        launch: { program: "node", args: ["-e", "process.exit(1)"], timeoutMs: 2_000 }
      }
    }));
    const turn = await submit(started, "preview-failure", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "WRONG" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    const result = execution.content?.find(part => part.type === "json")?.value as any;
    expect(execution.state).toBe("failed");
    expect(result).toMatchObject({
      state: "attention",
      code: "profile_preview_failed",
      preview: { status: "failed", failureCode: "profile_preview_failed" }
    });
    expect(await createWorkspaceStore(started.runtime.transport).listWorkspaceChangeProposals({})).toHaveLength(0);
    expect(await isolatedWorktreePaths(first)).toHaveLength(1);
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE");
  });

  it("rejects disallowed profile programs before creating a worktree", async () => {
    const { started, first } = await setup({
      writable: true,
      isolation: true,
      taskProfilePolicy: {
        allowedPrograms: new Set(["git"]),
        authorize: async () => true
      }
    });
    await initializeRepository(first);
    await mkdir(join(first, ".wanex"), { recursive: true });
    await writeFile(join(first, ".wanex/task-profile.json"), JSON.stringify({
      version: 1,
      prepare: [{ program: "node", args: ["-e", "process.exit(0)"] }]
    }));
    const before = await isolatedWorktreePaths(first);
    const turn = await submit(started, "disallowed-profile-program", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "WRONG" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    expect(execution.state).toBe("failed");
    expect(JSON.stringify(execution.content)).toContain("profile_program_not_allowed");
    expect(await isolatedWorktreePaths(first)).toEqual(before);
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE");
  });

  it("rejects symlinks in profile materialization before creating a worktree", async () => {
    const { started, first, outside } = await setup({
      writable: true,
      isolation: true,
      taskProfilePolicy: {
        allowedPrograms: new Set(),
        authorize: async () => true
      }
    });
    await initializeRepository(first);
    await mkdir(join(first, ".wanex"), { recursive: true });
    await writeFile(join(first, ".wanex/task-profile.json"), JSON.stringify({
      version: 1,
      materialize: { copy: ["local-link"] }
    }));
    await symlink(join(outside, "secret.txt"), join(first, "local-link"), "file");
    const turn = await submit(started, "unsafe-materialization", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "WRONG" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    expect(execution.state).toBe("failed");
    expect(JSON.stringify(execution.content)).toContain("profile_materialization_unsafe");
    expect(await createWorkspaceStore(started.runtime.transport).listWorkspaceChangeProposals({})).toHaveLength(0);
    expect(await isolatedWorktreePaths(first)).toHaveLength(0);
  });

  it("rejects overlapping copy and reuse materialization scopes", async () => {
    const { started, first } = await setup({
      writable: true,
      isolation: true,
      taskProfilePolicy: {
        allowedPrograms: new Set(),
        authorize: async () => true
      }
    });
    await initializeRepository(first);
    await mkdir(join(first, ".wanex"), { recursive: true });
    await mkdir(join(first, "config/cache"), { recursive: true });
    await writeFile(join(first, ".wanex/task-profile.json"), JSON.stringify({
      version: 1,
      materialize: {
        copy: ["config"],
        reuse: ["config/cache"]
      }
    }));
    const turn = await submit(started, "overlapping-materialization", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "WRONG" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    expect(execution.state).toBe("failed");
    expect(JSON.stringify(execution.content)).toContain("profile_materialization_unsafe");
    expect(await isolatedWorktreePaths(first)).toHaveLength(0);
  });

  it("rejects changes to profile-materialized paths before applying", async () => {
    const { started, first } = await setup({
      writable: true,
      isolation: true,
      taskProfilePolicy: {
        allowedPrograms: new Set(),
        authorize: async () => true
      }
    });
    await initializeRepository(first);
    await writeFile(join(first, ".gitignore"), "escape.txt\n.env.local\n");
    await mkdir(join(first, ".wanex"), { recursive: true });
    await writeFile(join(first, ".env.local"), "LOCAL_ONLY");
    await writeFile(join(first, ".wanex/task-profile.json"), JSON.stringify({
      version: 1,
      materialize: { copy: [".env.local"] }
    }));
    const turn = await submit(started, "materialized-path-conflict", isolated([{
      path: ".env.local",
      kind: "update",
      baseText: "WORKTREE_BASELINE",
      targetText: "MUST_NOT_APPLY"
    }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    const result = execution.content?.find(part => part.type === "json")?.value as any;
    expect(execution.state).toBe("failed");
    expect(result).toMatchObject({
      state: "attention",
      code: "profile_materialization_unsafe",
      profile: {
        materialization: {
          status: "failed",
          copiedFiles: 1,
          failureCode: "profile_materialization_unsafe"
        }
      }
    });
    expect(await readFile(join(first, ".env.local"), "utf8")).toBe("LOCAL_ONLY");
    expect(await createWorkspaceStore(started.runtime.transport).listWorkspaceChangeProposals({})).toHaveLength(0);
  });

  it("does not apply changes when profile preparation fails", async () => {
    const { started, first } = await setup({
      writable: true,
      isolation: true,
      taskProfilePolicy: {
        allowedPrograms: new Set(["node"]),
        authorize: async () => true
      }
    });
    await initializeRepository(first);
    await mkdir(join(first, ".wanex"), { recursive: true });
    await writeFile(join(first, ".wanex/task-profile.json"), JSON.stringify({
      version: 1,
      prepare: [
        { program: "node", args: ["-e", "process.exit(1)"], required: false },
        { program: "node", args: ["-e", "process.exit(1)"] }
      ]
    }));
    const turn = await submit(started, "prepare-failure", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "MUST_NOT_APPLY" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    const result = execution.content?.find(part => part.type === "json")?.value as any;
    expect(execution.state).toBe("failed");
    expect(result).toMatchObject({
      state: "attention",
      code: "profile_command_failed",
      profile: {
        preparation: {
          status: "failed",
          commandCount: 2,
          optionalFailures: 1,
          failureCode: "profile_command_failed"
        },
        verification: { status: "not_configured" }
      }
    });
    const workspace = createWorkspaceStore(started.runtime.transport);
    expect(await workspace.listWorkspaceChangeProposals({})).toHaveLength(0);
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE");
    expect(await isolatedWorktreePaths(first)).toHaveLength(1);
  });

  it("publishes incomplete changes when verification fails with proven cleanup", async () => {
    const { started, first } = await setup({
      writable: true,
      isolation: true,
      taskProfilePolicy: {
        allowedPrograms: new Set(["node"]),
        authorize: async () => true
      }
    });
    await initializeRepository(first);
    await mkdir(join(first, ".wanex"), { recursive: true });
    await writeFile(join(first, ".wanex/task-profile.json"), JSON.stringify({
      version: 1,
      verify: [{ program: "node", args: ["-e", "process.exit(1)"] }]
    }));
    const turn = await submit(started, "verify-failure", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "APPLIED_IN_WORKTREE" }]));
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!;
    const result = execution.content?.find(part => part.type === "json")?.value as any;
    expect(execution.state).toBe("failed");
    expect(result).toMatchObject({
      state: "released",
      outcome: "proposed",
      code: "profile_command_failed",
      profile: {
        preparation: { status: "not_configured" },
        verification: {
          status: "failed",
          commandCount: 1,
          failureCode: "profile_command_failed"
        }
      }
    });
    const workspace = createWorkspaceStore(started.runtime.transport);
    expect(await workspace.listWorkspaceChangeProposals({})).toMatchObject([{ metadata: { incomplete: true, executionOutcome: "failed" } }]);
    const worktrees = await isolatedWorktreePaths(first);
    expect(worktrees).toHaveLength(0);
    const changes = await workspace.getWorkspaceChangeSet({ changeSetId: result.changeSetId });
    expect(changes?.changeSet.changes[0]?.targetText).toBe("APPLIED_IN_WORKTREE");
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE");
  });

  it("persists a directory-input rejection without applying earlier changes or replaying the call", async () => {
    const { started, first, provider } = await setup({ writable: true });
    const apply = vi.spyOn(WorkspaceRuntime.prototype, "applyChangeSet");
    for (const [index, target] of [{}, { rootId: "first", grantId: "invalid-grant" }].entries()) {
      const sessionId = `invalid-target-${index}`;
      const turn = await submit(started, sessionId, `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [
        { rootId: "first", path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "MUST_NOT_WRITE" },
        { ...target, path: "new.txt", kind: "create", targetText: "MUST_NOT_WRITE" }
      ] } })}`);
      const executions = await started.runtime.storage.listToolExecutions({ turnId: turn.id });
      expect(executions).toHaveLength(1);
      const execution = executions[0]!;
      expect(execution).toMatchObject({ state: "denied", attemptCount: 0, permission: { status: "deny", reason: expect.stringMatching(/^invalid_tool_input:.*\/changes\/1/) } });
      const detailRef = Buffer.from(JSON.stringify({ sessionId, turnId: execution.turnId, sourceMessageId: execution.sourceMessageId, toolCallId: execution.toolCallId, toolName: execution.toolName })).toString("base64url");
      const requests = provider.requests.length;
      if (index === 0) {
        const blocks = (await started.shell.operationDetails!.readDetail({ sessionId, detailRef })).blocks;
        expect(blocks).toEqual([
          { type: "change_plan", totalFileCount: 2, files: [
            { path: "same.txt", kind: "update", before: { text: "FIRST_FILE", truncated: false }, after: { text: "MUST_NOT_WRITE", truncated: false } },
            { path: "new.txt", kind: "create", after: { text: "MUST_NOT_WRITE", truncated: false } },
          ] },
          { type: "notice", code: "target_directory_invalid" },
        ]);
      }
      else await expect(started.shell.operationDetails!.readDetail({ sessionId, detailRef })).rejects.toThrow("unavailable");
      expect(provider.requests).toHaveLength(requests);
      expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE");
      expect(await stat(join(first, "new.txt")).catch(() => null)).toBeNull();
    }
    expect(apply).not.toHaveBeenCalled();
  });
  it("opens exact transcript evidence after settlement/restart without rereading files or replaying effects", async () => {
    const storeDir = await directory(), provider = await providerFixture()
    const workspace = { hostId: "detail-host", taskDirectory: join(storeDir, "outputs") }
    const started = await start(storeDir, provider.endpoint, workspace), sessionId = "detail-session"
    const written = await submit(started, sessionId, "Create a deliverable in this conversation's working directory.")
    const history = await started.shell.readSessionTranscript({ sessionId })
    if (history.kind !== "assistant.session-transcript.found") throw new Error("missing history")
    const edit = history.transcript.rows.flatMap(row => row.parts).find(part => part.type === "tool" && part.name === "workspace_apply_changeset")
    if (edit?.type !== "tool" || edit.detailRef === undefined) throw new Error("missing exact edit reference")
    const changes = await started.shell.operationDetails!.readDetail({ sessionId, detailRef: edit.detailRef })
    expect(changes.blocks).toContainEqual(expect.objectContaining({ type: "changes", change: expect.objectContaining({ status: "applied", files: [expect.objectContaining({ path: "output.txt", after: { text: "DELIVERABLE", truncated: false } })] }) }))
    const readTurn = await submit(started, sessionId, read(["output.txt"]))
    const current = await started.shell.readTrackedConversationOperation({ sessionId })
    if (current.kind !== "assistant.conversation-operation.found") throw new Error("missing operation")
    const part = current.operation.transcript.rows.flatMap(row => row.parts).find(part => part.type === "tool")
    if (part?.type !== "tool" || part.detailRef === undefined) throw new Error("missing exact read reference")
    const request = { sessionId, detailRef: part.detailRef }
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: workspace.hostId })
    const grant = (await access.listGrants({ sessionId }))[0]!
    await writeFile(join(grant.root.path, "output.txt"), "CHANGED AFTER THE READ")
    const calls = provider.requests.length
    expect((await started.shell.operationDetails!.readDetail(request)).blocks).toContainEqual({ type: "text", title: "Returned file content", text: "DELIVERABLE", truncated: false })
    expect(await started.runtime.storage.listToolExecutions({ turnId: written.id })).toHaveLength(2)
    expect(await started.runtime.storage.listToolExecutions({ turnId: readTurn.id })).toHaveLength(1)
    await createAssistantHostHandle(started).close()
    const restarted = await start(storeDir, provider.endpoint, workspace)
    expect((await restarted.shell.operationDetails!.readDetail(request)).blocks).toContainEqual(expect.objectContaining({ text: "DELIVERABLE" }))
    expect(provider.requests).toHaveLength(calls)
    await restarted.workspace!.folders.revokeFolder({ sessionId, grantId: grant.id, idempotencyKey: "revoke-detail" })
    await expect(restarted.shell.operationDetails!.readDetail(request)).rejects.toThrow("unavailable")
    expect(await readFile(join(grant.root.path, "output.txt"), "utf8")).toBe("CHANGED AFTER THE READ")
  })

  it("keeps inherited detail reads bound to every frozen Session and live ancestor grant after restart", async () => {
    const storeDir = await directory(), provider = await providerFixture(), workspace = { hostId: "inherited-detail", taskDirectory: join(storeDir, "outputs") }
    const started = await start(storeDir, provider.endpoint, workspace)
    await submit(started, "detail-parent", "hello")
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: workspace.hostId }), grant = (await access.listGrants({ sessionId: "detail-parent" }))[0]!
    await writeFile(join(grant.root.path, "note.txt"), "inherited evidence")
    const parent = await prepare(started, "detail-parent", "detail-parent")
    await started.runtime.storage.createSession({ id: "detail-child", kind: "agent" })
    const content = [{ id: "child-part", type: "text" as const, text: `CALL:${JSON.stringify({ name: "workspace_read_text", input: { rootId: grant.root.id, path: "note.txt" } })}` }]
    const child = await started.shell.trustedExecution.prepareExecutionBinding({ sessionId: "detail-child", inputId: "child-input", turnId: "child-turn", content, inheritedContextBinding: parent.request.executionBinding })
    const receipt = await started.runtime.storage.submitSessionTurn({ sessionId: "detail-child", id: "child-input", turnId: "child-turn", principalId: "workspace-test", idempotencyKey: "child-detail", content, executionBinding: child.binding })
    child.context.commit(); parent.context.rollback()
    expect((await terminal(started, receipt.turn.id)).state).toBe("succeeded")
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: receipt.turn.id }))[0]!
    const detailRef = Buffer.from(JSON.stringify({ sessionId: execution.sessionId, turnId: execution.turnId, sourceMessageId: execution.sourceMessageId, toolCallId: execution.toolCallId, toolName: execution.toolName })).toString("base64url")
    const request = { sessionId: "detail-child", detailRef }
    expect((await started.shell.operationDetails!.readDetail(request)).blocks).toContainEqual(expect.objectContaining({ text: "inherited evidence" }))
    const binding = (await started.runtime.storage.getSessionTurn(receipt.turn.id))!.executionBinding
    await createAssistantHostHandle(started).close()
    const restarted = await start(storeDir, provider.endpoint, workspace)
    expect((await restarted.shell.operationDetails!.readDetail(request)).blocks).toContainEqual(expect.objectContaining({ text: "inherited evidence" }))
    await restarted.workspace!.folders.revokeFolder({ sessionId: "detail-parent", grantId: grant.id, idempotencyKey: "revoke-inherited-detail" })
    await expect(restarted.shell.operationDetails!.readDetail(request)).rejects.toThrow("unavailable")
    expect((await restarted.runtime.storage.getSessionTurn(receipt.turn.id))!.executionBinding).toEqual(binding)
    expect(await restarted.runtime.storage.listToolExecutions({ turnId: receipt.turn.id })).toEqual([execution])
  })

  it("prepares the default workspace before the first Provider request and preserves outputs after restart without a setup tool", async () => {
    const storeDir = await directory(), provider = await providerFixture()
    const workspace = { hostId: "task-host", taskDirectory: join(storeDir, "outputs") }
    const started = await start(storeDir, provider.endpoint, workspace)
    await expect(stat(workspace.taskDirectory)).rejects.toMatchObject({ code: "ENOENT" })
    const first = await submit(started, "ses_task", "hello")
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: workspace.hostId })
    const grants = await access.listGrants({ sessionId: "ses_task" })
    expect(grants).toHaveLength(1)
    const grant = grants[0]!
    const system = JSON.stringify(provider.requests[0]!.messages.filter(message => message.role === "system"))
    expect(system).toContain('defaultWorkspace')
    expect(system).toContain(grant.root.id)
    expect(system).not.toContain(grant.root.path)
    expect(system).not.toContain('\\\\"cwd\\\\":null')
    expect(JSON.stringify(first.executionBinding.toolSnapshot)).not.toContain("workspace_prepare_task_directory")
    expect(await started.runtime.storage.listToolExecutions({ turnId: first.id })).toEqual([])
    expect(await started.shell.workspaceFolders.listWorkspaceFolders({ sessionId: "ses_task" })).toMatchObject({ folders: [], recent: [] })
    const written = await submit(started, "ses_task", "Create a deliverable in this conversation's working directory.")
    expect((await started.runtime.storage.listToolExecutions({ turnId: written.id })).map(tool => tool.toolName)).toEqual(["workspace_list_directory", "workspace_apply_changeset"])
    const activities = await started.runtime.storage.listToolExecutions({turnId:written.id})
    expect(activities[0]?.activity).toMatchObject({call:{action:"list",targets:["."]},result:{details:[{label:"Outcome",value:"Completed"},{label:"Entries",value:"0"}]}})
    expect(activities[1]?.activity).toMatchObject({call:{action:"edit",targets:["output.txt"]},result:{summary:"Applied text changes",details:[{label:"Outcome",value:"1/1 roots applied"},{label:"output.txt",value:"create"}]}})
    expect(await readFile(join(grant.root.path, "output.txt"), "utf8")).toBe("DELIVERABLE")
    expect(await started.workspace!.port.readAuthority()).toMatchObject({ roots: [] })
    await createAssistantHostHandle(started).close()
    const restarted = await start(storeDir, provider.endpoint, workspace)
    await submit(restarted, "ses_task", "hello again")
    expect(await createWorkspaceAccessStore(restarted.runtime.storage, { hostId: workspace.hostId }).listGrants({ sessionId: "ses_task" })).toHaveLength(1)
    expect(await readFile(join(grant.root.path, "output.txt"), "utf8")).toBe("DELIVERABLE")
    expect(await readdir(workspace.taskDirectory)).toHaveLength(1)
    await submit(restarted, "ses_other_task", "hello")
    expect(await readdir(workspace.taskDirectory)).toHaveLength(2)
    expect(await restarted.shell.workspaceFolders.listWorkspaceFolders({ sessionId: "ses_other_task" })).toMatchObject({ folders: [], recent: [] })
  })

  it.each(["child-upgrade", "ancestor-revocation", "grant-revocation", "missing-allocation", "changed-marker"] as const)("preserves the inherited owned workspace through restart after %s without allocating a replacement", async change => {
    const storeDir = await directory(), provider = await providerFixture()
    const workspace = { hostId: "owned-inheritance", taskDirectory: join(storeDir, "outputs") }
    const started = await start(storeDir, provider.endpoint, workspace)
    const parentSession = "owned-parent", childSession = "owned-child"
    await submit(started, parentSession, "hello")
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: workspace.hostId })
    const grant = (await access.listGrants({ sessionId: parentSession }))[0]!
    const parent = await prepare(started, parentSession, "owned_parent")
    if (change === "child-upgrade") await started.workspace!.folders.configurePermissions!({ sessionId: childSession, hostId: workspace.hostId, expectedRevision: null, preset: "read_only" })
    await started.runtime.storage.createSession({ id: childSession, kind: "agent" })
    const content = [{ id: "owned_child_part", type: "text" as const, text: `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [{ rootId: grant.root.id, path: "not-allowed.txt", kind: "create", targetText: "MUST_NOT_WRITE" }] } })}` }]
    const child = await started.shell.trustedExecution.prepareExecutionBinding({ sessionId: childSession, inputId: "owned_child_input", turnId: "owned_child_turn", content, inheritedContextBinding: parent.request.executionBinding })
    expect(child.binding.toolSnapshot).toEqual(parent.request.executionBinding.toolSnapshot)
    const generation = child.binding.admissionConditions!.find(item => item.key.includes(".generation."))!
    const frozen = (await started.runtime.storage.getConfigEntry(generation.key))!.value
    await started.shell.dispose()
    const receipt = await started.runtime.storage.submitSessionTurn({ sessionId: childSession, id: "owned_child_input", turnId: "owned_child_turn", principalId: "workspace-test", idempotencyKey: "owned-child", content, executionBinding: child.binding })
    child.context.commit()
    if (change === "child-upgrade" || change === "ancestor-revocation") {
      await started.workspace!.folders.configurePermissions!(change === "child-upgrade"
        ? { sessionId: childSession, hostId: workspace.hostId, expectedRevision: 1, preset: "workspace_edit" }
        : { sessionId: parentSession, hostId: workspace.hostId, expectedRevision: null, preset: "read_only" })
    } else if (change === "grant-revocation") {
      await started.workspace!.folders.revokeFolder({ sessionId: parentSession, grantId: grant.id, idempotencyKey: "revoke-owned" })
    } else if (change === "missing-allocation") {
      const key = `assistant.workspace.${workspace.hostId}.task.${digest(parentSession)}`
      const entry = (await started.runtime.storage.getConfigEntry(key))!
      await started.runtime.storage.compareAndApplyConfigMutations({ conditions: [{ key, expectedRevision: entry.revision }], puts: [], deletes: [key] })
    } else await writeFile(join(grant.root.path, ".wanex-task-owner"), "replaced")
    parent.context.rollback()
    await createAssistantHostHandle(started).close()
    const calls = provider.requests.length
    const restarted = await start(storeDir, provider.endpoint, workspace)
    const completed = await terminal(restarted, receipt.turn.id)
    const restricted = change === "child-upgrade" || change === "ancestor-revocation"
    expect(completed.state, JSON.stringify(completed.error)).toBe(restricted ? "succeeded" : "failed")
    expect(completed.executionBinding).toEqual(child.binding)
    expect((await restarted.runtime.storage.getConfigEntry(generation.key))!.value).toEqual(frozen)
    expect(await stat(join(grant.root.path, "not-allowed.txt")).catch(() => null)).toBeNull()
    expect(await readdir(workspace.taskDirectory)).toHaveLength(1)
    expect(await createWorkspaceAccessStore(restarted.runtime.storage, { hostId: workspace.hostId }).listGrants({ sessionId: childSession })).toEqual([])
    const tools = await restarted.runtime.storage.listToolExecutions({ turnId: receipt.turn.id })
    if (restricted) expect(tools.map(tool => tool.state)).toEqual(["denied"])
    else { expect(tools).toEqual([]); expect(provider.requests).toHaveLength(calls) }
  })

  it("keeps an explicitly selected project cwd without allocating a default directory", async () => {
    const storeDir = await directory(), provider = await providerFixture()
    const root = join(storeDir, "project"), taskDirectory = join(storeDir, "outputs")
    await mkdir(root)
    await writeFile(join(root, "note.txt"), "selected project")
    const started = await start(storeDir, provider.endpoint, { hostId: "selected-project", initialRoots: [{ id: "project", path: root }], taskDirectory })
    await started.runtime.storage.createSession({ id: "selected", kind: "agent" })
    await started.workspace!.port.setContext({ sessionId: "selected", expectedRevision: null, context: { rootIds: ["project"], cwd: root } })
    await submit(started, "selected", read(["note.txt"]))
    expect(JSON.stringify(provider.requests)).toContain("selected project")
    expect(JSON.stringify(provider.requests)).not.toContain("session_owned")
    await expect(stat(taskDirectory)).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("lists the default cwd under read-only limits with bounded output and rejects traversal and symlinks", async () => {
    const storeDir = await directory(), provider = await providerFixture()
    const workspace = { hostId: "owned-list", taskDirectory: join(storeDir, "outputs"), permissionCeiling: "read_only" as const }
    const started = await start(storeDir, provider.endpoint, workspace)
    await submit(started, "listing", "hello")
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: workspace.hostId })
    const grant = (await access.listGrants({ sessionId: "listing" }))[0]!
    for (let index = 0; index < 300; index++) await writeFile(join(grant.root.path, `file-${index}.txt`), "read-only fixture")
    const text = (path: string) => `CALL:${JSON.stringify({ name: "workspace_list_directory", input: { path } })}`
    const listed = await submit(started, "listing", text("."))
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: listed.id }))[0]!
    expect(execution.state).toBe("succeeded")
    const output = JSON.stringify(execution.content)
    expect(output).toContain('"truncated":true')
    expect(output.match(/"name":/gu)).toHaveLength(256)
    expect(output).not.toContain(".wanex-task-owner")
    expect(output).not.toContain(grant.root.path)
    for (const path of ["..", "outside"]) {
      if (path === "outside") await symlink(storeDir, join(grant.root.path, path), process.platform === "win32" ? "junction" : "dir")
      const denied = await submit(started, "listing", text(path))
      expect((await started.runtime.storage.listToolExecutions({ turnId: denied.id }))[0]?.state).toBe("failed")
    }
    const mutation = await submit(started, "listing", `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [{ rootId: grant.root.id, path: "blocked.txt", kind: "create", targetText: "NO" }] } })}`)
    expect((await started.runtime.storage.listToolExecutions({ turnId: mutation.id }))[0]?.state).toBe("denied")
    expect(await stat(join(grant.root.path, "blocked.txt")).catch(() => null)).toBeNull()
  })

  it("enforces read-only on real tools and review actions without changing file baselines", async () => {
    const { started, first } = await setup({ writable: true })
    const sessionId = "ses_permissions_readonly"
    await submit(started, sessionId, "hello")
    const changed = await started.shell.workspaceFolders.configureWorkspacePermissions({ sessionId, hostId: "test", expectedRevision: null, preset: "read_only" })
    expect(changed.permissions).toMatchObject({ preset: "read_only", revision: 1 })
    const turn = await submit(started, sessionId, `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [{ rootId: "first", path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "CHANGED" }] } })}`)
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
    expect((await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]).toMatchObject({ state: "denied" })
    await submit(started, sessionId, read([join(first, "same.txt")]))
  })

  it("settles an entered native file transaction before acknowledging permission narrowing", async () => {
    const { started, first } = await setup({ writable: true })
    const sessionId = "ses_permission_transaction"
    let entered!: () => void, release!: () => void
    const hasEntered = new Promise<void>((resolve) => { entered = resolve })
    const released = new Promise<void>((resolve) => { release = resolve })
    const apply = WorkspaceRuntime.prototype.applyChangeSet
    vi.spyOn(WorkspaceRuntime.prototype, "applyChangeSet").mockImplementationOnce(async function (this: WorkspaceRuntime, request) {
      entered(); await released; return await apply.call(this, request)
    })
    const text = `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [{ rootId: "first", path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "COMMITTED" }] } })}`
    const operation = submit(started, sessionId, text)
    await hasEntered
    let acknowledged = false
    const narrowed = started.shell.workspaceFolders.configureWorkspacePermissions({ sessionId, hostId: "test", expectedRevision: null, preset: "read_only" }).then(() => { acknowledged = true })
    expect(acknowledged).toBe(false)
    release(); await narrowed; await operation
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("COMMITTED")
    const denied = await submit(started, sessionId, text)
    expect((await started.runtime.storage.listToolExecutions({ turnId: denied.id }))[0]!.state).toBe("denied")
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("COMMITTED")
  })

  it("allows exact directory requests inside full-access ceilings but still asks outside", async () => {
    const storeDir = await directory(), inside = await directory(), outside = await directory(), provider = await providerFixture()
    await writeFile(join(inside, "inside.txt"), "INSIDE_WITHOUT_ACCESS_TOOL")
    await writeFile(join(inside, "inside.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"))
    const started = await start(storeDir, provider.endpoint, { hostId: "full-host", fullAccessRoots: [inside] })
    const sessionId = "ses_full"
    await started.shell.workspaceFolders.configureWorkspacePermissions({ sessionId, hostId: "full-host", expectedRevision: null, preset: "full_access", confirmFullAccess: true })
    const call = (path: string) => `CALL:${JSON.stringify({ name: "workspace_request_access", input: { path, effects: ["read"], scope: "session" } })}`
    const direct = await submit(started, sessionId, read([join(inside, "inside.txt")]))
    const directExecutions = await started.runtime.storage.listToolExecutions({ turnId: direct.id })
    expect(directExecutions.map(execution => execution.toolName)).toEqual(["workspace_read_text"])
    expect(JSON.stringify(directExecutions[0]?.content)).toContain("INSIDE_WITHOUT_ACCESS_TOOL")
    expect((await createWorkspaceAccessStore(started.runtime.storage, { hostId: "full-host" }).listRequests({ sessionId }))[0]).toMatchObject({ state: "approved", decision: { actorId: "full-host:automatic-full-access", reason: "automatic full access inside the Host ceiling" } })
    const image = await submit(started, sessionId, `CALL:${JSON.stringify({ name: "workspace_read_image", input: { path: join(inside, "inside.png") } })}`)
    const imageExecutions = await started.runtime.storage.listToolExecutions({ turnId: image.id })
    expect(imageExecutions.map(execution => execution.toolName)).toEqual(["workspace_read_image"])
    expect(imageExecutions[0]?.content).toContainEqual(expect.objectContaining({ type: "resource", kind: "image", mediaType: "image/png" }))
    await submit(started, sessionId, call(inside))
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: "full-host" })
    const original = (await access.listGrants({ sessionId }))[0]!
    await submit(started, sessionId, call(inside))
    expect(await access.listGrants({ sessionId })).toHaveLength(1)
    expect((await access.getGrant(original.id))!.expiresAt).toBe(original.expiresAt)
    await started.shell.submitConversationOperation({ sessionId, text: call(outside) })
    await expect.poll(async () => (await started.runtime.storage.listSessionTurns({ sessionId })).at(-1)?.state).toBe("waiting")
    const operation = await started.shell.readTrackedConversationOperation({ sessionId })
    expect(operation.kind).toBe("assistant.conversation-operation.found")
    if (operation.kind !== "assistant.conversation-operation.found") throw new Error("missing operation")
    const approval = operation.operation.approvals!.items[0]!
    await started.shell.resolveTrackedConversationApproval({ sessionId, approvalId: approval.approvalId, expectedApprovalRevision: approval.approvalRevision, decision: "approve_once", workspaceScope: "turn", reason: "only this turn" })
    const latest = (await started.runtime.storage.listSessionTurns({ sessionId })).at(-1)!
    expect((await terminal(started, latest.id)).state).toBe("succeeded")
    const canonicalOutside = await realpath(outside)
    expect((await access.listGrants({ sessionId })).find((grant) => grant.root.path === canonicalOutside)?.scope).toBe("turn")
  })
  it("sends private behavior and Host facts for a greeting without invoking tools or widening authority", async () => {
    const { started, provider, first, second, storeDir } = await setup()
    const authority = await started.workspace!.port.readAuthority()
    const turn = await submit(started, "ses_greeting_context", "hello")
    expect(provider.requests).toHaveLength(1)
    const system = provider.requests[0]!.messages.filter(({ role }) => role === "system")
    expect(system).toHaveLength(1)
    const text = JSON.stringify(system)
    expect(text).toContain("# Assistant behavior")
    expect(text).toContain(`\\"platform\\":\\"${process.platform}\\"`)
    expect(text).toContain('\\"cwd\\":null')
    expect(text).toContain('\\"rootId\\":\\"first\\"')
    expect(text).toContain('\\"rootId\\":\\"second\\"')
    for (const path of [first, second, storeDir]) expect(text).not.toContain(path)
    expect(await started.runtime.storage.listToolExecutions({ turnId: turn.id })).toEqual([])
    expect(await started.workspace!.port.readAuthority()).toEqual(authority)
    expect(started.workspace!.toolPermissionPolicy.snapshot()).toMatchObject({ implementationId: "wanex.assistant.workspace.access-policy" })
    const publicQueries = publicQueryTools({
      sourceTexts: async () => [],
      include: name => name === "web_fetch" || name === "weather_forecast"
    })
    expect(turn.executionBinding.permissionSnapshot).toEqual(
      agentTaskPolicy(publicQueryPolicy(started.workspace!.toolPermissionPolicy, publicQueries)).snapshot()
    )
    const publicMessages = await started.runtime.storage.listSessionMessages({ sessionId: turn.sessionId })
    expect(publicMessages.map(({ role }) => role)).toEqual(["user", "assistant"])
    expect(JSON.stringify(publicMessages)).not.toContain("# Trusted execution environment")
  })

  it("reports absent cwd and empty roots truthfully on a new Desktop-style workspace", async () => {
    const provider = await providerFixture()
    const started = await start(await directory(), provider.endpoint, { hostId: "empty-host" })
    const turn = await submit(started, "ses_empty_environment", "hello")
    const text = JSON.stringify(provider.requests[0]!.messages)
    expect(text).toContain('\\"hostId\\":\\"empty-host\\"')
    expect(text).toContain('\\"cwd\\":null,\\"roots\\":[]')
    expect(text).toContain("not an unreadable computer")
    expect(await started.workspace!.port.readAuthority()).toMatchObject({ roots: [] })
    expect(await started.runtime.storage.listToolExecutions({ turnId: turn.id })).toEqual([])
  })

  it("composes behavior on a capability-minimal Host without adding file tools or execution authority", async () => {
    const provider = await providerFixture()
    const started = await start(await directory(), provider.endpoint)
    const turn = await submit(started, "ses_minimal_environment", "hello")
    const text = JSON.stringify(provider.requests[0])
    expect(text).toContain("Built-in workspace file tools are not composed")
    expect(text).not.toContain("workspace_read_text")
    expect(turn.executionBinding.executionEnvironment).toBeUndefined()
    expect(turn.executionBinding.permissionSnapshot).toEqual(agentTaskPolicy(new LocalToolPermissionPolicy()).snapshot())
    expect(await started.runtime.storage.listToolExecutions({ turnId: turn.id })).toEqual([])
  })

  it("reuses admitted environment text through restart and takes new cwd only on a new turn", async () => {
    const { started, storeDir, workspace, provider, first, second } = await setup()
    await submit(started, "ses_context_restart", "hello")
    await started.workspace!.port.setContext({ sessionId: "ses_context_restart", expectedRevision: null, context: { rootIds: ["first"], cwd: first } })
    const prepared = await prepare(started, "ses_context_restart", "context_restart", read(["same.txt"]))
    const reference = prepared.request.executionBinding.admissionConditions!.find(({ key }) => key.startsWith("assistant.context."))!
    const frozen = await started.runtime.storage.getConfigEntry(reference.key)
    expect(JSON.stringify(frozen?.value)).toContain('\\"cwd\\":{\\"rootId\\":\\"first\\",\\"relativePath\\":\\".\\"}')
    await started.shell.dispose()
    const receipt = await started.runtime.storage.submitSessionTurn(prepared.request)
    prepared.context.commit()
    const selected = await started.workspace!.port.readContext("ses_context_restart")
    await started.workspace!.port.setContext({ sessionId: "ses_context_restart", expectedRevision: selected.revision, context: { rootIds: ["second"], cwd: second } })
    await createAssistantHostHandle(started).close()
    const restarted = await start(storeDir, provider.endpoint, workspace)
    expect((await terminal(restarted, receipt.turn.id)).state).toBe("succeeded")
    expect(await restarted.runtime.storage.getConfigEntry(reference.key)).toEqual(frozen)
    expect(JSON.stringify(provider.requests.at(-1))).toContain("FIRST_FILE")
    expect(JSON.stringify(provider.requests.at(-1))).not.toContain("SECOND_FILE")
    const before = provider.requests.length
    expect((await restarted.runtime.storage.submitSessionTurn(prepared.request)).turn.id).toBe(receipt.turn.id)
    expect(provider.requests).toHaveLength(before)
    await submit(restarted, "ses_context_restart", "new environment")
    const system = JSON.stringify(provider.requests.at(-1)!.messages.filter(({ role }) => role === "system"))
    expect(system).toContain('\\"cwd\\":{\\"rootId\\":\\"second\\",\\"relativePath\\":\\".\\"}')
  })

  it("inherits exact product context and rejects changed or missing frozen records", async () => {
    const { started } = await setup()
    await submit(started, "ses_context_integrity", "hello")
    const prepared = await prepare(started, "ses_context_integrity", "context_integrity")
    const binding = prepared.request.executionBinding
    const reference = binding.admissionConditions!.find(({ key }) => key.startsWith("assistant.context."))!
    const resolveBound = () => resolveAssistantContext({ storage: started.runtime.storage,
      request: { phase: "inheritance", sessionId: "ses_context_integrity", turnId: "child_turn", inputId: "child_input", signal: new AbortController().signal, executionBinding: binding },
      workspace: { hostId: "must-not-use-client-host", cwd: null, roots: [] } })
    const inherited = await resolveBound()
    expect(inherited.condition).toEqual(reference)
    expect(inherited.context!.instructionSnapshot!.sources[0]!.content).not.toContain("must-not-use-client-host")
    const assistant = (await started.runtime.storage.listSessionMessages({ sessionId: "ses_context_integrity" })).find(({ role }) => role === "assistant")!
    const replayMessage = { ...assistant, providerState: [{
      providerId: "fixture", modelId: "fixture-model", stateKind: "tool_replay" as const,
      replayPolicy: "required" as const, payload: { signature: "exact-replay-bytes" },
    }] }
    const original = JSON.stringify(replayMessage)
    const compiled = await inherited.context!.contextCompiler!.compile({ sessionId: "ses_context_integrity", inputs: [], messages: [replayMessage] })
    expect(compiled.messages.find(({ role }) => role === "assistant")?.providerState).toBe(replayMessage.providerState)
    expect(JSON.stringify(replayMessage)).toBe(original)
    const inheritedWorkspace = await started.workspace!.resolve({
      phase: "inheritance", sessionId: "ses_context_integrity", turnId: "child_turn", inputId: "child_input",
      signal: new AbortController().signal, executionBinding: binding,
    })
    expect(inheritedWorkspace?.environmentContext).toMatchObject({ hostId: "test", cwd: null })
    const child = await started.shell.trustedExecution.prepareExecutionBinding({
      sessionId: "ses_context_integrity", turnId: "inherited_child", inputId: "inherited_input",
      content: [{ id: "child_part", type: "text", text: "inherited work" }], inheritedContextBinding: binding,
    })
    expect(child.binding.admissionConditions!.filter(({ key }) => key === reference.key)).toEqual([reference])
    expect(child.binding.contextEvidence).toEqual(binding.contextEvidence)
    expect(child.binding.permissionSnapshot).toEqual(binding.permissionSnapshot)
    expect(child.binding.toolSnapshot).toEqual(binding.toolSnapshot)
    expect(child.binding.executionEnvironment).toEqual(binding.executionEnvironment)
    child.context.rollback()
    await started.runtime.storage.putConfig(reference.key, { text: "replaced context" })
    await expect(resolveBound()).rejects.toThrow("missing or changed")
    await expect(started.runtime.storage.submitSessionTurn(prepared.request)).rejects.toThrow("admission condition changed")
    expect(await started.runtime.storage.getSessionTurn(prepared.request.turnId!)).toBeNull()
    await started.runtime.storage.applyConfigMutations({ puts: [], deletes: [reference.key] })
    await expect(resolveBound()).rejects.toThrow("missing or changed")
    prepared.context.rollback()
  })

  it("does not inject newly introduced product instructions into an older admitted binding", async () => {
    const { started } = await setup()
    await submit(started, "ses_prior_context", "hello")
    const prepared = await prepare(started, "ses_prior_context", "prior_context")
    const current = prepared.request.executionBinding
    const base = { tools: new (await import("@wanex/runtime/tools")).ToolRegistry() }
    const resolved = await resolveAssistantContext({ storage: started.runtime.storage, base,
      request: { phase: "execution", sessionId: "ses_prior_context", turnId: "old_turn", inputId: "old_input", signal: new AbortController().signal,
        executionBinding: { ...current, admissionConditions: current.admissionConditions!.filter(({ key }) => !key.startsWith("assistant.context.")) } } })
    expect(resolved).toEqual({ context: base })
    expect(resolved.context).toBe(base)
    prepared.context.rollback()
  })

  it("prepares isolated text changes in the same Session without changing original roots", async () => {
    const { started, first, second, provider } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    await submit(started, "ses_isolated", "hello")
    await submit(started, "ses_isolated", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "ISOLATED_EDIT" }]))
    const execution = (await started.runtime.storage.listToolExecutions({ turnId: (await started.runtime.storage.listSessionTurns({ sessionId: "ses_isolated" })).at(-1)!.id }))[0]!
    expect(execution.state, JSON.stringify(execution.content)).toBe("succeeded")
    const workspace = createWorkspaceStore(started.runtime.transport)
    const runs = await workspace.listWorkspaceTaskRuns({})
    expect(runs).toHaveLength(1)
    expect(runs[0]?.run).toMatchObject({ state: "released", outcome: "proposed", strategy: "git_worktree", rootIdentity: { hostId: "test", rootId: "first" } })
    const proposal = await workspace.getWorkspaceChangeProposal({ proposalId: runs[0]!.run.proposalId! })
    expect(proposal).not.toBeNull()
    const changes = await workspace.getWorkspaceChangeSet({ changeSetId: runs[0]!.run.changeSetId! })
    expect(JSON.stringify(changes)).toContain("ISOLATED_EDIT")
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
    expect(await execFileAsync("git", ["-C", first, "branch", "--list", "wanex/runtime/*"]).then((result) => result.stdout.trim())).toBe("")
    const toolResults = (await started.runtime.storage.listToolExecutions({ turnId: (await started.runtime.storage.listSessionTurns({ sessionId: "ses_isolated" })).at(-1)!.id }))
    expect(JSON.stringify(toolResults.map((item) => item.content))).not.toContain(first)
    expect(JSON.stringify(toolResults)).toContain(runs[0]!.run.proposalId)
    await submit(started, "ses_isolated", `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [{ rootId: "second", path: "same.txt", kind: "update", baseText: "SECOND_FILE", targetText: "DIRECT_EDIT" }] } })}`)
    expect(await readFile(join(second, "same.txt"), "utf8")).toBe("DIRECT_EDIT")
    expect(await hasGitDirectory(second)).toBe(false)
    expect((await started.runtime.storage.listSessionTurns({ sessionId: "ses_isolated" }))).toHaveLength(3)
    expect(JSON.stringify(provider.requests.at(-1))).toContain("hello")
  })

  it("never falls back to direct editing for unavailable Git roots or conflicting baselines", async () => {
    const { started, first } = await setup({ writable: true, isolation: true })
    await submit(started, "ses_isolation_failure", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "WRONG" }]))
    expect(await hasGitDirectory(first)).toBe(false)
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
    await initializeRepository(first)
    await submit(started, "ses_isolation_failure", isolated([{ path: "same.txt", kind: "update", baseText: "STALE", targetText: "WRONG" }]))
    const runs = await createWorkspaceStore(started.runtime.transport).listWorkspaceTaskRuns({})
    expect(runs).toHaveLength(1)
    expect(runs[0]?.run).toMatchObject({ state: "released", outcome: "execution_failed" })
    expect(runs[0]?.run.proposalId).toBeUndefined()
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
  })

  it("does not grant write or helper configuration through isolated change input", async () => {
    const { started, first } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    const authority = await started.workspace!.port.readAuthority()
    await started.workspace!.port.setAuthority({ expectedRevision: authority.revision, roots: [{ id: "first", path: first, effects: ["read", "create"] }] })
    await submit(started, "ses_isolation_denied", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "WRONG" }]))
    await submit(started, "ses_isolation_denied", `CALL:${JSON.stringify({ name: "workspace_prepare_isolated_changes", input: { rootId: "first", serviceBin: "/untrusted", changes: [{ path: "created.txt", kind: "create", targetText: "WRONG" }] } })}`)
    expect(await createWorkspaceStore(started.runtime.transport).listWorkspaceTaskRuns({})).toEqual([])
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
    await expect(readFile(join(first, "created.txt"))).rejects.toThrow()
  })

  it("rejects Git control paths before starting any isolated task", async () => {
    const { started, first } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    for (const path of [".git", ".GIT/config", ".git./config", ".git:stream", "GIT~1/config"]) {
      const turn = await submit(started, "ses_control_paths", isolated([{ path, kind: "create", targetText: "WRONG" }]))
      expect((await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]?.state).toBe("failed")
    }
    expect(await createWorkspaceStore(started.runtime.transport).listWorkspaceTaskRuns({})).toEqual([])
  })

  it("never executes repository hooks, fsmonitor or external diff for controlled isolated edits", async () => {
    const { started, first, outside } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    const hooks = join(outside, "hooks")
    await mkdir(hooks)
    const marker = join(outside, "executed")
    const hook = join(hooks, "post-checkout")
    await writeFile(hook, `#!/bin/sh\nprintf 'ran' >> '${marker.replaceAll("\\", "/")}'\n`, { mode: 0o755 })
    await execFileAsync("git", ["-C", first, "config", "core.hooksPath", hooks])
    await execFileAsync("git", ["-C", first, "hook", "run", "post-checkout"])
    expect(await readFile(marker, "utf8")).toBe("ran")
    await rm(marker)
    await execFileAsync("git", ["-C", first, "config", "core.fsmonitor", hook])
    await execFileAsync("git", ["-C", first, "config", "diff.external", hook])
    await submit(started, "ses_no_hooks", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "SAFE_EDIT" }]))
    const runs = await createWorkspaceStore(started.runtime.transport).listWorkspaceTaskRuns({})
    expect(runs[0]?.run).toMatchObject({ state: "released", outcome: "proposed" })
    await expect(stat(marker)).rejects.toMatchObject({ code: "ENOENT" })
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
  })

  it.each(["clean", "smudge", "process"])("rejects executable Git %s filters without executing them or falling back", async (filter) => {
    const { started, first, outside } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    const marker = join(outside, "filter-executed")
    const command = `printf 'ran' > '${marker.replaceAll("\\", "/")}'`
    await execFileAsync("git", ["-C", first, "config", `filter.unsafe.${filter}`, command])
    await writeFile(join(first, ".gitattributes"), "*.txt filter=unsafe\n")
    const turn = await submit(started, "ses_no_filter", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "WRONG" }]))
    expect((await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]?.state).toBe("failed")
    await expect(stat(marker)).rejects.toMatchObject({ code: "ENOENT" })
    const runs = await createWorkspaceStore(started.runtime.transport).listWorkspaceTaskRuns({})
    expect(runs[0]?.run.state).toBe("attention")
    expect(JSON.stringify(runs[0]?.run.failure)).toContain("executable Git filters")
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
    expect((await execFileAsync("git", ["-C", first, "branch", "--list", "wanex/runtime/*"])).stdout.trim()).toBe("")
  })

  it("retains the isolated worktree if executable filter configuration appears before collection", async () => {
    const { started, first, outside } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    await writeFile(join(first, ".gitattributes"), "*.txt filter=unsafe\n")
    const marker = join(outside, "collection-filter-executed")
    const apply = WorkspaceRuntime.prototype.applyChangeSet
    vi.spyOn(WorkspaceRuntime.prototype, "applyChangeSet").mockImplementationOnce(async function (this: WorkspaceRuntime, request) {
      const result = await apply.call(this, request)
      await execFileAsync("git", ["-C", first, "config", "filter.unsafe.clean", `printf 'ran' > '${marker.replaceAll("\\", "/")}'`])
      return result
    })
    await submit(started, "ses_collection_filter", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "PRESERVED" }]))
    const runs = await createWorkspaceStore(started.runtime.transport).listWorkspaceTaskRuns({})
    expect(runs[0]?.run.state).toBe("attention")
    expect(runs[0]?.run.proposalId).toBeUndefined()
    expect(JSON.stringify(runs[0]?.run.failure)).toContain("executable Git filters")
    await expect(stat(marker)).rejects.toMatchObject({ code: "ENOENT" })
    expect((await execFileAsync("git", ["-C", first, "branch", "--list", "wanex/runtime/*"])).stdout.trim()).not.toBe("")
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
  })

  it("keeps an admitted isolation directory and root after restart and selection changes", async () => {
    const { started, first, second, storeDir, workspace, provider } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    await submit(started, "ses_isolated_restart", "hello")
    const text = isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "AFTER_RESTART" }])
    const prepared = await prepare(started, "ses_isolated_restart", "isolated_restart", text)
    await started.shell.dispose()
    const receipt = await started.runtime.storage.submitSessionTurn(prepared.request)
    prepared.context.commit()
    await started.workspace!.port.setContext({ sessionId: "ses_isolated_restart", expectedRevision: null, context: { rootIds: ["second"], cwd: second } })
    await createAssistantHostHandle(started).close()
    const restarted = await start(storeDir, provider.endpoint, { ...workspace, worktreeDirectory: join(second, "must-not-use") }, true)
    expect((await terminal(restarted, receipt.turn.id)).state).toBe("succeeded")
    const runs = await createWorkspaceStore(restarted.runtime.transport).listWorkspaceTaskRuns({})
    expect(runs).toHaveLength(1)
    expect(runs[0]?.run).toMatchObject({ state: "released", outcome: "proposed", rootIdentity: { rootId: "first" } })
    const replay = await restarted.runtime.storage.submitSessionTurn(prepared.request)
    expect(replay.turn.id).toBe(receipt.turn.id)
    expect(await createWorkspaceStore(restarted.runtime.transport).listWorkspaceTaskRuns({})).toHaveLength(1)
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
    await expect(stat(join(second, "must-not-use"))).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("rejects traversal and overlapping isolation directories before touching original files", async () => {
    const { started, first, outside, storeDir, workspace, provider } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    const traversal = await submit(started, "ses_isolation_paths", isolated([{ path: "../secret.txt", kind: "create", targetText: "WRONG" }]))
    expect((await started.runtime.storage.listToolExecutions({ turnId: traversal.id }))[0]?.state).toBe("failed")
    expect(await readFile(join(outside, "secret.txt"), "utf8")).toBe("OUTSIDE_SECRET")
    await createAssistantHostHandle(started).close()
    const restarted = await start(storeDir, provider.endpoint, { ...workspace, worktreeDirectory: join(first, "must-not-create") }, true)
    const turn = await submit(restarted, "ses_overlap", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "WRONG" }]))
    expect((await restarted.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]?.state).toBe("failed")
    await expect(stat(join(first, "must-not-create"))).rejects.toMatchObject({ code: "ENOENT" })
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
  })

  it("preserves the prepared worktree for attention when authority is revoked after its transaction", async () => {
    const { started, first, storeDir } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    const apply = WorkspaceRuntime.prototype.applyChangeSet
    vi.spyOn(WorkspaceRuntime.prototype, "applyChangeSet").mockImplementationOnce(async function (this: WorkspaceRuntime, request) {
      const result = await apply.call(this, request)
      const authority = await started.workspace!.port.readAuthority()
      await started.workspace!.port.setAuthority({ expectedRevision: authority.revision, roots: [] })
      return result
    })
    await started.shell.submitConversationOperation({ sessionId: "ses_isolation_revoke", text: isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "PRESERVED_EDIT" }]) })
    const turn = (await started.runtime.storage.listSessionTurns({ sessionId: "ses_isolation_revoke" }))[0]!
    expect((await terminal(started, turn.id)).state).toBe("failed")
    const runs = await createWorkspaceStore(started.runtime.transport).listWorkspaceTaskRuns({})
    expect(runs).toHaveLength(1)
    expect(runs[0]?.run.state).toBe("attention")
    expect(runs[0]?.run.proposalId).toBeUndefined()
    const worktreeList = (await execFileAsync("git", ["-C", first, "worktree", "list", "--porcelain", "-z"])).stdout
    const paths = worktreeList.split("\0").filter((entry) => entry.startsWith("worktree ")).map((entry) => entry.slice(9))
    const isolatedRoot = paths.find((path) => path.includes("workspace-worktrees"))
    expect(isolatedRoot).toBeDefined()
    expect(isolatedRoot).toContain(await realpath(storeDir))
    expect(await readFile(join(isolatedRoot!, "same.txt"), "utf8")).toBe("PRESERVED_EDIT")
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
  })

  it.each([WorkspaceTransactionCleanupRequiredError, WorkspaceTransactionRecoveryRequiredError])("retains worktree evidence for %s instead of collecting an uncertain transaction", async (Failure) => {
    const { started, first } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    const apply = WorkspaceRuntime.prototype.applyChangeSet
    vi.spyOn(WorkspaceRuntime.prototype, "applyChangeSet").mockImplementationOnce(async function (this: WorkspaceRuntime, request) {
      const applied = await apply.call(this, request)
      throw new Failure(applied.transaction.snapshot.transaction.id, new Error("injected settlement failure"))
    })
    await submit(started, "ses_transaction_attention", isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "PRESERVED_EDIT" }]))
    const runs = await createWorkspaceStore(started.runtime.transport).listWorkspaceTaskRuns({})
    expect(runs).toHaveLength(1)
    expect(runs[0]?.run.state).toBe("attention")
    expect(runs[0]?.run.proposalId).toBeUndefined()
    expect((await execFileAsync("git", ["-C", first, "branch", "--list", "wanex/runtime/*"])).stdout.trim()).not.toBe("")
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
  })

  it("cancels a running isolated tool through the Turn and settles its Task before closing the Host", async () => {
    const { started, first } = await setup({ writable: true, isolation: true })
    await initializeRepository(first)
    const apply = WorkspaceRuntime.prototype.applyChangeSet
    let notifyEntered!: () => void
    const entered = new Promise<void>((resolve) => { notifyEntered = resolve })
    vi.spyOn(WorkspaceRuntime.prototype, "applyChangeSet").mockImplementationOnce(async function (this: WorkspaceRuntime, request) {
      notifyEntered()
      if (!request.signal?.aborted) {
        await new Promise<void>((resolve) => request.signal!.addEventListener("abort", () => resolve(), { once: true }))
      }
      return await apply.call(this, request)
    })
    await started.shell.submitConversationOperation({ sessionId: "ses_isolation_cancel", text: isolated([{ path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "CANCELLED_EDIT" }]) })
    await entered
    const current = await started.shell.readTrackedConversationOperation({sessionId:"ses_isolation_cancel"})
    if (current.kind !== "assistant.conversation-operation.found") throw new Error("expected active operation")
    await started.shell.cancelTrackedConversationOperation({ operationId:current.operation.operationId, sessionId: "ses_isolation_cancel", reason: "user stopped isolated changes" })
    const storage = createWorkspaceStore(started.runtime.transport)
    await expect.poll(async () => (await storage.listWorkspaceTaskRuns({}))[0]?.run.state, { timeout: 10_000 }).toBe("released")
    const runs = await storage.listWorkspaceTaskRuns({})
    expect(runs[0]?.run.outcome).toBe("cancelled")
    expect(runs[0]?.run.proposalId).toBeUndefined()
    const transactions = await storage.listWorkspaceChangeTransactions({ workspaceId: `isolated:${digest(runs[0]!.run.id)}` })
    expect(transactions).toHaveLength(1)
    expect(transactions.every((entry) => entry.transaction.state === "rolled_back")).toBe(true)
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
    expect((await execFileAsync("git", ["-C", first, "branch", "--list", "wanex/runtime/*"])).stdout.trim()).toBe("")
    await createAssistantHostHandle(started).close()
  })

  it("exposes the same journey through the existing authenticated Web conversation entry", async () => {
    const { started, storeDir, workspace, provider, first, second } = await setup()
    await createAssistantHostHandle(started).close()
    const app = await startAssistantWebApp({
      browserAssets,
      storage: { kind: "store-dir", storeDir }, serviceBin, workspace,
      modelEndpoints: { endpoints: [provider.endpoint], activeEndpointId: provider.endpoint.id },
      secretResolver: new SecretResolver([new EnvSecretProvider({ WORKSPACE_TEST_KEY: "test-only" })]),
      web: { hostname: "127.0.0.1", port: 0 }
    })
    closers.push(() => app.close())
    const html = await (await fetch(app.url)).text()
    const token = /data-host-session-token="([^"]+)"/u.exec(html)?.[1]
    expect(token).toBeDefined()
    for (const text of ["hello", read([join(first, "same.txt"), join(second, "same.txt")])]) {
      const response = await fetch(`${app.url}/wanex/assistant/request`, {
        method: "POST", headers: { "content-type": "application/json", "x-wanex-host-session": token! },
        body: JSON.stringify({ kind: "web.request", operation: "dispatchAction", requestId: crypto.randomUUID(), action: { type: "submit-conversation", input: { text } } })
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ ok: true, actionResult: { ok: true } })
      await expect.poll(async () => (await app.readSnapshot()).web.conversation.state, { timeout: 10_000 }).toBe("succeeded")
    }
    const last = JSON.stringify(provider.requests.at(-1))
    expect(last).toContain("hello")
    expect(last).toContain("FIRST_FILE")
    expect(last).toContain("SECOND_FILE")
  })

  it("reads two authorized directories in the original projectless conversation, without Git or project selection", async () => {
    const fixture = await setup()
    const { started, first, second, outside, provider } = fixture
    await submit(started, "ses_workspace", "hello")
    const initial = await started.runtime.storage.listSessionTurns({ sessionId: "ses_workspace" })
    await submit(started, "ses_workspace", read([join(first, "same.txt"), join(second, "same.txt")]))
    const replay = JSON.stringify(provider.requests.at(-1))
    expect(replay).toContain("FIRST_FILE")
    expect(replay).toContain("SECOND_FILE")
    expect(replay).toContain("FIRST_RULE")
    expect(replay).toContain("SECOND_RULE")
    expect(replay).toContain("hello")
    const turns = await started.runtime.storage.listSessionTurns({ sessionId: "ses_workspace" })
    expect(turns).toHaveLength(2)
    expect(turns[0]!.executionBinding).toEqual(initial[0]!.executionBinding)
    expect(turns[1]!.executionBinding.executionEnvironment?.policy.process).toMatchObject({ oneShot: false, managed: false })
    expect(await started.workspace!.port.readContext("ses_workspace")).toEqual({ revision: null, context: { rootIds: [] } })

    await submit(started, "ses_workspace", read([join(outside, "secret.txt"), join(first, "escape.txt")]))
    const denied = JSON.stringify(provider.requests.at(-1))
    expect(denied).not.toContain("OUTSIDE_SECRET")
    expect(denied).toMatch(/not authorized|admitted root|escapes|outside the current access grants/)
    const executions = await started.runtime.storage.listToolExecutions({ turnId: (await started.runtime.storage.listSessionTurns({ sessionId: "ses_workspace" })).at(-1)!.id })
    expect(executions).toHaveLength(2)
    expect(executions.every((execution) => execution.state === "failed")).toBe(true)
  })

  it.each(["turn", "session"] as const)("reconciles persisted %s approval scope before restarting the Runtime worker", async (scope) => {
    const { started, storeDir, workspace, provider, first } = await setup()
    const sessionId = "ses_workspace_approval_restart"
    const submission = await started.shell.submitConversationOperation({
      sessionId,
      text: `CALL:${JSON.stringify({
        name: "workspace_request_access",
        input: {
          path: first,
          effects: ["read"],
          scope: "turn",
          reason: "read the dynamically authorized workspace"
        }
      })}`
    })
    if (submission.kind.includes("rejected")) throw new Error(JSON.stringify(submission))
    await expect.poll(async () => (await started.runtime.storage.listSessionTurns({ sessionId })).length).toBe(1)
    const turn = (await started.runtime.storage.listSessionTurns({ sessionId }))[0]!
    await expect.poll(async () => (await started.runtime.storage.getSessionTurn(turn.id))?.state).toBe("waiting")
    const pendingExecution = (await started.runtime.storage.listToolExecutions({ turnId: turn.id }))[0]!
    expect(pendingExecution.state).toBe("approval_required")
    expect((await createWorkspaceAccessStore(started.runtime.storage, { hostId: "test" }).listRequests({ sessionId }))[0]?.state).toBe("pending")
    const accessBefore = createWorkspaceAccessStore(started.runtime.storage, { hostId: "test" })
    const requestBefore = (await accessBefore.listRequests({ sessionId }))[0]!
    await accessBefore.setApprovalScope({ requestId: requestBefore.id, scope })

    await createAssistantHostHandle(started).close()
    const approvalStorage = createStorageTestStore({
      kind: "local-system-service",
      mode: "oneshot",
      storeDir,
      serviceBin
    })
    try {
      const approved = await approvalStorage.resolveToolExecutionApproval({
        executionId: pendingExecution.id,
        expectedApprovalRevision: pendingExecution.approvalRevision,
        decision: "approve_once",
        principalId: pendingExecution.principalId,
        reason: "approve before Host restart",
        idempotencyKey: "workspace-approval-restart"
      })
      expect(approved.execution.state).toBe("approved")
    } finally {
      await approvalStorage.dispose()
    }

    const restarted = await start(storeDir, provider.endpoint, workspace)
    const completed = await terminal(restarted, turn.id)
    expect(completed.state).toBe("succeeded")
    expect((await restarted.runtime.storage.listSessionTurns({ sessionId }))).toHaveLength(1)
    const executions = await restarted.runtime.storage.listToolExecutions({ turnId: turn.id })
    expect(executions).toHaveLength(1)
    expect(executions[0]).toMatchObject({ state: "succeeded", toolName: "workspace_request_access" })
    const access = createWorkspaceAccessStore(restarted.runtime.storage, { hostId: "test" })
    const request = (await access.listRequests({ sessionId }))[0]
    expect(request).toMatchObject({ state: "approved" })
    expect(request?.grantId).toBeDefined()
    expect(await access.getGrant(request!.grantId!)).toMatchObject({ scope, ...(scope === "turn" ? { turnId: turn.id } : {}) })
    expect(provider.requests.filter((body) => JSON.stringify(body).includes("workspace_request_access"))).toHaveLength(2)
  })

  it("keeps configured roots read-only while publishing the explicit access flow", async () => {
    const { started } = await setup()
    await submit(started, "ses_read_only", "hello")
    const prepared = await prepare(started, "ses_read_only", "read-only")
    const names = ((prepared.request.executionBinding.toolSnapshot as { tools?: readonly { descriptor?: { name?: string } }[] }).tools ?? [])
      .map((tool) => tool.descriptor?.name)
    expect(names).toContain("workspace_read_text")
    expect(names).toContain("workspace_review_changeset")
    expect(names).toContain("workspace_request_access")
    expect(names).not.toContain("workspace_git_capability")
    expect(names).toContain("workspace_apply_changeset")
    expect(names).not.toContain("workspace_undo_changeset")
    expect(names).not.toContain("workspace_reapply_changeset")
    prepared.context.rollback()
  })

  it("does not publish isolated changes in a read-only Workspace-capable Host", async () => {
    const { started } = await setup({ isolation: true })
    await submit(started, "ses_read_only_isolation", "hello")
    const prepared = await prepare(started, "ses_read_only_isolation", "read-only-isolation")
    const names = ((prepared.request.executionBinding.toolSnapshot as { tools?: readonly { descriptor?: { name?: string } }[] }).tools ?? [])
      .map((tool) => tool.descriptor?.name)
    expect(names).not.toContain("workspace_git_capability")
    expect(names).toContain("workspace_request_access")
    expect(names).not.toContain("workspace_prepare_isolated_changes")
    expect(names).toContain("workspace_apply_changeset")
    prepared.context.rollback()
  })

  it("supports cwd and root IDs without expanding authority, and isolates Session selections", async () => {
    const { started, first, second, outside, provider } = await setup()
    await submit(started, "ses_selection", "hello")
    await submit(started, "ses_other", "hello")
    await expect(started.workspace!.port.setContext({ sessionId: "ses_selection", expectedRevision: null, context: { rootIds: ["outside"] } })).rejects.toThrow("not authorized")
    await expect(started.workspace!.port.setContext({ sessionId: "ses_selection", expectedRevision: null, context: { rootIds: [], cwd: outside } })).rejects.toThrow("not authorized")
    await started.workspace!.port.setContext({ sessionId: "ses_selection", expectedRevision: null, context: { rootIds: ["first"], cwd: first } })
    await submit(started, "ses_selection", read(["same.txt", { path: "same.txt", rootId: "second" }]))
    expect(JSON.stringify(provider.requests.at(-1))).toContain("SECOND_FILE")
    expect(JSON.stringify(provider.requests.at(-1))).toContain("FIRST_FILE")
    expect(await started.workspace!.port.readContext("ses_other")).toEqual({ revision: null, context: { rootIds: [] } })
    await submit(started, "ses_other", read(["same.txt"]))
    expect(JSON.stringify(provider.requests.at(-1))).toContain("ambiguous")
    await expect(started.workspace!.port.setContext({ sessionId: "ses_selection", expectedRevision: null, context: { rootIds: ["second"], cwd: second } })).rejects.toThrow("revision conflict")
  })

  it("rejects a stale prepared admission atomically and returns existing idempotent receipts after updates", async () => {
    const { started } = await setup()
    await submit(started, "ses_atomic", "hello")
    const prepared = await prepare(started, "ses_atomic", "atomic")
    await started.workspace!.port.setContext({ sessionId: "ses_atomic", expectedRevision: null, context: { rootIds: ["first"] } })
    await expect(started.runtime.storage.submitSessionTurn(prepared.request)).rejects.toThrow("admission condition changed")
    expect(await started.runtime.storage.getSessionTurn(prepared.request.turnId!)).toBeNull()
    expect((await started.runtime.storage.listSessionInputs({ sessionId: "ses_atomic" })).some((input) => input.id === prepared.request.id)).toBe(false)
    prepared.context.rollback()
    const fresh = await prepare(started, "ses_atomic", "fresh")
    const receipt = await started.runtime.storage.submitSessionTurn(fresh.request)
    fresh.context.commit()
    await started.workspace!.port.setContext({ sessionId: "ses_atomic", expectedRevision: 1, context: { rootIds: ["second"] } })
    const repeated = await started.runtime.storage.submitSessionTurn(fresh.request)
    expect(repeated.turn.id).toBe(receipt.turn.id)
    expect(repeated.turn.executionBinding).toEqual(receipt.turn.executionBinding)
  })

  it("reconstructs a queued generation after restart even when files and selection change", async () => {
    const { started, first, second, provider, storeDir, workspace } = await setup()
    await submit(started, "ses_restart", "hello")
    await started.workspace!.port.setContext({ sessionId: "ses_restart", expectedRevision: null, context: { rootIds: ["first"], cwd: first } })
    const prepared = await prepare(started, "ses_restart", "restart", read([join(first, "same.txt")]))
    await started.shell.dispose()
    const receipt = await started.runtime.storage.submitSessionTurn(prepared.request)
    prepared.context.commit()
    await started.workspace!.port.setContext({ sessionId: "ses_restart", expectedRevision: 1, context: { rootIds: ["second"], cwd: second } })
    await writeFile(join(first, "AGENTS.md"), "CHANGED_RULE_MUST_NOT_REPLACE_ADMITTED_RULE")
    await createAssistantHostHandle(started).close()
    const restarted = await start(storeDir, provider.endpoint, workspace)
    await terminal(restarted, receipt.turn.id)
    expect(JSON.stringify(provider.requests.at(-1))).toContain("FIRST_RULE")
    expect(JSON.stringify(provider.requests.at(-1))).not.toContain("CHANGED_RULE_MUST_NOT_REPLACE_ADMITTED_RULE")
    expect((await restarted.runtime.storage.getSessionTurn(receipt.turn.id))?.executionBinding).toEqual(receipt.turn.executionBinding)
    expect((await restarted.workspace!.port.readContext("ses_restart")).context.rootIds).toEqual(["second"])
  })

  it("rejects revoked authority on queued work and does not restore initial roots on restart", async () => {
    const { started, provider, storeDir, workspace, first } = await setup()
    await submit(started, "ses_revoke", "hello")
    const prepared = await prepare(started, "ses_revoke", "revoke", read([join(first, "same.txt")]))
    await started.shell.dispose()
    const receipt = await started.runtime.storage.submitSessionTurn(prepared.request)
    prepared.context.commit()
    const authority = await started.workspace!.port.readAuthority()
    await started.workspace!.port.setAuthority({ expectedRevision: authority.revision, roots: [] })
    await createAssistantHostHandle(started).close()
    const previousCalls = provider.requests.length
    const restarted = await start(storeDir, provider.endpoint, workspace)
    const turn = await terminal(restarted, receipt.turn.id)
    expect(turn.state).toBe("failed")
    expect(JSON.stringify(turn.error)).toContain("revoked")
    expect(provider.requests).toHaveLength(previousCalls)
    expect((await restarted.workspace!.port.readAuthority()).roots).toEqual([])
  })

  it("inherits the parent's immutable roots rather than the parent's new selection", async () => {
    const { started, first } = await setup()
    await submit(started, "ses_parent", "hello")
    await started.workspace!.port.setContext({ sessionId: "ses_parent", expectedRevision: null, context: { rootIds: ["first"], cwd: first } })
    const parent = await prepare(started, "ses_parent", "parent")
    await started.workspace!.port.setContext({ sessionId: "ses_parent", expectedRevision: 1, context: { rootIds: ["second"] } })
    const child = await started.shell.trustedExecution.prepareExecutionBinding({
      sessionId: "ses_child", inputId: "input_child", turnId: "turn_child",
      content: [{ id: "part_child", type: "text", text: read(["same.txt"]) }],
      inheritedContextBinding: parent.request.executionBinding
    })
    expect(child.binding.toolSnapshot).toEqual(parent.request.executionBinding.toolSnapshot)
    expect(child.binding.contextEvidence).toEqual(parent.request.executionBinding.contextEvidence)
    expect(child.binding.admissionConditions?.some((condition) => condition.key.includes(".session."))).toBe(false)
    await started.runtime.storage.createSession({ id: "ses_child", kind: "agent" })
    const receipt = await started.runtime.storage.submitSessionTurn({
      sessionId: "ses_child", id: "input_child", turnId: "turn_child", principalId: "workspace-test", idempotencyKey: "child",
      content: [{ id: "part_child", type: "text", text: read(["same.txt"]) }], executionBinding: child.binding
    })
    child.context.commit()
    const completed = await terminal(started, receipt.turn.id)
    expect(completed.state, JSON.stringify(completed.error)).toBe("succeeded")
    parent.context.rollback()
  })

  it.each(["child-upgrade", "ancestor-revocation", "missing-evidence"] as const)("preserves inherited file permissions through restart after %s", async (change) => {
    const { started, first, storeDir, workspace, provider } = await setup({ writable: true })
    const parentSession = "ses_permission_parent", childSession = "ses_permission_child"
    await submit(started, parentSession, "hello")
    const parent = await prepare(started, parentSession, "permission_parent")
    if (change === "child-upgrade") await started.workspace!.folders.configurePermissions!({ sessionId: childSession, hostId: "test", expectedRevision: null, preset: "read_only" })
    await started.runtime.storage.createSession({ id: childSession, kind: "agent" })
    const text = `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [{ rootId: "first", path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "NOT_AUTHORIZED" }] } })}`
    const content = [{ id: "part_permission_child", type: "text" as const, text }]
    const child = await started.shell.trustedExecution.prepareExecutionBinding({ sessionId: childSession, inputId: "input_permission_child", turnId: "turn_permission_child", content, inheritedContextBinding: parent.request.executionBinding })
    expect(child.binding.toolSnapshot).toEqual(parent.request.executionBinding.toolSnapshot)
    const ancestry = child.binding.admissionConditions!.find(item => item.key.includes(".permission-context."))!
    const before = (await started.runtime.storage.getConfigEntry(ancestry.key))!.value
    await started.shell.dispose()
    const receipt = await started.runtime.storage.submitSessionTurn({ sessionId: childSession, id: "input_permission_child", turnId: "turn_permission_child", principalId: "workspace-test", idempotencyKey: "permission-child", content, executionBinding: child.binding })
    child.context.commit()
    if (change === "missing-evidence") {
      const entry = (await started.runtime.storage.getConfigEntry(ancestry.key))!
      await started.runtime.storage.compareAndApplyConfigMutations({ conditions: [{ key: entry.key, expectedRevision: entry.revision }], puts: [], deletes: [entry.key] })
    } else {
      await started.workspace!.folders.configurePermissions!(change === "child-upgrade"
        ? { sessionId: childSession, hostId: "test", expectedRevision: 1, preset: "workspace_edit" }
        : { sessionId: parentSession, hostId: "test", expectedRevision: null, preset: "read_only" })
    }
    parent.context.rollback()
    await createAssistantHostHandle(started).close()
    const providerCalls = provider.requests.length
    const restarted = await start(storeDir, provider.endpoint, workspace)
    const result = await terminal(restarted, receipt.turn.id)
    expect(result.state, JSON.stringify(result.error)).toBe(change === "missing-evidence" ? "failed" : "succeeded")
    expect(result.executionBinding).toEqual(child.binding)
    const executions = await restarted.runtime.storage.listToolExecutions({ turnId: receipt.turn.id })
    if (change === "missing-evidence") {
      expect(await restarted.runtime.storage.getConfigEntry(ancestry.key)).toBeNull()
      expect(executions).toEqual([])
      expect(provider.requests).toHaveLength(providerCalls)
      expect(JSON.stringify(result.error)).toContain("ancestry is missing or corrupt")
    } else {
      expect((await restarted.runtime.storage.getConfigEntry(ancestry.key))!.value).toEqual(before)
      expect(executions).toHaveLength(1)
      expect(executions[0]!.state).toBe("denied")
    }
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("FIRST_FILE")
    expect((await restarted.runtime.storage.listSessionTurns({ sessionId: childSession }))).toHaveLength(1)
  })

  it("joins an inherited native transaction before acknowledging ancestor revocation, without replay", async () => {
    const { started, first, storeDir, workspace, provider } = await setup({ writable: true })
    const parentSession = "ses_live_parent", childSession = "ses_live_child"
    await submit(started, parentSession, "hello")
    const parent = await prepare(started, parentSession, "live_parent")
    await started.runtime.storage.createSession({ id: childSession, kind: "agent" })
    const text = `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [{ rootId: "first", path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "CHILD_COMMITTED" }] } })}`
    const content = [{ id: "part_live_child", type: "text" as const, text }]
    const child = await started.shell.trustedExecution.prepareExecutionBinding({ sessionId: childSession, inputId: "input_live_child", turnId: "turn_live_child", content, inheritedContextBinding: parent.request.executionBinding })
    let entered!: () => void, release!: () => void
    const hasEntered = new Promise<void>(resolve => { entered = resolve })
    const released = new Promise<void>(resolve => { release = resolve })
    const apply = WorkspaceRuntime.prototype.applyChangeSet
    const invoked = vi.spyOn(WorkspaceRuntime.prototype, "applyChangeSet").mockImplementationOnce(async function (this: WorkspaceRuntime, request) {
      entered(); await released; return await apply.call(this, request)
    })
    const receipt = await started.runtime.storage.submitSessionTurn({ sessionId: childSession, id: "input_live_child", turnId: "turn_live_child", principalId: "workspace-test", idempotencyKey: "live-child", content, executionBinding: child.binding })
    child.context.commit()
    parent.context.rollback()
    await hasEntered
    let acknowledged = false
    const narrowed = started.workspace!.folders.configurePermissions!({ sessionId: parentSession, hostId: "test", expectedRevision: null, preset: "read_only" }).then(() => { acknowledged = true })
    try { expect(acknowledged).toBe(false) } finally { release() }
    await narrowed
    expect((await terminal(started, receipt.turn.id)).state).toBe("succeeded")
    expect(invoked).toHaveBeenCalledTimes(1)
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("CHILD_COMMITTED")
    await createAssistantHostHandle(started).close()
    const restarted = await start(storeDir, provider.endpoint, workspace)
    expect((await restarted.runtime.storage.listToolExecutions({ turnId: receipt.turn.id }))).toHaveLength(1)
    expect((await restarted.runtime.storage.getSessionTurn(receipt.turn.id))!.state).toBe("succeeded")
    expect(invoked).toHaveBeenCalledTimes(1)
    expect(await readFile(join(first, "same.txt"), "utf8")).toBe("CHILD_COMMITTED")
  })

  it("fences authority revocation after a real in-flight file read before publishing its bytes", async () => {
    const { started, first, provider } = await setup()
    await submit(started, "ses_inflight", "hello")
    const invoke = WorkspaceReadTextTool.prototype.invoke
    let readCompleted = false
    vi.spyOn(WorkspaceReadTextTool.prototype, "invoke").mockImplementationOnce(async function (this: WorkspaceReadTextTool, invocation) {
      const result = await invoke.call(this, invocation)
      expect(JSON.stringify(result)).toContain("FIRST_FILE")
      readCompleted = true
      const authority = await started.workspace!.port.readAuthority()
      await started.workspace!.port.setAuthority({ expectedRevision: authority.revision, roots: [] })
      return result
    })
    await started.shell.submitConversationOperation({ sessionId: "ses_inflight", text: read([join(first, "same.txt")]) })
    const turn = (await started.runtime.storage.listSessionTurns({ sessionId: "ses_inflight" })).at(-1)!
    expect((await terminal(started, turn.id)).state).toBe("failed")
    expect(readCompleted).toBe(true)
    expect(JSON.stringify(provider.requests)).not.toContain("FIRST_FILE")
    const executions = await started.runtime.storage.listToolExecutions({ turnId: turn.id })
    expect(executions).toHaveLength(1)
    expect(executions[0]!.state).toBe("failed")
    expect(JSON.stringify(executions[0]!.content)).not.toContain("FIRST_FILE")
  })

  it("rejects delete/recreate ABA despite an identical config revision", async () => {
    const { started } = await setup()
    await submit(started, "ses_aba", "hello")
    await started.workspace!.port.setContext({ sessionId: "ses_aba", expectedRevision: null, context: { rootIds: ["first"] } })
    const prepared = await prepare(started, "ses_aba", "aba")
    const condition = prepared.request.executionBinding.admissionConditions!.find((item) => item.key.includes(".session."))!
    await started.runtime.storage.compareAndApplyConfigMutations({ conditions: [{ key: condition.key, expectedRevision: 1 }], puts: [], deletes: [condition.key] })
    await started.workspace!.port.setContext({ sessionId: "ses_aba", expectedRevision: null, context: { rootIds: ["second"] } })
    expect((await started.runtime.storage.getConfigEntry(condition.key))!.revision).toBe(1)
    await expect(started.runtime.storage.submitSessionTurn(prepared.request)).rejects.toThrow("admission condition changed")
    expect(await started.runtime.storage.getSessionTurn(prepared.request.turnId!)).toBeNull()
    prepared.context.rollback()
  })

  it("preserves fractional evidence and canonical hashes through the native JSON boundary", async () => {
    const { started } = await setup()
    const value = { "10": 1e21, "2": 0.000001, "\ue000": 1e-7, "\ud83d\ude00": 1773788458401.1233, integer: 3 }
    await started.runtime.storage.putConfig("workspace.canonical.test", value)
    const stored = (await started.runtime.storage.getConfigEntry("workspace.canonical.test"))!.value
    expect(stored).toEqual(value)
    expect(digest(stored)).toBe(digest(value))
    expect(digest(value)).toBe("bfa937b992d6105aba08bf2540550faa1de6deed23857bf9350d7a8845d0775d")
    expect(digest(value)).toBe(digest({ ...value, integer: 3.0 }))
  })

  it.each(["missing", "corrupt"])("fails closed when the admitted generation is %s after restart", async (kind) => {
    const { started, storeDir, workspace, provider } = await setup()
    await submit(started, "ses_broken", "hello")
    const prepared = await prepare(started, "ses_broken", "broken")
    await started.shell.dispose()
    const receipt = await started.runtime.storage.submitSessionTurn(prepared.request)
    prepared.context.commit()
    const condition = receipt.turn.executionBinding.admissionConditions!.find((entry) => entry.key.includes(".generation."))!
    const record = (await started.runtime.storage.getConfigEntry(condition.key))!
    await started.runtime.storage.compareAndApplyConfigMutations({
      conditions: [{ key: record.key, expectedRevision: record.revision }],
      puts: kind === "corrupt" ? [{ key: record.key, value: {} }] : [],
      deletes: kind === "missing" ? [record.key] : []
    })
    await createAssistantHostHandle(started).close()
    const before = provider.requests.length
    const restarted = await start(storeDir, provider.endpoint, workspace)
    const result = await terminal(restarted, receipt.turn.id)
    expect(result.state).toBe("failed")
    expect(JSON.stringify(result.error)).toContain("missing or corrupt")
    expect(provider.requests).toHaveLength(before)
  })

  it("freezes nested cwd instructions and supports concurrent independent Sessions", async () => {
    const { started, first, second, provider } = await setup()
    const nested = join(first, "nested")
    await mkdir(nested)
    await writeFile(join(nested, "AGENTS.md"), "NESTED_RULE")
    await writeFile(join(nested, "same.txt"), "NESTED_FILE")
    await Promise.all([submit(started, "ses_nested", "hello"), submit(started, "ses_parallel", "hello")])
    await started.workspace!.port.setContext({ sessionId: "ses_nested", expectedRevision: null, context: { rootIds: ["first"], cwd: nested } })
    await Promise.all([
      submit(started, "ses_nested", read(["same.txt"])),
      submit(started, "ses_parallel", read([join(second, "same.txt")]))
    ])
    expect(JSON.stringify(provider.requests)).toContain("NESTED_FILE")
    expect(provider.requests.some((body) => body.messages.some((message) =>
      typeof message.content === "string" && message.content.includes(`first:${join("nested", "AGENTS.md")}`)))).toBe(true)
    const other = provider.requests.filter((body) => body.messages.some((message) => message.role === "user" && message.content === read([join(second, "same.txt")])))
    expect(other.length).toBeGreaterThan(0)
    expect(JSON.stringify(other.map((body) => body.messages))).not.toContain("NESTED_RULE")
  })

  it("bounds file and scoped-context output without silently dropping project rules", async () => {
    const { started, first, provider } = await setup()
    await writeFile(join(first, "large.txt"), "z".repeat(90_000))
    await submit(started, "ses_bounded", read([join(first, "large.txt")]))
    const turn = (await started.runtime.storage.listSessionTurns({ sessionId: "ses_bounded" })).at(-1)!
    const executions = await started.runtime.storage.listToolExecutions({ turnId: turn.id })
    expect(Buffer.byteLength(JSON.stringify(executions[0]!.content))).toBeLessThan(70_000)
    await writeFile(join(first, "AGENTS.md"), "RULE".repeat(20_000))
    await submit(started, "ses_large_context", read([join(first, "same.txt")]))
    expect(JSON.stringify(provider.requests.at(-1))).toContain("scoped context exceeds")
    expect(JSON.stringify(provider.requests.at(-1))).not.toContain("FIRST_FILE")
  })

  it("does not activate changed skill bodies from an admitted catalog after restart", async () => {
    const { started, first, storeDir, workspace, provider } = await setup()
    const skill = join(first, ".agents", "skills", "review")
    await mkdir(skill, { recursive: true })
    const source = (body: string) => `---\nname: review\ndescription: Review files.\n---\n${body}\n`
    await writeFile(join(skill, "SKILL.md"), source("FROZEN_SKILL_BODY"))
    await submit(started, "ses_skill", "hello")
    const text = 'CALL:{"name":"workspace_activate_skill","input":{"rootId":"first","name":"review"}}'
    const prepared = await prepare(started, "ses_skill", "skill", text)
    await started.shell.dispose()
    const receipt = await started.runtime.storage.submitSessionTurn(prepared.request)
    prepared.context.commit()
    await writeFile(join(skill, "SKILL.md"), source("CHANGED_SKILL_MUST_NOT_RUN"))
    await createAssistantHostHandle(started).close()
    const restarted = await start(storeDir, provider.endpoint, workspace)
    expect((await terminal(restarted, receipt.turn.id)).state).toBe("succeeded")
    expect(JSON.stringify(provider.requests.at(-1))).toContain("skill_source_changed")
    expect(JSON.stringify(provider.requests.at(-1))).not.toContain("CHANGED_SKILL_MUST_NOT_RUN")
  })

  it("gives the local CLI an empty Workspace authority without granting a file", async () => {
    const provider = await providerFixture()
    const started = await start(await directory(), provider.endpoint)
    await submit(started, "ses_no_files", "hello")
    expect(JSON.stringify(provider.requests.at(-1))).not.toContain("workspace_read_text")
    expect(parseLocalCliOptions({ cwd: process.cwd(), artifactRoot: process.cwd(), args: [] }).workspace).toEqual({ hostId: "local-assistant" })
    const options = parseLocalCliOptions({ cwd: process.cwd(), artifactRoot: process.cwd(), args: ["--workspace-host-id", "local", "--workspace-roots-json", '[{"id":"repo","path":"."}]'] })
    expect(options.workspace).toEqual({ hostId: "local", initialRoots: [{ id: "repo", path: process.cwd() }] })
    const writable = parseLocalCliOptions({ cwd: process.cwd(), artifactRoot: process.cwd(), args: ["--workspace-host-id", "local", "--workspace-roots-json", '[{"id":"repo","path":".","effects":["read","write","create","remove"]}]'] })
    expect(writable.workspace?.initialRoots?.[0]?.effects).toEqual(["read", "write", "create", "remove"])
    expect(() => parseLocalCliOptions({ cwd: process.cwd(), artifactRoot: process.cwd(), args: ["--workspace-host-id", "local", "--workspace-roots-json", '[{"id":"repo","path":".","effects":["read",1]}]'] })).toThrow("effects must be an array of strings")
    expect(() => parseLocalCliOptions({ cwd: process.cwd(), artifactRoot: process.cwd(), args: ["--workspace-roots-json", "[]"] })).toThrow("explicit workspace-host-id")
  })

  it("reads a window beyond the old file limit and edits by hash without returning the original file", async () => {
    const { started, first } = await setup({ writable: true })
    const prefix = "padding\r\n".repeat(40_000)
    await writeFile(join(first, "large.md"), prefix + "target one\r\n")
    const readTurn = await submit(started, "ses_window_edit", `CALL:${JSON.stringify({ name: "workspace_read_text", input: { rootId: "first", path: "large.md", startLine: 40_001, lineCount: 1 } })}`)
    const reads = await started.runtime.storage.listToolExecutions({ turnId: readTurn.id })
    expect(reads[0]?.state).toBe("succeeded")
    const captured = JSON.parse(JSON.stringify(reads[0]!.content?.[0])).value as { text: string; sha256: string; truncated: boolean }
    expect(captured.text).toBe("target one\r\n")
    expect(captured.truncated).toBe(true)
    const applyTurn = await submit(started, "ses_window_edit", `CALL:${JSON.stringify({ name: "workspace_apply_changeset", input: { changes: [{ rootId: "first", path: "large.md", kind: "update", baseSha256: captured.sha256, edits: [{ oldText: "target one", newText: "target two" }] }] } })}`)
    const edits = await started.runtime.storage.listToolExecutions({ turnId: applyTurn.id })
    expect(edits[0]?.state).toBe("succeeded")
    expect(Buffer.byteLength(JSON.stringify(edits[0]?.input))).toBeLessThan(512)
    expect(await readFile(join(first, "large.md"), "utf8")).toBe(prefix + "target two\r\n")
  })

  it("applies, reviews, undoes, and reapplies independent changesets across multiple roots without Git", async () => {
    const { started, first, second, provider } = await setup({ writable: true })
    await submit(started, "ses_edit", "hello")
    const applyTurn = await submit(started, "ses_edit", `CALL:${JSON.stringify({
      name: "workspace_apply_changeset",
      input: {
        title: "Update two roots",
        changes: [
          { rootId: "first", path: "same.txt", kind: "update", baseText: "FIRST_FILE", targetText: "FIRST_CHANGED" },
          { rootId: "first", path: "created.txt", kind: "create", targetText: "CREATED_FILE" },
          { rootId: "first", path: "remove.txt", kind: "delete", baseText: "REMOVE_FILE" },
          { rootId: "second", path: "same.txt", kind: "update", baseText: "SECOND_FILE", targetText: "SECOND_CHANGED" }
        ]
      }
    })}`)
    const applyExecutions = await started.runtime.storage.listToolExecutions({ turnId: applyTurn.id })
    expect(JSON.stringify(applyExecutions)).toContain('"outcome":"succeeded"')
    const reviewQuery = { sessionId: "ses_edit", toolCalls: applyExecutions.map(execution => ({
      key: execution.toolCallId, turnId: execution.turnId, sourceMessageId: execution.sourceMessageId,
      toolCallId: execution.toolCallId, toolName: execution.toolName
    })) }
    const allSummaries = (await started.workspace!.review.listChanges(reviewQuery)).flatMap(entry => entry.changes)
    const summaries = allSummaries.filter(change => change.changeKind !== "observed")
    expect(allSummaries.filter(change => change.changeKind === "observed")).toHaveLength(2)
    expect(summaries).toHaveLength(2)
    expect(new Set(summaries.map(change => change.groupRef)).size).toBe(2)
    for (const change of summaries) {
      expect(change.groupRef).toMatch(/^[a-f0-9]{64}$/)
      expect(change.createdAt).toEqual(expect.any(Number))
      expect(await started.workspace!.review.readChange({ sessionId: "ses_edit", changeRef: change.changeRef }))
        .toMatchObject({ groupRef: change.groupRef, createdAt: change.createdAt })
    }
    expect((await started.workspace!.review.listChanges(reviewQuery)).flatMap(entry => entry.changes).filter(change => change.changeKind !== "observed")).toEqual(summaries)
    await expect(readFile(join(first, "same.txt"), "utf8")).resolves.toBe("FIRST_CHANGED")
    await expect(readFile(join(first, "created.txt"), "utf8")).resolves.toBe("CREATED_FILE")
    await expect(readFile(join(first, "remove.txt"), "utf8")).rejects.toThrow()
    await expect(readFile(join(second, "same.txt"), "utf8")).resolves.toBe("SECOND_CHANGED")
    expect(await hasGitDirectory(first)).toBe(false)
    expect(await hasGitDirectory(second)).toBe(false)

    const changeSets = await createWorkspaceStore(started.runtime.transport).listWorkspaceChangeSets({})
    const firstChangeSet = changeSets.find((item) => item.workspaceId.endsWith(":first"))
    const secondChangeSet = changeSets.find((item) => item.workspaceId.endsWith(":second"))
    expect(firstChangeSet?.id).toBeDefined()
    expect(secondChangeSet?.id).toBeDefined()

    await submit(started, "ses_edit", `CALL:${JSON.stringify({
      name: "workspace_review_changeset",
      input: { rootId: "first", changeSetId: firstChangeSet!.id }
    })}`)
    expect(JSON.stringify(provider.requests.at(-1))).toContain(firstChangeSet!.id)

    await submit(started, "ses_edit", `CALL:${JSON.stringify({
      name: "workspace_undo_changeset",
      input: { rootId: "first", changeSetId: firstChangeSet!.id }
    })}`)
    await expect(readFile(join(first, "same.txt"), "utf8")).resolves.toBe("FIRST_FILE")
    await expect(readFile(join(first, "created.txt"), "utf8")).rejects.toThrow()
    await expect(readFile(join(first, "remove.txt"), "utf8")).resolves.toBe("REMOVE_FILE")
    await expect(readFile(join(second, "same.txt"), "utf8")).resolves.toBe("SECOND_CHANGED")

    await submit(started, "ses_edit", `CALL:${JSON.stringify({
      name: "workspace_reapply_changeset",
      input: { rootId: "first", changeSetId: firstChangeSet!.id }
    })}`)
    await expect(readFile(join(first, "same.txt"), "utf8")).resolves.toBe("FIRST_CHANGED")
    await expect(readFile(join(first, "created.txt"), "utf8")).resolves.toBe("CREATED_FILE")
    await expect(readFile(join(first, "remove.txt"), "utf8")).rejects.toThrow()

    await writeFile(join(first, "same.txt"), "EXTERNAL_EDIT")
    const conflictTurn = await submit(started, "ses_edit", `CALL:${JSON.stringify({
      name: "workspace_undo_changeset",
      input: { rootId: "first", changeSetId: firstChangeSet!.id }
    })}`)
    await expect(readFile(join(first, "same.txt"), "utf8")).resolves.toBe("EXTERNAL_EDIT")
    const executions = await started.runtime.storage.listToolExecutions({ turnId: conflictTurn.id })
    expect(JSON.stringify(executions)).toContain("conflicted")
  })

  it("does not grant file authority to unrelated non-interactive admissions", async () => {
    const { started } = await setup()
    for (const kind of ["scheduler", "connector", "agent", "system"]) {
      const prepared = await started.shell.trustedExecution.prepareExecutionBinding({
        sessionId: `ses_${kind}`, inputId: `input_${kind}`, turnId: `turn_${kind}`, origin: { kind },
        content: [{ id: `part_${kind}`, type: "text", text: "read a file" }]
      })
      expect(JSON.stringify(prepared.binding.toolSnapshot)).not.toContain("workspace_read_text")
      expect(prepared.binding.executionEnvironment).toBeUndefined()
      prepared.context.rollback()
    }
  })

  it("composes read-only public query and card tools for scheduled turns without granting file or schedule-mutation authority", async () => {
    const { started } = await setup()
    const tick = await started.shell.trustedExecution.submitScheduledTick({
      scheduleId: "sched_shenzhen_weather",
      tickId: "tick_1",
      sessionId: "ses_schedule_weather",
      text: "用 weather_forecast 查询深圳今天的天气",
      nonOverlap: true,
    })
    expect(tick.status).toBe("submitted")
    if (tick.status !== "submitted") return

    const turn = await started.runtime.storage.getSessionTurn(tick.receipt.turnId)
    expect(turn).not.toBeNull()
    const snapshotJson = JSON.stringify(turn!.executionBinding.toolSnapshot)
    expect(snapshotJson).toContain('"name":"weather_forecast"')
    expect(snapshotJson).toContain('"name":"web_fetch"')
    expect(snapshotJson).toContain('"name":"render_ui_card"')
    expect(snapshotJson).toContain('"name":"create_html_artifact"')
    expect(snapshotJson).not.toContain("workspace_read_text")
    expect(snapshotJson).not.toContain("workspace_apply_changeset")
    expect(snapshotJson).not.toContain("workspace_exec")
    expect(snapshotJson).not.toContain("manage_schedule")
    expect(snapshotJson).not.toContain("list_schedules")
    expect(snapshotJson).not.toContain("request_user_input")
    expect(turn!.executionBinding.executionEnvironment).toBeUndefined()

    // Public query policy must match the exact weather_forecast + web_fetch policy digest so scheduled runs never stall on interactive approval
    const expectedQueries = publicQueryTools({
      sourceTexts: async () => [],
      include: name => name === "web_fetch" || name === "weather_forecast",
    })
    expect(turn!.executionBinding.permissionSnapshot).toEqual(
      publicQueryPolicy(started.workspace!.toolPermissionPolicy, expectedQueries).snapshot(),
    )
  })

  it("rejects an explicit environment that conflicts with Host-resolved authority", async () => {
    const { started } = await setup()
    await submit(started, "ses_environment", "hello")
    const prepared = await prepare(started, "ses_environment", "environment")
    const environment = prepared.request.executionBinding.executionEnvironment!
    for (const executionEnvironment of [
      { ...environment, environmentId: "another-host" },
      { ...environment, policy: { ...environment.policy, filesystem: { ...environment.policy.filesystem, maxReadBytes: 1 } } }
    ]) {
      await expect(started.shell.trustedExecution.prepareExecutionBinding({
        sessionId: "ses_environment", inputId: "input_conflict", turnId: "turn_conflict",
        content: [{ id: "part_conflict", type: "text", text: "read files" }], executionEnvironment
      })).rejects.toThrow(/execution environment/)
    }
    prepared.context.rollback()
  })

  it("canonicalizes aliases without expanding nested authority or accepting conflicting root IDs", async () => {
    const { started, first } = await setup()
    const nested = join(first, "nested")
    await mkdir(nested)
    const authority = await started.workspace!.port.readAuthority()
    const deduplicated = await started.workspace!.port.setAuthority({ expectedRevision: authority.revision, roots: [{ id: "z-alias", path: join(first, ".") }, { id: "a-primary", path: first }] })
    expect(deduplicated.roots).toEqual([{ id: "a-primary", path: await realpath(first) }])
    await expect(started.workspace!.port.setAuthority({ expectedRevision: deduplicated.revision, roots: [{ id: "parent", path: first }, { id: "child", path: nested }] })).rejects.toThrow("non-overlapping")
    await expect(started.workspace!.port.setAuthority({ expectedRevision: deduplicated.revision, roots: [{ id: "same", path: first }, { id: "same", path: nested }] })).rejects.toThrow("unique")
    await expect(started.workspace!.port.setAuthority({
      expectedRevision: deduplicated.revision,
      roots: [{ id: "read", path: first, effects: ["read"] }, { id: "write", path: join(first, "."), effects: ["read", "write"] }]
    })).rejects.toThrow("identical effects")
    expect((await started.workspace!.port.readAuthority()).revision).toBe(deduplicated.revision)
  })
})

async function setup(options: {
  readonly writable?: boolean
  readonly isolation?: boolean
  readonly fullAccess?: boolean
  readonly taskProfilePolicy?: WorkspaceControllerDependencies["taskProfilePolicy"]
  readonly executionEnvironment?: WorkspaceHostOptions["executionEnvironment"]
  readonly commandPrograms?: readonly string[]
} = {}) {
  const storeDir = await directory()
  const first = await directory()
  const second = await directory()
  const outside = await directory()
  await writeFile(join(first, "same.txt"), "FIRST_FILE")
  await writeFile(join(first, "remove.txt"), "REMOVE_FILE")
  await writeFile(join(second, "same.txt"), "SECOND_FILE")
  await writeFile(join(first, "AGENTS.md"), "FIRST_RULE")
  await writeFile(join(second, "AGENTS.md"), "SECOND_RULE")
  await writeFile(join(outside, "secret.txt"), "OUTSIDE_SECRET")
  await symlink(join(outside, "secret.txt"), join(first, "escape.txt"))
  const provider = await providerFixture()
  const effects = options.writable ? ["read", "write", "create", "remove"] as const : undefined
  const workspace = {
    hostId: "test",
    ...(options.fullAccess === true ? { fullAccessRoots: [first] } : {}),
    ...(options.executionEnvironment === undefined ? {} : { executionEnvironment: options.executionEnvironment }),
    ...(options.commandPrograms === undefined ? {} : { commandPrograms: options.commandPrograms }),
    initialRoots: [
      { id: "first", path: first, ...(effects === undefined ? {} : { effects }) },
      { id: "second", path: second, ...(effects === undefined ? {} : { effects }) }
    ]
  }
  const started = await start(storeDir, provider.endpoint, workspace, options.isolation === true, options.taskProfilePolicy)
  return { started, storeDir, first, second, outside, workspace, provider }
}

async function hasGitDirectory(root: string): Promise<boolean> {
  try {
    await (await import("node:fs/promises")).stat(join(root, ".git"))
    return true
  } catch {
    return false
  }
}

async function start(
  storeDir: string,
  endpoint: ModelEndpoint,
  workspace?: WorkspaceHostOptions,
  isolation = false,
  taskProfilePolicy?: WorkspaceControllerDependencies["taskProfilePolicy"]
) {
  const baseOptions = { storage: { kind: "store-dir", storeDir }, serviceBin, modelEndpoint: endpoint,
    secretResolver: new SecretResolver([new EnvSecretProvider({ WORKSPACE_TEST_KEY: "test-only" })]),
  } as const
  if (workspace === undefined) {
    const started = await startAssistantHostInternal(baseOptions)
    const handle = createAssistantHostHandle(started)
    closers.push(() => handle.close())
    return started
  }
  const configuredWorkspace = workspace.worktreeDirectory !== undefined || !isolation
    ? workspace
    : { ...workspace, worktreeDirectory: join(storeDir, "workspace-worktrees") }
  if (taskProfilePolicy !== undefined) {
    const started = await startWorkspaceAssistantHostInternal({
      ...baseOptions,
      workspace: { ...configuredWorkspace, taskProfilePolicy }
    })
    const handle = createAssistantHostHandle(started)
    closers.push(() => handle.close())
    return started
  }
  const started = await startAssistantHostInternal({ ...baseOptions, workspace: configuredWorkspace }, {
    create: async ({ runtime, workspace: configuredWorkspace, serviceBin: configuredServiceBin }) =>
      await createWorkspaceController(runtime.storage, configuredWorkspace, {
        serviceBin: configuredServiceBin,
        workspaceStore: createWorkspaceStore(runtime.transport),
        createMutationTools: (context) => [
          ...createWorkspaceMutationTools(context),
          ...(isolation ? createIsolatedChangeTools(context) : []),
        ],
      }),
  })
  const handle = createAssistantHostHandle(started)
  closers.push(() => handle.close())
  return started
}

function isolated(changes: readonly Record<string, string>[]): string {
  return `CALL:${JSON.stringify({ name: "workspace_prepare_isolated_changes", input: { rootId: "first", changes } })}`
}

async function initializeRepository(root: string): Promise<void> {
  await writeFile(join(root, ".gitignore"), "escape.txt\n")
  for (const args of [["init"], ["config", "user.name", "Wanex Test"], ["config", "user.email", "test@wanex.local"], ["config", "core.autocrlf", "false"], ["add", "."], ["commit", "-m", "initial"]]) {
    await execFileAsync("git", ["-C", root, ...args])
  }
}

async function setupPreviewProject() {
  const context = await setup({
    writable: true,
    isolation: true,
    taskProfilePolicy: {
      allowedPrograms: new Set(["node"]),
      authorize: async () => true
    }
  });
  await initializeRepository(context.first);
  await mkdir(join(context.first, ".wanex"), { recursive: true });
  await writeFile(join(context.first, ".wanex/task-profile.json"), JSON.stringify({
    version: 1,
    preview: {
      provider: "web",
      launch: {
        program: "node",
        args: ["-e", "const http=require('node:http');http.createServer((_q,r)=>r.end('PREVIEW')).listen(Number(process.env.PORT),process.env.HOST)"],
        timeoutMs: 10_000
      },
      readinessPath: "/"
    }
  }));
  return context;
}

async function isolatedWorktreePaths(root: string): Promise<string[]> {
  const value = (await execFileAsync("git", ["-C", root, "worktree", "list", "--porcelain", "-z"])).stdout
  const canonicalRoot = await realpath(root)
  return value
    .split("\0")
    .filter((entry) => entry.startsWith("worktree "))
    .map((entry) => entry.slice(9))
    .filter((path) => path !== root && path !== canonicalRoot)
}

async function httpText(url: string): Promise<string> {
  return await new Promise<string>((resolveText) => {
    const request = httpRequest(url, { method: "GET", timeout: 1_000 }, (response) => {
      const chunks: Buffer[] = []
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)))
      response.on("end", () => resolveText(Buffer.concat(chunks).toString("utf8")))
    })
    request.once("timeout", () => {
      request.destroy()
      resolveText("unavailable")
    })
    request.once("error", () => resolveText("unavailable"))
    request.end()
  })
}

async function submit(started: StartedAssistantHost, sessionId: string, text: string) {
  const before = await started.runtime.storage.listSessionTurns({ sessionId })
  const submission = await started.shell.submitConversationOperation({ sessionId, text })
  if (submission.kind.includes("rejected")) throw new Error(JSON.stringify(submission))
  await expect.poll(async () => (await started.runtime.storage.listSessionTurns({ sessionId })).length).toBe(before.length + 1)
  const turn = (await started.runtime.storage.listSessionTurns({ sessionId })).at(-1)!
  const result = await terminal(started, turn.id)
  expect(result.state, JSON.stringify(result.error)).toBe("succeeded")
  return result
}

async function terminal(started: StartedAssistantHost, turnId: string) {
  await expect.poll(async () => (await started.runtime.storage.getSessionTurn(turnId))?.state, { timeout: 10_000 }).not.toMatch(/queued|running|waiting/)
  const turn = await started.runtime.storage.getSessionTurn(turnId)
  if (turn === null) throw new Error("expected durable Turn")
  return turn
}

async function prepare(started: StartedAssistantHost, sessionId: string, id: string, text = "prepared") {
  const content = [{ id: `part_${id}`, type: "text" as const, text }]
  const prepared = await started.shell.trustedExecution.prepareExecutionBinding({ sessionId, inputId: `input_${id}`, turnId: `turn_${id}`, content })
  const request: SubmitSessionTurnRequest = {
    sessionId, id: `input_${id}`, turnId: `turn_${id}`, principalId: "workspace-test", idempotencyKey: `key_${id}`, content,
    executionBinding: prepared.binding
  }
  return { request, context: prepared.context }
}

function read(paths: readonly (string | { path: string; rootId: string })[]): string {
  return `READ:${JSON.stringify(paths)}`
}

async function directory(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "wanex-workspace-host-"))
  directories.push(path)
  return path
}

async function providerFixture() {
  const requests: { messages: { role: string; content: unknown }[] }[] = []
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
    if (handleSessionTitleRequest(body, response)) return;
    requests.push(body)
    const messages = body.messages as { role: string; content: string }[]
    const index = messages.map((message) => message.role).lastIndexOf("user")
    const text = messages[index]?.content ?? ""
    const hasResults = messages.slice(index + 1).some((message) => message.role === "tool")
    response.writeHead(200, { "content-type": "text/event-stream" })
    const projectless = text === "Create a deliverable in this conversation's working directory."
    const results = messages.slice(index + 1).filter(message => message.role === "tool")
    const available = body.tools?.find((tool: { function?: { name: string } }) => tool.function?.name === "workspace_read_text")?.function.description as string | undefined
    const rootId = available?.split("Available root IDs: ")[1]
    if (projectless && (!rootId || rootId.includes(",") || !JSON.stringify(messages.filter(message => message.role === "system")).includes("defaultWorkspace"))) throw new Error("missing Host-prepared default workspace")
    const sequence = text.startsWith("CALLS:") ? JSON.parse(text.slice(6)) as { name: string; input: unknown }[] : undefined
    const call = sequence !== undefined ? sequence[results.length] : projectless && results.length < 2
      ? results.length === 0 ? { name: "workspace_list_directory", input: { path: "." } }
        : { name: "workspace_apply_changeset", input: { changes: [{ rootId, path: "output.txt", kind: "create", targetText: "DELIVERABLE" }] } }
      : text.startsWith("CALL:") ? JSON.parse(text.slice(5)) as { name: string; input: unknown } : undefined
    const delta = call !== undefined && (!hasResults || projectless || sequence !== undefined) ? {
      tool_calls: [{ index: 0, id: projectless || sequence !== undefined ? `custom_call_${results.length}` : "custom_call", type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }]
    } : text.startsWith("READ:") && !hasResults ? {
      tool_calls: (JSON.parse(text.slice(5)) as (string | { path: string; rootId: string })[]).map((target, index) => ({
        index, id: `read_${index}`, type: "function", function: { name: "workspace_read_text", arguments: JSON.stringify(typeof target === "string" ? { path: target } : target) }
      }))
    } : { content: "done" }
    response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  closers.push(() => new Promise<void>((resolve, reject) => { server.close((error) => error ? reject(error) : resolve()); server.closeAllConnections() }))
  const address = server.address()
  if (address === null || typeof address === "string") throw new Error("provider did not start")
  const endpoint: ModelEndpoint = {
    id: "workspace-provider", connection: { id: "workspace-provider", providerId: "openai-compatible", baseUrl: `http://127.0.0.1:${address.port}/v1`, secretRef: "env://WORKSPACE_TEST_KEY" },
    protocol: { id: "openai-chat-completions" },
    model: { id: "workspace-model", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: ["tool_calling", "parallel_tool_calls"], catalog: { source: "custom", catalogId: "test.workspace", revision: "1" } }
  }
  return { endpoint, requests }
}
