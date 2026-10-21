import type {
  ExecutionScope,
  ManagedExecutionProcess
} from "@wanex/runtime/execution"

const DEFAULT_PREVIEW_TTL_MS = 10 * 60_000

export interface RetainedPreviewTask {
  readonly tasks: {
    releaseRetainedTask(runId: string): Promise<void>
  }
  close(): Promise<void>
}

export interface WorkspacePreviewRegistration {
  readonly id: string
  readonly url: string
  readonly process: ManagedExecutionProcess
  readonly scope: ExecutionScope
  readonly task: RetainedPreviewTask
  readonly runId: string
  readonly sessionId: string
  readonly principalId: string
}

interface PreviewState extends WorkspacePreviewRegistration {
  readonly expiresAt: number
  readonly timer: NodeJS.Timeout
}

export interface WorkspacePreview {
  readonly id: string
  readonly url: string
  readonly expiresAt: number
}

export class WorkspacePreviewManager {
  readonly #previews = new Map<string, PreviewState>()
  readonly #ttlMs: number

  constructor(ttlMs = DEFAULT_PREVIEW_TTL_MS) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000 || ttlMs > 60 * 60_000) {
      throw new Error("workspace preview ttl must be between 1000 and 3600000")
    }
    this.#ttlMs = ttlMs
  }

  register(registration: WorkspacePreviewRegistration): WorkspacePreview {
    if (this.#previews.has(registration.id)) {
      throw new Error("workspace preview id is already active")
    }
    const expiresAt = Date.now() + this.#ttlMs
    const timer = setTimeout(() => {
      void this.stop(registration.id).catch(() => {})
    }, this.#ttlMs)
    timer.unref()
    this.#previews.set(registration.id, { ...registration, expiresAt, timer })
    void registration.process.wait()
      .then(() => this.stop(registration.id), () => this.stop(registration.id))
      .catch(() => {})
    return { id: registration.id, url: registration.url, expiresAt }
  }

  async stop(id: string, owner?: {
    readonly sessionId: string
    readonly principalId: string
  }): Promise<boolean> {
    const preview = this.#previews.get(id)
    if (preview === undefined) return false
    if (
      owner !== undefined &&
      (preview.sessionId !== owner.sessionId || preview.principalId !== owner.principalId)
    ) return false
    this.#previews.delete(id)
    clearTimeout(preview.timer)
    let failure: unknown
    try {
      await preview.process.terminate("cancelled")
    } catch (error) {
      failure = error
    }
    try {
      await preview.process.wait()
    } catch (error) {
      failure ??= error
    }
    try {
      await preview.scope.close()
    } catch (error) {
      failure ??= error
    }
    try {
      await preview.task.tasks.releaseRetainedTask(preview.runId)
    } catch (error) {
      failure ??= error
    }
    try {
      await preview.task.close()
    } catch (error) {
      failure ??= error
    }
    if (failure !== undefined) throw failure
    return true
  }

  async stopByRunId(runId: string, owner?: {
    readonly sessionId: string
    readonly principalId: string
  }): Promise<boolean> {
    const preview = [...this.#previews.values()].find((entry) => entry.runId === runId)
    return preview === undefined ? false : await this.stop(preview.id, owner)
  }

  async close(): Promise<void> {
    await Promise.allSettled([...this.#previews.keys()].map((id) => this.stop(id)))
  }
}
