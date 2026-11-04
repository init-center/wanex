import { expect, it } from "vite-plus/test"
import type { ExecutionProcess, ExecutionResult } from "@wanex/runtime/execution"
import type { WorkspaceToolFactoryOptions } from "../src/workspace/model.js"
import { runWorkspaceTaskProfileStage, WorkspaceTaskProfileError } from "../src/workspace/isolated-changes/profile.js"

it.each(["completed", "failed", "unknown", "cancelled"] as const)(
  "does not confuse %s verification with proven cleanup", async (mode) => {
    const output = { bytes: new Uint8Array(), text: "", observedBytes: 0, retainedBytes: 0, truncated: false }
    const process: ExecutionProcess = {
      async execute(): Promise<ExecutionResult> {
        if (mode === "unknown") throw new Error("supervisor disconnected")
        return {
          program: "node", args: [], cwd: "/project", exitCode: 1, signal: null,
          termination: mode === "cancelled" ? "cancelled" : "exited",
          cleanup: mode === "failed" ? "failed" : "completed",
          durationMs: 1, stdout: output, stderr: output
        }
      },
      async start() { throw new Error("not used") }
    }
    const taskOptions = { taskProfilePolicy: { allowedPrograms: new Set(["node"]), authorize: async () => true } } satisfies Pick<WorkspaceToolFactoryOptions, "taskProfilePolicy">
    const failure = await runWorkspaceTaskProfileStage({
      profile: { version: 1, verify: [{ program: "node" }] },
      phase: "verify", taskOptions, rootDir: "/project", process
    }).catch((error: unknown) => error)
    if (mode === "cancelled") {
      expect(failure).toMatchObject({ name: "AbortError" })
      expect(failure).not.toBeInstanceOf(WorkspaceTaskProfileError)
    } else {
      expect(failure).toBeInstanceOf(WorkspaceTaskProfileError)
      expect(failure).toMatchObject({ code: "profile_command_failed", cleanupProven: mode === "completed" })
    }
  }
)
