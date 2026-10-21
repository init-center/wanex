import { request as httpRequest } from "node:http"
import { createServer as createNetServer } from "node:net"
import { resolve } from "node:path"
import { randomUUID } from "node:crypto"
import type { RuntimeAbortSignal } from "@wanex/protocol"
import type {
  ExecutionEnvironment,
  ExecutionPolicySnapshot,
  ExecutionScope,
  ManagedExecutionProcess
} from "@wanex/runtime/execution"
import type { WorkspaceTaskPreviewProfile } from "@wanex/workspace/tasks"
import { WorkspaceTaskProfileError } from "./profile.js"

const HOST = "127.0.0.1"
const DEFAULT_READINESS_TIMEOUT_MS = 15_000
const READINESS_REQUEST_TIMEOUT_MS = 750
const READINESS_POLL_MS = 200

export interface RunningWorkspacePreview {
  readonly provider: "web"
  readonly port: number
  readonly url: string
  readonly process: ManagedExecutionProcess
  readonly scope: ExecutionScope
}

export async function launchWorkspaceTaskPreview(options: {
  readonly preview: WorkspaceTaskPreviewProfile | undefined
  readonly environment: ExecutionEnvironment
  readonly rootDir: string
  readonly signal?: RuntimeAbortSignal
}): Promise<RunningWorkspacePreview | undefined> {
  if (options.preview === undefined || options.preview.provider === "none") return undefined
  if (options.preview.provider !== "web" || options.preview.launch === undefined) {
    throw new WorkspaceTaskProfileError(
      "profile_preview_failed",
      "workspace task preview requires a supported launch command"
    )
  }
  assertNotCancelled(options.signal)
  const port = await allocatePort()
  const scope = await options.environment.bind({
    scopeId: `workspace_preview_${randomUUID()}`,
    policy: previewPolicy(options.environment),
    fileSystemRoots: [{ id: "preview", path: options.rootDir }]
  })
  let process: ManagedExecutionProcess | undefined
  try {
    const cwd = resolve(options.rootDir, options.preview.launch.cwd ?? ".")
    if (outside(options.rootDir, cwd)) throw previewFailure()
    const canonicalCwd = await scope.fileSystem.canonicalize(cwd)
    assertNotCancelled(options.signal)
    process = await scope.process.start({
      program: options.preview.launch.program,
      args: (options.preview.launch.args ?? []).map((argument) =>
        argument.replaceAll("{host}", HOST).replaceAll("{port}", String(port))
      ),
      cwd: canonicalCwd,
      environment: { HOST, PORT: String(port) },
      output: { stdoutBytes: 32 * 1024, stderrBytes: 32 * 1024 },
      ...(options.signal === undefined ? {} : { signal: options.signal })
    })
    void drain(process)
    let terminal: Awaited<ReturnType<ManagedExecutionProcess["wait"]>> | undefined
    void process.wait().then((result) => { terminal = result }, () => {})
    const readinessPath = options.preview.readinessPath ?? "/"
    const url = `http://${HOST}:${port}${readinessPath}`
    const timeoutMs = Math.min(
      options.preview.launch.timeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS,
      60_000
    )
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      assertNotCancelled(options.signal)
      if (terminal !== undefined) throw previewFailure()
      if (await ready(url, options.signal)) {
        return { provider: "web", port, url, process, scope }
      }
      await delay(READINESS_POLL_MS)
    }
    throw previewFailure()
  } catch (error) {
    await process?.terminate("cancelled").catch(() => {})
    await process?.wait().catch(() => {})
    await scope.close().catch(() => {})
    if (isAbortError(error) || options.signal?.aborted === true) throw error
    if (error instanceof WorkspaceTaskProfileError) throw error
    throw previewFailure()
  }
}

function previewPolicy(environment: ExecutionEnvironment): ExecutionPolicySnapshot {
  return {
    revision: 1,
    filesystem: {
      roots: [{ id: "preview", effects: ["read", "write", "create", "remove"] }],
      maxReadBytes: 50 * 1024 * 1024,
      maxDirectoryEntries: 100_000
    },
    process: {
      oneShot: false,
      managed: true,
      cleanup: environment.capabilities.process.cleanup,
      environmentVariables: ["HOST", "PORT"]
    },
    isolation: "none",
    network: "unrestricted",
    pty: false
  }
}

async function allocatePort(): Promise<number> {
  const server = createNetServer()
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject)
    server.listen(0, HOST, () => resolveListen())
  })
  try {
    const address = server.address()
    if (address === null || typeof address === "string") throw previewFailure()
    return address.port
  } finally {
    await new Promise<void>((resolveClose, reject) => {
      server.close((error) => error === undefined ? resolveClose() : reject(error))
    })
  }
}

async function ready(url: string, signal: RuntimeAbortSignal | undefined): Promise<boolean> {
  assertNotCancelled(signal)
  return await new Promise<boolean>((resolveReady) => {
    const request = httpRequest(url, {
      method: "GET",
      timeout: READINESS_REQUEST_TIMEOUT_MS
    }, (response) => {
      response.resume()
      resolveReady((response.statusCode ?? 500) >= 200 && (response.statusCode ?? 500) < 400)
    })
    request.once("timeout", () => {
      request.destroy()
      resolveReady(false)
    })
    request.once("error", () => resolveReady(false))
    request.end()
  })
}

async function drain(process: ManagedExecutionProcess): Promise<void> {
  try {
    for await (const _event of process.events) {
      // Consume bounded supervisor output so a long-running preview cannot block.
    }
  } catch {
    // Process terminal status is handled by the manager.
  }
}

function previewFailure(): WorkspaceTaskProfileError {
  return new WorkspaceTaskProfileError(
    "profile_preview_failed",
    "workspace task preview did not become ready"
  )
}

function outside(root: string, candidate: string): boolean {
  const resolvedRoot = resolve(root)
  const resolvedCandidate = resolve(candidate)
  return resolvedCandidate !== resolvedRoot &&
    !resolvedCandidate.startsWith(`${resolvedRoot}${process.platform === "win32" ? "\\" : "/"}`)
}

function assertNotCancelled(signal: RuntimeAbortSignal | undefined): void {
  if (!signal?.aborted) return
  const error = new Error("workspace task was cancelled")
  error.name = "AbortError"
  throw error
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError"
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
}
