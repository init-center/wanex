import type {
  WorkspaceChangeTransactionFileObservation,
  WorkspaceChangeTransactionFilePlan
} from "@wanex/protocol"
import type { BorrowedExecutionScope } from "@wanex/runtime/execution"

/** Content lives in transaction rows; file attributes live in the immutable changeset or undo-source receipt. */
export interface WorkspaceExecutionFilePlan extends WorkspaceChangeTransactionFilePlan {
  readonly metadataPolicy?: "platform-v1"
  readonly beforeMode?: number
  readonly beforeAttributes?: Readonly<Record<string, string>>
  readonly afterMode?: number
  readonly afterAttributes?: Readonly<Record<string, string>>
}

export interface WorkspaceTransactionOptions {
  readonly rootDir: string
  readonly serviceBin: string
  readonly transactionId: string
  readonly executionScope: BorrowedExecutionScope
  readonly serviceArgsPrefix?: readonly string[]
  readonly startupTimeoutMs?: number
  readonly shutdownTimeoutMs?: number
}

export interface WorkspaceTransactionProgress {
  readonly ordinal: number
  readonly state: "prepared" | "committed"
}

export interface WorkspaceFileInspection extends WorkspaceChangeTransactionFileObservation {
  readonly attributes: Readonly<Record<string, string>>
}

export interface WorkspaceTransactionExecutor {
  prepare(
    files: readonly WorkspaceExecutionFilePlan[],
    onProgress?: (progress: WorkspaceTransactionProgress) => Promise<void>
  ): Promise<void>
  inspect(
    files: readonly WorkspaceExecutionFilePlan[]
  ): Promise<readonly WorkspaceChangeTransactionFileObservation[]>
  commit(
    files: readonly WorkspaceExecutionFilePlan[],
    ordinals: readonly number[],
    onProgress: (progress: WorkspaceTransactionProgress) => Promise<void>
  ): Promise<void>
  cleanup(files: readonly WorkspaceExecutionFilePlan[]): Promise<void>
  terminate(): Promise<void>
}

export type WorkspaceTransactionHelperErrorCode =
  | "native_failure"
  | "spawn_failed"
  | "startup_timeout"
  | "invalid_protocol"
  | "helper_exited"
  | "write_failed"
  | "shutdown_failed"

export type WorkspaceNativeFailureCode = "access_denied" | "unsupported_attributes" | "content_conflict" | "invalid_plan" | "io_failed"
export interface WorkspaceNativeFailure {
  readonly code: WorkspaceNativeFailureCode
  readonly phase: "prepare" | "commit" | "inspect" | "cleanup"
  readonly osError?: number
}

export class WorkspaceTransactionHelperError extends Error {
  readonly code: WorkspaceTransactionHelperErrorCode
  readonly nativeFailure: WorkspaceNativeFailure | undefined

  constructor(
    code: WorkspaceTransactionHelperErrorCode,
    message: string,
    cause?: unknown,
    nativeFailure?: WorkspaceNativeFailure
  ) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = "WorkspaceTransactionHelperError"
    this.code = code
    this.nativeFailure = nativeFailure
  }
}
