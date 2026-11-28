import type { WorkspaceExecutionFilePlan, WorkspaceFileInspection } from "./types.js"
import type {
  WorkspaceChangeTransactionFileObservation,
  WorkspaceChangeTransactionFilePlan
} from "@wanex/protocol"
import type {
  ExecutionResult,
  ManagedExecutionProcess
} from "@wanex/runtime/execution"
import {
  WorkspaceTransactionHelperError,
  type WorkspaceTransactionExecutor,
  type WorkspaceTransactionOptions,
  type WorkspaceTransactionProgress
} from "./types.js"

const PROTOCOL = 4
const MAX_FRAME_BYTES = 50 * 1024 * 1024
const MAX_STDERR_BYTES = 8 * 1024
const DEFAULT_STARTUP_TIMEOUT_MS = 10_000
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 1_000

export async function spawnWorkspaceTransaction(
  options: WorkspaceTransactionOptions
): Promise<WorkspaceTransactionExecutor> {
  if (options.transactionId.length === 0) {
    throw new Error("workspace transaction id must not be empty")
  }
  const executor = new WorkspaceTransactionProcess({
    ...options,
    startupTimeoutMs: positiveTimeout(
      options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
      "startupTimeoutMs"
    ),
    shutdownTimeoutMs: positiveTimeout(
      options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
      "shutdownTimeoutMs"
    )
  })
  try {
    await executor.start()
    return executor
  } catch (error) {
    await executor.terminate().catch(() => {})
    throw error
  }
}

class WorkspaceTransactionProcess implements WorkspaceTransactionExecutor {
  private readonly transactionId: string
  private readonly startupTimeoutMs: number
  private readonly shutdownTimeoutMs: number
  private readonly processPromise: Promise<ManagedExecutionProcess>
  private process: ManagedExecutionProcess | undefined
  private stdout = new BoundedChunkQueue(MAX_FRAME_BYTES + 1)
  private stderr = new BoundedChunkQueue(MAX_STDERR_BYTES)
  private terminal: ExecutionResult | undefined
  private pumpFailure: unknown
  private closed = false
  private cleaned = false
  private commandPending = false
  private readonly progressWaiters = new Set<() => void>()

  constructor(options: WorkspaceTransactionOptions & {
    readonly startupTimeoutMs: number
    readonly shutdownTimeoutMs: number
  }) {
    this.transactionId = options.transactionId
    this.startupTimeoutMs = options.startupTimeoutMs
    this.shutdownTimeoutMs = options.shutdownTimeoutMs
    this.processPromise = options.executionScope.process.start({
      program: options.serviceBin,
      args: [
        ...(options.serviceArgsPrefix ?? []),
        "--workspace-transaction",
        "--root",
        options.rootDir,
        "--transaction",
        options.transactionId
      ],
      cwd: options.rootDir,
      output: {
        stdoutBytes: MAX_FRAME_BYTES,
        stderrBytes: MAX_STDERR_BYTES
      }
    })
  }

  async start(): Promise<void> {
    this.process = await this.processPromise
    void this.pump(this.process).catch(() => {})
    const frame = await this.readFrame(Date.now() + this.startupTimeoutMs)
    assertFrameFields(frame, {
      protocol: PROTOCOL,
      kind: "workspace_transaction_ready"
    })
  }

  async prepare(
    files: readonly WorkspaceExecutionFilePlan[],
    onProgress: (progress: WorkspaceTransactionProgress) => Promise<void> = async () => {}
  ): Promise<void> {
    await this.runCommand(
      {
        protocol: PROTOCOL,
        command: "prepare",
        transaction_id: this.transactionId,
        files: toWireFiles(files)
      },
      "workspace_transaction_prepared",
      "prepared",
      onProgress
    )
  }

