import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  type ExecutionProcess,
  type ManagedExecutionProcess,
  type ManagedExecutionRequest,
  type ExecutionRequest,
  type ExecutionResult
} from "@wanex/runtime/execution"
import {
  AllowAllToolsPolicy,
  RiskBoundToolPolicy,
  ToolRegistry
} from "@wanex/runtime/tools"
import { WanexSessionCore } from "@wanex/runtime/sessions"
import {
  createStorageTestStore,
  createTestTurnExecutionBinding,
  type StorageTestStore
} from "@wanex/storage/testing"
import { WorkspaceRuntime, WorkspaceTransactionCleanupRequiredError, WorkspaceTransactionRecoveryRequiredError, WorkspaceTransactionFailedError } from "../src/index.js"
import { WorkspaceTransactionHelperError } from "../src/transaction/types.js"
import {
  ExactWorkspaceProgramPolicy,
  WorkspaceApplyChangeSetTool,
  WorkspaceExecTool,
  WorkspaceReadImageTool,
  WorkspaceReadTextTool,
  registerWorkspaceCodingTools
} from "../src/tools/index.js"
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

afterEach(async () => {
  await disposeWorkspaceTestExecution()
  while (clients.length > 0) {
    await clients.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe("@wanex/workspace/tools", () => {
  it("registers the bounded coding tool set", async () => {
    const environment = await createEnvironment()
    const registry = new ToolRegistry()
    registerWorkspaceCodingTools(registry, {
      scopeId: "workspace_tools_registration",
      rootDir: environment.rootDir,
      runtime: environment.runtime,
      fileSystem: environment.executionScope.fileSystem,
      executionProcess: environment.executionScope.process,
      programPolicy: new ExactWorkspaceProgramPolicy({ node: process.execPath })
    })

    expect(registry.list().map((tool) => [tool.name, tool.risk])).toEqual([
      ["workspace_apply_changeset", "mutating"],
      ["workspace_exec", "external"],
      ["workspace_read_image", "read_only"],
      ["workspace_read_text", "read_only"]
    ])
  })

  it("binds workspace roots, limits, identities, and program policy deterministically", async () => {
    const environment = await createEnvironment()
    const host = new RecordingExecutionProcess()
    const first = workspaceEvidenceRegistry({
      scopeId: "workspace_tools_scope",
      rootDir: environment.rootDir,
      runtime: environment.runtime,
      host,
      fileSystem: environment.executionScope.fileSystem,
      programs: { node: process.execPath }
    })
    const same = workspaceEvidenceRegistry({
      scopeId: "workspace_tools_scope",
      rootDir: environment.rootDir,
      runtime: environment.runtime,
      host,
      fileSystem: environment.executionScope.fileSystem,
      programs: { node: process.execPath }
    })
    expect(same.snapshot()).toEqual(first.snapshot())

    const changedRoot = workspaceEvidenceRegistry({
      scopeId: "workspace_tools_scope",
      rootDir: join(environment.rootDir, "other"),
      runtime: environment.runtime,
      host,
      fileSystem: environment.executionScope.fileSystem,
      programs: { node: process.execPath }
    })
    expect(toolBinding(changedRoot, "workspace_read_text")).toEqual(
      toolBinding(first, "workspace_read_text")
    )
    expect(toolBinding(changedRoot, "workspace_exec")).toEqual(
      toolBinding(first, "workspace_exec")
    )

    const changedScope = workspaceEvidenceRegistry({
      scopeId: "workspace_tools_other_scope",
      rootDir: environment.rootDir,
      runtime: environment.runtime,
      host,
      fileSystem: environment.executionScope.fileSystem,
      programs: { node: process.execPath }
    })
    for (const name of [
      "workspace_apply_changeset",
      "workspace_exec",
      "workspace_read_text"
    ]) {
      expect(toolBinding(changedScope, name)).not.toEqual(toolBinding(first, name))
    }
    expect(JSON.stringify(first.snapshot())).not.toContain(environment.rootDir)
    expect(JSON.stringify(first.snapshot())).not.toContain(process.execPath)

    const changedProgramPolicy = workspaceEvidenceRegistry({
      scopeId: "workspace_tools_scope",
      rootDir: environment.rootDir,
      runtime: environment.runtime,
      host,
      fileSystem: environment.executionScope.fileSystem,
      programs: { nodejs: process.execPath }
    })
    expect(toolBinding(changedProgramPolicy, "workspace_exec")).not.toEqual(
      toolBinding(first, "workspace_exec")
    )

    const changedRuntime = new WorkspaceRuntime({
      storage: environment.client,
      rootDir: environment.rootDir,
      serviceBin,
      executionScope: environment.executionScope,
      workspaceId: "workspace_tools_other"
    })
    const changedWorkspace = workspaceEvidenceRegistry({
      scopeId: "workspace_tools_scope",
      rootDir: environment.rootDir,
      runtime: changedRuntime,
      host,
      fileSystem: environment.executionScope.fileSystem,
      programs: { node: process.execPath }
    })
    expect(toolBinding(changedWorkspace, "workspace_apply_changeset")).not.toEqual(
      toolBinding(first, "workspace_apply_changeset")
    )
  })

  it("records permission denial before calling the execution host", async () => {
    const environment = await createEnvironment()
    const host = new RecordingExecutionProcess()
    const registry = new ToolRegistry()
    registry.register(new WorkspaceExecTool({
      scopeId: "workspace_tools_exec_denied",
      rootDir: environment.rootDir,
      fileSystem: environment.executionScope.fileSystem,
      executionProcess: host,
      programPolicy: new ExactWorkspaceProgramPolicy({ node: process.execPath })
    }))

    const outcome = await registry.execute(executionRequest({
      storage: environment.client,
      identity: environment.identity,
      toolCallId: "call_exec_denied",
      toolName: "workspace_exec",
      input: { program: "node", args: ["--version"] },
      permissionPolicy: new RiskBoundToolPolicy(["read_only"])
    }))

    expect(outcome).toMatchObject({ invoked: false, permission: { status: "deny" } })
    expect(host.calls).toBe(0)
    await expect(environment.client.listToolExecutions({})).resolves.toMatchObject([
      { toolName: "workspace_exec", state: "denied" }
    ])
  })

  it("rejects programs and escaped cwd before process execution", async () => {
    const environment = await createEnvironment()
    const host = new RecordingExecutionProcess()
    const registry = new ToolRegistry()
    registry.register(new WorkspaceExecTool({
      scopeId: "workspace_tools_exec_escape",
      rootDir: environment.rootDir,
      fileSystem: environment.executionScope.fileSystem,
      executionProcess: host,
      programPolicy: new ExactWorkspaceProgramPolicy({ node: process.execPath })
    }))

    await expect(registry.execute(executionRequest({
      storage: environment.client,
      identity: environment.identity,
      toolCallId: "call_exec_program_denied",
      toolName: "workspace_exec",
      input: { program: "sh", args: ["-c", "echo unsafe"] },
      permissionPolicy: new AllowAllToolsPolicy()
    }))).resolves.toMatchObject({
      invoked: true,
      result: {
        isError: true,
        content: [{ value: { error: "program_not_allowed" } }]
      }
    })
    await expect(registry.execute(executionRequest({
      storage: environment.client,
      identity: environment.identity,
      toolCallId: "call_exec_cwd_escape",
      toolName: "workspace_exec",
      input: { program: "node", args: ["--version"], cwd: "../outside" },
      permissionPolicy: new AllowAllToolsPolicy()
    }))).resolves.toMatchObject({
      invoked: true,
      result: {
        isError: true,
        content: [{ value: { error: "tool_exception" } }]
      }
    })
    expect(host.calls).toBe(0)
    const escaped = (await environment.client.listToolExecutions({})).find(
      (execution) => execution.toolCallId === "call_exec_cwd_escape"
    )
    expect(escaped).toMatchObject({
      state: "failed",
      activity: {
        call: { summary: "Run node" },
        result: {
          summary: "node failed",
          details: [
            { label: "Program", value: "node" },
            { label: "Directory", value: "../outside" }
          ]
        }
      }
    })
    expect(JSON.stringify(escaped?.activity)).not.toContain("escapes workspace")
  })

  it("reads bounded text and records the durable tool result", async () => {
    const environment = await createEnvironment()
    await writeFile(join(environment.rootDir, "notes.txt"), "abcdefghij", "utf8")
    const registry = new ToolRegistry()
    registry.register(new WorkspaceReadTextTool({
      scopeId: "workspace_tools_read",
      rootDir: environment.rootDir,
      fileSystem: environment.executionScope.fileSystem,
      maxFileBytes: 100,
      maxOutputBytes: 6
    }))

    const outcome = await registry.execute(executionRequest({
      storage: environment.client,
      identity: environment.identity,
      toolCallId: "call_read",
      toolName: "workspace_read_text",
      input: { path: "notes.txt" },
      permissionPolicy: new AllowAllToolsPolicy()
    }))

    expect(outcome).toMatchObject({
      invoked: true,
      result: {
        isError: false,
        content: [{ value: {
          path: "notes.txt",
          text: "abcdef",
          totalBytes: 10,
          retainedBytes: 6,
          truncated: true,
          sha256: expect.stringMatching(/^[a-f0-9]{64}$/)
        } }]
      }
    })
    await expect(environment.client.listToolExecutions({})).resolves.toMatchObject([
      { state: "succeeded", content: [{ value: { path: "notes.txt", truncated: true } }] }
    ])
  })

  it("publishes a validated local image as a conversation resource", async () => {
    const environment = await createEnvironment()
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64")
    await writeFile(join(environment.rootDir, "preview.png"), png)
    const registry = new ToolRegistry()
    registry.register(new WorkspaceReadImageTool({
      scopeId: "workspace_tools_read_image",
      rootDir: environment.rootDir,
      fileSystem: environment.executionScope.fileSystem
    }))

    const outcome = await registry.execute(executionRequest({
      storage: environment.client,
      identity: environment.identity,
      toolCallId: "call_read_image",
      toolName: "workspace_read_image",
      input: { path: "preview.png" },
      permissionPolicy: new AllowAllToolsPolicy()
    }))

    expect(outcome).toMatchObject({
      invoked: true,
      result: {
        isError: false,
        content: [
          { type: "json", value: { path: "preview.png", mediaType: "image/png", sizeBytes: png.length } },
          { type: "resource", kind: "image", mediaType: "image/png", sizeBytes: png.length }
        ]
      }
    })
    if (!("result" in outcome) || outcome.result === undefined) throw new Error("missing image result")
    const resource = outcome.result.content.find(part => part.type === "resource")
    if (resource?.type !== "resource") throw new Error("missing published image")
    const read = await environment.client.readResourceContent({
      resourceId: resource.resourceId,
      expectedSha256: resource.sha256,
      offset: 0,
      limit: png.length
    })
    expect(read?.eof).toBe(true)
    expect(Buffer.from(read!.content)).toEqual(png)
  })

  it("rejects a file whose bytes are not a supported image", async () => {
    const environment = await createEnvironment()
    await writeFile(join(environment.rootDir, "fake.png"), "not an image", "utf8")
    const registry = new ToolRegistry()
    registry.register(new WorkspaceReadImageTool({
      scopeId: "workspace_tools_read_fake_image",
      rootDir: environment.rootDir,
      fileSystem: environment.executionScope.fileSystem
    }))

    const outcome = await registry.execute(executionRequest({
      storage: environment.client,
      identity: environment.identity,
      toolCallId: "call_read_fake_image",
      toolName: "workspace_read_image",
      input: { path: "fake.png" },
      permissionPolicy: new AllowAllToolsPolicy()
    }))

    expect(outcome).toMatchObject({
      result: {
        isError: true,
        content: [{ value: { error: "tool_exception", message: expect.stringContaining("supported PNG, JPEG, GIF or WebP") } }]
      }
    })
  })

  it("applies through WorkspaceRuntime and remains undoable", async () => {
    const environment = await createEnvironment()
    await writeFile(join(environment.rootDir, "app.ts"), "before\n", "utf8")
    const registry = new ToolRegistry()
    registry.register(new WorkspaceApplyChangeSetTool({
      scopeId: "workspace_tools_apply",
      runtime: environment.runtime
    }))

    const outcome = await registry.execute(executionRequest({
      storage: environment.client,
      identity: environment.identity,
      toolCallId: "call_apply",
      toolName: "workspace_apply_changeset",
      input: {
        changes: [
          {
            path: "app.ts",
            kind: "update",
            baseText: "before\n",
            targetText: "after\n"
          }
        ]
      },
      permissionPolicy: new AllowAllToolsPolicy()
    }))

    expect(outcome).toMatchObject({
      result: {
        isError: false,
        content: [{ value: {
          changeSetId: expect.stringMatching(/^wcs_tool_[a-f0-9]{32}$/),
          status: "applied"
        } }]
      }
    })
    expect(await readFile(join(environment.rootDir, "app.ts"), "utf8")).toBe(
      "after\n"
    )
    const changeSetId = immediateJsonResult(outcome).changeSetId
    if (typeof changeSetId !== "string") {
      throw new Error("workspace apply Tool did not return a ChangeSet id")
    }
    await environment.runtime.undoChangeSet({
      changeSetId,
      mutation: {
        sourceKind: "host",
        sourceId: "workspace-tools-test:undo",
        idempotencyKey: "workspace-tools-test:undo",
        ownerId: environment.identity.principalId
      }
    })
    expect(await readFile(join(environment.rootDir, "app.ts"), "utf8")).toBe(
      "before\n"
    )
  })

  it("returns safe actionable settled errors while keeping the native diagnostic private", async () => {
    const environment = await createEnvironment()
    const failure = new WorkspaceTransactionFailedError("wtx_failed", "prepare", new WorkspaceTransactionHelperError("native_failure", "secret /private/source ENOSPC", undefined, { code: "access_denied", phase: "prepare", osError: 13 }))
    const apply = vi.spyOn(environment.runtime, "applyChangeSet").mockRejectedValueOnce(failure)
    try {
      const registry = new ToolRegistry()
      registry.register(new WorkspaceApplyChangeSetTool({ scopeId: "workspace_tools_settled_failure", runtime: environment.runtime }))
      const outcome = await registry.execute(executionRequest({ storage: environment.client, identity: environment.identity, toolCallId: "call_apply", toolName: "workspace_apply_changeset", input: { changes: [{ path: "app.ts", kind: "update", baseText: "before\n", targetText: "after\n" }] }, permissionPolicy: new AllowAllToolsPolicy() }))
      expect(outcome).toMatchObject({ state: "completed", result: { isError: true, content: [{ type: "json", value: { code: "workspace_edit_access_denied", phase: "prepare", transactionId: "wtx_failed", effects: "targets_unchanged" } }] } })
      expect(JSON.stringify(outcome)).not.toMatch(/secret|private\/source|ENOSPC|osError/)
      const stored = await environment.client.getToolExecutionByCall({ sourceMessageId: environment.identity.sourceMessageId, turnId: environment.identity.turnId, toolCallId: "call_apply" })
      expect(stored?.error).toMatchObject({ phase: "prepare", cause: { message: "secret /private/source ENOSPC", nativeFailure: { code: "access_denied", osError: 13 } } })
      expect(JSON.stringify(stored?.content)).not.toMatch(/secret|private\/source|ENOSPC|osError/)
      expect(apply).toHaveBeenCalledOnce()
    } finally { apply.mockRestore() }
  })

  it.each([WorkspaceTransactionCleanupRequiredError, WorkspaceTransactionRecoveryRequiredError])("fences $name as recovery instead of an ordinary tool failure", async (Failure) => {
    const environment = await createEnvironment()
    const apply = vi.spyOn(environment.runtime, "applyChangeSet").mockRejectedValue(new Failure("transaction_uncertain", new Error("test failure")))
    const registry = new ToolRegistry()
    registry.register(new WorkspaceApplyChangeSetTool({ scopeId: "workspace_tools_recovery", runtime: environment.runtime }))
    const request = executionRequest({
      storage: environment.client, identity: environment.identity, toolCallId: "call_apply", toolName: "workspace_apply_changeset",
      input: { changes: [{ path: "app.ts", kind: "update", baseText: "before\n", targetText: "after\n" }] }, permissionPolicy: new AllowAllToolsPolicy()
    })
    const outcome = await registry.execute(request)
    expect(outcome).toMatchObject({ state: "recovery_required", invoked: true, recovery: { execution: {
      state: "recovery_required", recovery: { type: "ambiguous_tool_outcome", reconciliationRef: "transaction_uncertain" }
    } } })
    expect(outcome).not.toHaveProperty("result")
    await expect(registry.execute(request)).rejects.toThrow("tool execution does not own the active turn lease")
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it("runs an approved argv command with bounded JSON output", async () => {
    const environment = await createEnvironment()
    const registry = new ToolRegistry()
    registry.register(new WorkspaceExecTool({
      scopeId: "workspace_tools_exec_allowed",
      rootDir: environment.rootDir,
      fileSystem: environment.executionScope.fileSystem,
      executionProcess: environment.executionScope.process,
      programPolicy: new ExactWorkspaceProgramPolicy({ node: process.execPath }),
      outputBytes: 128
    }))

    const outcome = await registry.execute(executionRequest({
      storage: environment.client,
      identity: environment.identity,
      toolCallId: "call_exec_allowed",
      toolName: "workspace_exec",
      input: {
        program: "node",
        args: ["-e", "process.stdout.write('controlled')"]
      },
      permissionPolicy: new AllowAllToolsPolicy()
    }))

    expect(outcome).toMatchObject({
      invoked: true,
      result: {
        isError: false,
        content: [{ value: {
          program: "node",
          cwd: ".",
          exitCode: 0,
          termination: "exited",
          stdout: { text: "controlled", truncated: false }
        } }]
      }
    })
  })
})

function executionRequest(options: {
  readonly storage: StorageTestStore
  readonly identity: ToolIdentity
  readonly toolCallId: string
  readonly toolName: string
  readonly input: import("@wanex/protocol").JsonValue
  readonly permissionPolicy: import("@wanex/runtime/tools").ToolPermissionPolicy
}) {
  return {
    ...options.identity,
    storage: options.storage,
    call: {
      type: "tool_call" as const,
      id: `part_${options.toolCallId}`,
      toolCallId: options.toolCallId,
      toolName: options.toolName,
      input: options.input
    },
    idempotencyKey: `tool:${options.identity.sourceMessageId}:${options.toolCallId}`,
    permissionPolicy: options.permissionPolicy
  }
}

function workspaceEvidenceRegistry(options: {
  readonly scopeId: string
  readonly rootDir: string
  readonly runtime: WorkspaceRuntime
  readonly host: ExecutionProcess
  readonly fileSystem: import("@wanex/runtime/execution").ExecutionFileSystem
  readonly programs: Readonly<Record<string, string>>
}): ToolRegistry {
  const registry = new ToolRegistry()
  registerWorkspaceCodingTools(registry, {
    scopeId: options.scopeId,
    rootDir: options.rootDir,
    runtime: options.runtime,
    fileSystem: options.fileSystem,
    executionProcess: options.host,
    programPolicy: new ExactWorkspaceProgramPolicy(options.programs)
  })
  return registry
}

function toolBinding(registry: ToolRegistry, name: string) {
  const evidence = registry.snapshot().tools.find(
    (tool) => tool.descriptor.name === name
  )
  if (evidence === undefined) {
    throw new Error(`missing workspace tool evidence: ${name}`)
  }
  return evidence.runtimeBinding
}

function immediateJsonResult(
  outcome: Awaited<ReturnType<ToolRegistry["execute"]>>
): Readonly<Record<string, import("@wanex/protocol").JsonValue>> {
  const value = "result" in outcome && outcome.result?.content[0]?.type === "json"
    ? outcome.result.content[0].value
    : null
  if (
    !("result" in outcome) ||
    outcome.result === undefined ||
    outcome.result.content.length !== 1 ||
    !isJsonRecord(value)
  ) {
    throw new Error("workspace Tool result is not an immediate JSON object")
  }
  return value
}

function isJsonRecord(
  value: import("@wanex/protocol").JsonValue
): value is Readonly<Record<string, import("@wanex/protocol").JsonValue>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

async function createEnvironment(): Promise<{
  readonly rootDir: string
  readonly client: StorageTestStore
  readonly runtime: WorkspaceRuntime
  readonly executionScope: import("@wanex/runtime/execution").ExecutionScope
  readonly identity: ToolIdentity
}> {
  const rootDir = await tempDir("wanex-workspace-tools-root-")
  const storeDir = await tempDir("wanex-workspace-tools-store-")
  const execution = await createWorkspaceTestExecution({
    rootDir,
    managedProcess: true
  })
  const client = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir,
    serviceBin
  })
  clients.push(client)
  const session = new WanexSessionCore({ storage: client })
  const created = await session.create({
    id: "ses_workspace_tools",
    kind: "agent"
  })
  const submitted = await session.submitTurn({
    id: "inp_workspace_tools",
    turnId: "turn_workspace_tools",
    sessionId: created.id,
    principalId: "principal_workspace_tools",
    idempotencyKey: "workspace-tools:admission",
    content: [{ type: "text", id: "part_workspace_tools", text: "test tools" }],
    jobId: "job_workspace_tools",
    executionBinding: createTestTurnExecutionBinding()
  })
  const workerId = "worker_workspace_tools"
  const job = await session.claimJob({
    workerId,
    leaseMs: 60_000,
    kinds: ["session.turn"]
  })
  if (job === null || job.leaseToken === undefined) {
    throw new Error("workspace tools test turn job was not claimed")
  }
  const started = await session.startTurnAttempt({
    sessionId: created.id,
    turnId: submitted.turn.id,
    inputId: submitted.admission.inputId,
    jobId: submitted.job.id,
    workerId,
    leaseToken: job.leaseToken
  })
  const source = await session.appendMessage({
    sessionId: created.id,
    turnId: submitted.turn.id,
    attemptId: started.attempt.id,
    inputId: submitted.admission.inputId,
    jobId: submitted.job.id,
    workerId,
    leaseToken: job.leaseToken,
    idempotencyKey: "workspace-tools:source-message",
    role: "assistant",
    content: workspaceToolCalls()
  })
  if (source === null) {
    throw new Error("workspace tools source message was not appended")
  }
  return {
    rootDir,
    client,
    runtime: new WorkspaceRuntime({
      storage: client,
      rootDir,
      serviceBin,
      executionScope: execution.scope,
      workspaceId: "workspace_tools"
    }),
    executionScope: execution.scope,
    identity: {
      principalId: "principal_workspace_tools",
      sessionId: created.id,
      inputId: submitted.admission.inputId,
      turnId: submitted.turn.id,
      attemptId: started.attempt.id,
      sourceMessageId: source.id,
      jobId: submitted.job.id,
      workerId,
      leaseToken: job.leaseToken
    }
  }
}

interface ToolIdentity {
  readonly principalId: string
  readonly sessionId: string
  readonly inputId: string
  readonly turnId: string
  readonly attemptId: string
  readonly sourceMessageId: string
  readonly jobId: string
  readonly workerId: string
  readonly leaseToken: string
}

function workspaceToolCalls(): import("@wanex/protocol").ToolCallMessagePart[] {
  return [
    toolCall("call_exec_denied", "workspace_exec", {
      program: "node",
      args: ["--version"]
    }),
    toolCall("call_exec_program_denied", "workspace_exec", {
      program: "sh",
      args: ["-c", "echo unsafe"]
    }),
    toolCall("call_exec_cwd_escape", "workspace_exec", {
      program: "node",
      args: ["--version"],
      cwd: "../outside"
    }),
    toolCall("call_read", "workspace_read_text", { path: "notes.txt" }),
    toolCall("call_read_image", "workspace_read_image", { path: "preview.png" }),
    toolCall("call_read_fake_image", "workspace_read_image", { path: "fake.png" }),
    toolCall("call_apply", "workspace_apply_changeset", {
      changes: [{
        path: "app.ts",
        kind: "update",
        baseText: "before\n",
        targetText: "after\n"
      }]
    }),
    toolCall("call_exec_allowed", "workspace_exec", {
      program: "node",
      args: ["-e", "process.stdout.write('controlled')"]
    })
  ]
}

function toolCall(
  toolCallId: string,
  toolName: string,
  input: import("@wanex/protocol").JsonValue
): import("@wanex/protocol").ToolCallMessagePart {
  return {
    type: "tool_call",
    id: `source_${toolCallId}`,
    toolCallId,
    toolName,
    input
  }
}

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

class RecordingExecutionProcess implements ExecutionProcess {
  calls = 0

  async execute(request: ExecutionRequest): Promise<ExecutionResult> {
    this.calls += 1
    return {
      program: request.program,
      args: request.args ?? [],
      cwd: request.cwd,
      exitCode: 0,
      signal: null,
      termination: "exited",
      cleanup: "not_required",
      durationMs: 1,
      stdout: output(),
      stderr: output()
    }
  }

  async start(_request: ManagedExecutionRequest): Promise<ManagedExecutionProcess> {
    throw new Error("recording process does not support managed execution")
  }
}

function output(): ExecutionResult["stdout"] {
  return {
    bytes: new Uint8Array(),
    text: "",
    observedBytes: 0,
    retainedBytes: 0,
    truncated: false
  }
}
