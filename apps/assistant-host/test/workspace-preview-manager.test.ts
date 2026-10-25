import { describe, expect, it, vi } from "vite-plus/test"
import type {
  ExecutionResult,
  ExecutionScope,
  ManagedExecutionProcess
} from "@wanex/runtime/execution"
import { WorkspacePreviewManager } from "../src/workspace/previews/manager.js"

describe("WorkspacePreviewManager", () => {
  it("terminates the process before releasing the retained task and scope", async () => {
    let settle!: (result: ExecutionResult) => void
    const terminal = new Promise<ExecutionResult>((resolve) => { settle = resolve })
    const process = {
      events: idleEvents(),
      write: async () => {},
      closeInput: async () => {},
      terminate: vi.fn(async () => { settle(executionResult()) }),
      wait: vi.fn(async () => await terminal)
    } satisfies ManagedExecutionProcess
    const scope = {
      close: vi.fn(async () => {})
    } as unknown as ExecutionScope
    const releaseRetainedTask = vi.fn(async () => {})
    const close = vi.fn(async () => {})
    const manager = new WorkspacePreviewManager()

    manager.register({
      id: "wprev_test",
      url: "http://127.0.0.1:4567/",
      process,
      scope,
      task: { tasks: { releaseRetainedTask }, close },
      runId: "wtsk_test",
      sessionId: "session_test",
      principalId: "principal_test"
    })

    await expect(manager.stop("wprev_test", {
      sessionId: "other_session",
      principalId: "principal_test"
    })).resolves.toBe(false)
    await expect(manager.stop("wprev_test", {
      sessionId: "session_test",
      principalId: "principal_test"
    })).resolves.toBe(true)
    await expect(manager.stop("wprev_test")).resolves.toBe(false)
    expect(process.terminate).toHaveBeenCalledWith("cancelled")
    expect(scope.close).toHaveBeenCalledOnce()
    expect(releaseRetainedTask).toHaveBeenCalledWith("wtsk_test")
    expect(close).toHaveBeenCalledOnce()
  })
})

async function* idleEvents(): AsyncIterable<never> {}

function executionResult(): ExecutionResult {
  return {
    program: "preview",
    args: [],
    cwd: "/workspace",
    exitCode: 0,
    signal: null,
    termination: "exited",
    cleanup: "completed",
    durationMs: 1,
    stdout: { bytes: new Uint8Array(), text: "", observedBytes: 0, retainedBytes: 0, truncated: false },
    stderr: { bytes: new Uint8Array(), text: "", observedBytes: 0, retainedBytes: 0, truncated: false }
  }
}