  async inspect(
    files: readonly WorkspaceExecutionFilePlan[]
  ): Promise<readonly WorkspaceChangeTransactionFileObservation[]> {
    return await this.withCommand(async () => {
      await this.writeCommand({
        protocol: PROTOCOL,
        command: "inspect",
        transaction_id: this.transactionId,
        files: toWireFiles(files)
      })
      const frame = await this.readFrame()
      if (
        frame.protocol !== PROTOCOL ||
        frame.kind !== "workspace_transaction_inspection" ||
        frame.transaction_id !== this.transactionId ||
        !Array.isArray(frame.observations)
      ) {
        throw this.failure(
          "invalid_protocol",
          "workspace transaction helper returned an invalid inspection frame"
        )
      }
      return frame.observations.map((value, index) =>
        parseObservation(value, index)
      ).map(({ attributes: _attributes, ...observation }) => observation)
    })
  }

  async commit(
    files: readonly WorkspaceExecutionFilePlan[],
    ordinals: readonly number[],
    onProgress: (progress: WorkspaceTransactionProgress) => Promise<void>
  ): Promise<void> {
    await this.runCommand(
      {
        protocol: PROTOCOL,
        command: "commit",
        transaction_id: this.transactionId,
        files: toWireFiles(files),
        ordinals: [...ordinals]
      },
      "workspace_transaction_committed",
      "committed",
      onProgress
    )
  }

  async cleanup(files: readonly WorkspaceExecutionFilePlan[]): Promise<void> {
    await this.withCommand(async () => {
      await this.writeCommand({
        protocol: PROTOCOL,
        command: "cleanup",
        transaction_id: this.transactionId,
        files: toWireFiles(files)
      })
      assertFrameFields(await this.readFrame(), {
        protocol: PROTOCOL,
        kind: "workspace_transaction_cleaned",
        transaction_id: this.transactionId
      })
      this.cleaned = true
      await this.waitForClose(this.shutdownTimeoutMs)
      if (this.terminal?.exitCode !== 0) {
        throw this.failure(
          "shutdown_failed",
          "workspace transaction helper failed after cleanup"
        )
      }
    })
  }

  async terminate(): Promise<void> {
    if (this.closed) return
    const process = this.process ?? await this.processPromise.catch(() => undefined)
    if (process === undefined) return
    await process.terminate("cancelled").catch(() => {})
    await process.wait().catch(() => {})
    await this.waitForClose(this.shutdownTimeoutMs, false)
  }

  private async pump(process: ManagedExecutionProcess): Promise<void> {
    try {
      for await (const event of process.events) {
        switch (event.type) {
          case "stdout":
            this.stdout.push(event.bytes)
            this.notifyProgress()
            break
          case "stderr":
            this.stderr.push(event.bytes)
            break
          case "terminal":
            this.terminal = event.result
            this.closed = true
            this.notifyProgress()
            break
        }
      }
      this.closed = true
      this.notifyProgress()
    } catch (error) {
      this.pumpFailure = error
      this.closed = true
      this.notifyProgress()
    }
  }

  private async runCommand(
    command: Record<string, unknown>,
    doneKind: string,
    state: WorkspaceTransactionProgress["state"],
    onProgress: (progress: WorkspaceTransactionProgress) => Promise<void>
  ): Promise<void> {
    await this.withCommand(async () => {
      await this.writeCommand(command)
      let acknowledgmentFailure: unknown
      while (true) {
        const frame = await this.readFrame()
        if (
          frame.protocol === PROTOCOL &&
          frame.kind === doneKind &&
          frame.transaction_id === this.transactionId
        ) {
          if (acknowledgmentFailure !== undefined) throw acknowledgmentFailure
          return
        }
        const progress = parseProgress(frame, this.transactionId, state)
        if (acknowledgmentFailure === undefined) {
          try {
            await onProgress(progress)
          } catch (error) {
            acknowledgmentFailure = error
          }
        }
      }
    })
  }

