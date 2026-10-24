import type { JsonValue, WorkspaceChangeTransactionFinalization } from "@wanex/protocol"
import { WorkspaceTransactionHelperError, type WorkspaceNativeFailureCode } from "./types.js"

/** A settled pre-commit failure: target contents are unchanged, artifacts cleaned. */
export class WorkspaceTransactionFailedError extends Error {
  readonly transactionId: string
  readonly phase: string
  readonly failureCode: WorkspaceNativeFailureCode | "transaction_failed"

  constructor(transactionId: string, phase: string, cause: unknown) {
    super("workspace transaction failed before target publication", { cause })
    this.name = "WorkspaceTransactionFailedError"
    this.transactionId = transactionId
    this.phase = phase
    this.failureCode = cause instanceof WorkspaceTransactionHelperError
      ? cause.nativeFailure?.code ?? "transaction_failed" : "transaction_failed"
  }

  static fromEvidence(transactionId: string, evidence: JsonValue): WorkspaceTransactionFailedError {
    const value = evidence !== null && typeof evidence === "object" && !Array.isArray(evidence) ? evidence as Readonly<Record<string, JsonValue>> : {}
    const native = value.nativeFailure !== null && typeof value.nativeFailure === "object" && !Array.isArray(value.nativeFailure) ? value.nativeFailure as Readonly<Record<string, JsonValue>> : {}
    const phase = typeof value.phase === "string" ? value.phase.slice(0, 32) : "planning"
    const diagnostic = typeof value.message === "string" ? value.message.slice(0, 8192) : "Previously settled workspace failure"
    const cause = ["access_denied", "unsupported_attributes", "content_conflict", "invalid_plan", "io_failed"].includes(String(native.code)) && ["prepare", "commit", "inspect", "cleanup"].includes(String(native.phase))
      ? new WorkspaceTransactionHelperError("native_failure", diagnostic, undefined, { code: native.code as WorkspaceNativeFailureCode, phase: native.phase as "prepare" | "commit" | "inspect" | "cleanup" })
      : new Error(diagnostic)
    return new WorkspaceTransactionFailedError(transactionId, phase, cause)
  }
}

export class WorkspaceTransactionRecoveryRequiredError extends Error {
  readonly transactionId: string
  readonly finalization: WorkspaceChangeTransactionFinalization | undefined

  constructor(
    transactionId: string,
    cause: unknown,
    finalization?: WorkspaceChangeTransactionFinalization
  ) {
    super("workspace transaction requires recovery", { cause })
    this.name = "WorkspaceTransactionRecoveryRequiredError"
    this.transactionId = transactionId
    this.finalization = finalization
  }
}

export class WorkspaceTransactionCleanupRequiredError extends Error {
  readonly transactionId: string

  constructor(transactionId: string, cause: unknown) {
    super("workspace transaction artifact cleanup requires retry", { cause })
    this.name = "WorkspaceTransactionCleanupRequiredError"
    this.transactionId = transactionId
  }
}

export function workspaceTransactionFailureEvidence(error: unknown, phase: string, depth = 0): JsonValue {
  if (error instanceof Error) {
    return {
      type: "workspace.transaction_error",
      phase,
      name: error.name,
      message: error.message.slice(0, 8192),
      ...(depth < 3 && error.cause !== undefined ? { cause: workspaceTransactionFailureEvidence(error.cause, phase, depth + 1) } : {}),
      ...("nativeFailure" in error && typeof error.nativeFailure === "object" && error.nativeFailure !== null ? { nativeFailure: JSON.parse(JSON.stringify(error.nativeFailure)) as JsonValue } : {})
    }
  }
  return {
    type: "workspace.transaction_error",
    phase,
    message: String(error).slice(0, 8192)
  }
}
