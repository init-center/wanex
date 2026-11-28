import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { accessSync, constants } from "node:fs"
import { storageTransportError } from "./transport-error.js"

export function assertExecutable(
  serviceBin: string,
  code: string,
  message: string
): void {
  try {
    accessSync(serviceBin, constants.X_OK)
  } catch (error) {
    throw storageTransportError(code, message, error)
  }
}

const DEFAULT_ONESHOT_TIMEOUT_MS = 30_000

export function runJsonCommand(
  serviceBin: string,
  serviceArgsPrefix: readonly string[],
  storeDir: string,
  request: unknown,
  timeoutMs = DEFAULT_ONESHOT_TIMEOUT_MS
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    try {
      assertExecutable(
        serviceBin,
        "local_oneshot_spawn",
        "system-service one-shot process is not executable"
      )
    } catch (error) {
      reject(error)
      return
    }
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(serviceBin, [...serviceArgsPrefix, "--store", storeDir], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true
      })
    } catch (error) {
      reject(
        storageTransportError(
          "local_oneshot_spawn",
          "system-service one-shot process failed to spawn",
          error
        )
      )
      return
    }

    let settled = false
    const finish = (outcome: { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown }): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (outcome.ok) resolve(outcome.value)
      else reject(outcome.error)
    }

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL")
      } catch {
        // Ignore kill error if the process already exited.
      }
      finish({
        ok: false,
        error: storageTransportError(
          "local_oneshot_timeout",
          `system-service one-shot request exceeded ${timeoutMs}ms`,
          undefined
        )
      })
    }, timeoutMs)

    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk))
    child.on("error", (error) => {
      finish({
        ok: false,
        error: storageTransportError(
          "local_oneshot_spawn",
          "system-service one-shot process failed",
          error
        )
      })
    })
    child.on("close", (exitCode, signal) => {
      const output = Buffer.concat(stdout).toString("utf8")
      try {
        finish({ ok: true, value: JSON.parse(output) as unknown })
      } catch (error) {
        const status = signal !== null ? `signal=${signal}` : `exit=${String(exitCode)}`
        finish({
          ok: false,
          error: storageTransportError(
            "local_oneshot_invalid_json",
            `system-service one-shot returned invalid JSON (${status}); stderr=${Buffer.concat(stderr).toString("utf8")}`,
            error
          )
        })
      }
    })

    child.stdin.on("error", () => {
      // Early child exit before stdin flush emits EPIPE; close/error handlers surface the failure.
    })
    child.stdin.end(JSON.stringify(request))
  })
}