  private async withCommand<T>(operation: () => Promise<T>): Promise<T> {
    if (this.commandPending) {
      throw new Error("workspace transaction helper already has a pending command")
    }
    if (this.cleaned || this.closed) {
      throw this.failure(
        "helper_exited",
        "workspace transaction helper is no longer available"
      )
    }
    this.commandPending = true
    try {
      return await operation()
    } finally {
      this.commandPending = false
    }
  }

  private async writeCommand(command: Record<string, unknown>): Promise<void> {
    try {
      await this.processOrThrow().write(`${JSON.stringify(command)}\n`)
    } catch (error) {
      throw new WorkspaceTransactionHelperError(
        "write_failed",
        "workspace transaction helper command write failed",
        error
      )
    }
  }

  private async readFrame(deadline = Number.POSITIVE_INFINITY): Promise<Record<string, unknown>> {
    while (true) {
      const line = this.stdout.takeLine()
      if (line !== undefined) {
        try {
          const value = JSON.parse(line.toString("utf8")) as unknown
          if (value !== null && typeof value === "object" && !Array.isArray(value)) {
            const frame = value as Record<string, unknown>
            const failure = nativeFailure(frame, this.transactionId)
            if (failure !== undefined) throw failure
            return frame
          }
        } catch (error) {
          if (error instanceof WorkspaceTransactionHelperError) throw error
        }
        throw this.failure(
          "invalid_protocol",
          "workspace transaction helper returned invalid JSON"
        )
      }
      if (this.stdout.byteLength > MAX_FRAME_BYTES) {
        throw this.failure(
          "invalid_protocol",
          "workspace transaction helper frame exceeded its limit"
        )
      }
      if (this.pumpFailure !== undefined) {
        throw this.failure(
          "helper_exited",
          "workspace transaction helper failed while streaming output",
          this.pumpFailure
        )
      }
      if (this.closed) {
        throw this.failure(
          "helper_exited",
          "workspace transaction helper exited before completing its command"
        )
      }
      await this.waitForProgress(deadline)
    }
  }

  private async waitForProgress(deadline: number): Promise<void> {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      throw this.failure(
        "startup_timeout",
        "workspace transaction helper timed out"
      )
    }
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: Error): void => {
        if (settled) return
        settled = true
        if (timer !== undefined) clearTimeout(timer)
        this.progressWaiters.delete(progress)
        error === undefined ? resolve() : reject(error)
      }
      const progress = (): void => finish()
      const timer = Number.isFinite(remaining)
        ? setTimeout(() => finish(this.failure(
            "startup_timeout",
            "workspace transaction helper timed out"
          )), remaining)
        : undefined
      this.progressWaiters.add(progress)
    })
  }

  private notifyProgress(): void {
    for (const notify of this.progressWaiters) notify()
  }

  private async waitForClose(timeoutMs: number, fail = true): Promise<boolean> {
    if (this.closed) return true
    const process = this.process
    if (process === undefined) return false
    let timer: ReturnType<typeof setTimeout> | undefined
    const closed = await Promise.race([
      process.wait().then(() => true, () => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs)
      })
    ]).finally(() => {
      if (timer !== undefined) clearTimeout(timer)
    })
    if (!closed && fail) {
      throw this.failure(
        "shutdown_failed",
        "workspace transaction helper did not exit before its deadline"
      )
    }
    return closed
  }

  private processOrThrow(): ManagedExecutionProcess {
    if (this.process === undefined) {
      throw this.failure(
        "helper_exited",
        "workspace transaction helper process is unavailable"
      )
    }
    return this.process
  }

  private failure(
    code: "startup_timeout" | "invalid_protocol" | "helper_exited" | "shutdown_failed",
    message: string,
    cause?: unknown
  ): WorkspaceTransactionHelperError {
    const status = this.terminal === undefined
      ? "running"
      : `exit=${String(this.terminal.exitCode)}`
    const diagnostic = this.stderr.toUtf8().trim()
    return new WorkspaceTransactionHelperError(
      code,
      `${message}; ${status}${diagnostic.length === 0 ? "" : `; stderr=${diagnostic}`}`,
      cause
    )
  }
}

function toWireFiles(files: readonly WorkspaceExecutionFilePlan[]) {
  return files.map((file) => ({
    ordinal: file.ordinal,
    metadata_policy: file.metadataPolicy ?? null,
    path: file.path,
    before_mode: file.beforeMode ?? null,
    before_attributes: file.beforeAttributes ?? null,
    after_attributes: file.afterAttributes ?? null,
    after_mode: file.afterMode ?? null,
    before_sha256: file.beforeSha256 ?? null,
    after_text: file.afterText ?? null,
    after_sha256: file.afterSha256 ?? null
  }))
}

function parseProgress(
  frame: Record<string, unknown>,
  transactionId: string,
  expectedState: WorkspaceTransactionProgress["state"]
): WorkspaceTransactionProgress {
  if (
    frame.protocol !== PROTOCOL ||
    frame.kind !== "workspace_transaction_file" ||
    frame.transaction_id !== transactionId ||
    !Number.isSafeInteger(frame.ordinal) ||
    (frame.ordinal as number) < 0 ||
    frame.state !== expectedState
  ) {
    throw new WorkspaceTransactionHelperError(
      "invalid_protocol",
      "workspace transaction helper returned an invalid progress frame"
    )
  }
  return { ordinal: frame.ordinal as number, state: expectedState }
}

function parseObservation(
  value: unknown,
  index: number
): WorkspaceFileInspection {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new WorkspaceTransactionHelperError(
      "invalid_protocol",
      `workspace transaction observation ${index} is invalid`
    )
  }
  const observation = value as Record<string, unknown>
  if (
    !Number.isSafeInteger(observation.ordinal) ||
    (observation.ordinal as number) < 0 ||
    !["before", "after", "other"].includes(String(observation.current)) ||
    !(observation.sha256 === null || typeof observation.sha256 === "string") ||
    !validAttributes(observation.attributes)
  ) {
    throw new WorkspaceTransactionHelperError(
      "invalid_protocol",
      `workspace transaction observation ${index} is invalid`
    )
  }
  return {
    ordinal: observation.ordinal as number,
    attributes: observation.attributes as Readonly<Record<string, string>>,
    current: observation.current as "before" | "after" | "other"
  }
}

function assertFrameFields(
  actual: Record<string, unknown>,
  expected: Record<string, unknown>
): void {
  if (Object.entries(expected).some(([key, value]) => actual[key] !== value)) {
    throw new WorkspaceTransactionHelperError(
      "invalid_protocol",
      "workspace transaction helper returned an unexpected frame"
    )
  }
}

function positiveTimeout(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`workspace transaction ${name} must be a positive integer`)
  }
  return value
}

class BoundedChunkQueue {
  private readonly chunks: Buffer[] = []
  private totalBytes = 0

  constructor(private readonly limit: number) {}

  get byteLength(): number {
    return this.totalBytes
  }

  push(chunk: Uint8Array): void {
    const remaining = this.limit - this.totalBytes
    if (remaining <= 0 || chunk.byteLength === 0) return
    const slice = Buffer.from(chunk).subarray(0, remaining)
    this.chunks.push(slice)
    this.totalBytes += slice.byteLength
  }

  takeLine(): Buffer | undefined {
    let prefixBytes = 0
    for (let index = 0; index < this.chunks.length; index += 1) {
      const chunk = this.chunks[index]!
      const newline = chunk.indexOf(0x0a)
      if (newline >= 0) {
        const lineChunks: Buffer[] = []
        for (let i = 0; i < index; i += 1) lineChunks.push(this.chunks[i]!)
        if (newline > 0) lineChunks.push(chunk.subarray(0, newline))
        const remainder = chunk.subarray(newline + 1)
        if (remainder.byteLength > 0) {
          this.chunks.splice(0, index + 1, remainder)
        } else {
          this.chunks.splice(0, index + 1)
        }
        const consumed = prefixBytes + newline + 1
        this.totalBytes -= consumed
        let line =
          lineChunks.length === 1
            ? lineChunks[0]!
            : Buffer.concat(lineChunks, prefixBytes + newline)
        if (line.at(-1) === 0x0d) line = line.subarray(0, line.byteLength - 1)
        return line
      }
      prefixBytes += chunk.byteLength
    }
    return undefined
  }

  toUtf8(): string {
    if (this.totalBytes === 0) return ""
    return Buffer.concat(this.chunks, this.totalBytes).toString("utf8")
  }
}

function validAttributes(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.entries(value).every(([name, hex]) => name === "com.apple.macl" && typeof hex === "string" && hex.length <= 8192 && /^(?:[0-9a-f]{2})*$/u.test(hex))
}

/** One bounded process for a whole batch; works in a read-only execution scope. */
export async function inspectWorkspaceFiles(options: WorkspaceTransactionOptions, files: readonly WorkspaceExecutionFilePlan[]): Promise<readonly WorkspaceFileInspection[]> {
  const result = await options.executionScope.process.execute({
    program: options.serviceBin,
    args: [...(options.serviceArgsPrefix ?? []), "--workspace-transaction", "--root", options.rootDir, "--transaction", options.transactionId, "--inspect-only"],
    cwd: options.rootDir, timeoutMs: DEFAULT_STARTUP_TIMEOUT_MS,
    stdin: JSON.stringify({ protocol: PROTOCOL, command: "inspect", transaction_id: options.transactionId, files: toWireFiles(files) }) + "\n",
    output: { stdoutBytes: MAX_FRAME_BYTES, stderrBytes: MAX_STDERR_BYTES }
  })
  if (!result.stdout.truncated) {
    try {
      const failure = nativeFailure(JSON.parse(result.stdout.text) as Record<string, unknown>, options.transactionId)
      if (failure !== undefined) throw failure
    } catch (error) { if (error instanceof WorkspaceTransactionHelperError) throw error }
  }
  if (result.exitCode !== 0 || result.termination !== "exited" || result.cleanup === "failed" || result.stdout.truncated) throw new WorkspaceTransactionHelperError("helper_exited", `workspace attribute inspection failed: ${result.stderr.text}`)
  const frame = JSON.parse(result.stdout.text) as Record<string, unknown>
  if (frame.protocol !== PROTOCOL || frame.kind !== "workspace_transaction_inspection" || frame.transaction_id !== options.transactionId || !Array.isArray(frame.observations)) throw new WorkspaceTransactionHelperError("invalid_protocol", "invalid attribute inspection response")
  return frame.observations.map(parseObservation)
}

function nativeFailure(frame: Record<string, unknown>, transactionId: string): WorkspaceTransactionHelperError | undefined {
  if (frame === null || typeof frame !== "object" || frame.kind !== "workspace_transaction_failed") return undefined
  if (frame.protocol !== PROTOCOL || frame.transaction_id !== transactionId ||
      !["prepare", "commit", "inspect", "cleanup"].includes(String(frame.phase)) ||
      !["access_denied", "unsupported_attributes", "content_conflict", "invalid_plan", "io_failed"].includes(String(frame.code)) ||
      !(frame.os_error === null || Number.isSafeInteger(frame.os_error)) || typeof frame.diagnostic !== "string" || frame.diagnostic.length > 8192) {
    throw new WorkspaceTransactionHelperError("invalid_protocol", "invalid native failure frame")
  }
  return new WorkspaceTransactionHelperError("native_failure", frame.diagnostic, undefined, {
    code: frame.code as import("./types.js").WorkspaceNativeFailureCode,
    phase: frame.phase as import("./types.js").WorkspaceNativeFailure["phase"],
    ...(frame.os_error === null ? {} : { osError: frame.os_error as number })
  })
}
