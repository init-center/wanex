import { createHash } from "node:crypto"
import type { JsonValue } from "@wanex/protocol"
import type {
  ToolDefinition,
  ToolExecutionResult,
  ToolInvocation
} from "@wanex/runtime/tools"
import { createToolRuntimeBinding, jsonToolResultContent } from "@wanex/runtime/tools"
import { WorkspaceEditInputError } from "../changesets/edit-error.js"
import { validateChangeSet } from "../changesets/validate.js"
import type { ChangeSet, ChangeSetIntent, FileChangeIntent } from "../changesets/index.js"
import type { WorkspaceRuntime } from "../runtime.js"
import { inputRecord, optionalString, requiredString } from "./input.js"
import { requireWorkspaceToolScopeId } from "./scope.js"
import { WorkspaceTransactionRecoveryRequiredError, WorkspaceTransactionCleanupRequiredError, WorkspaceTransactionFailedError } from "../transaction/errors.js"
import { workspaceTransactionFailureEvidence } from "../transaction/errors.js"

export const WORKSPACE_TEXT_EDITS_SCHEMA = {
  type: "array", minItems: 1, maxItems: 128,
  items: { type: "object", properties: { oldText: { type: "string", minLength: 1 }, newText: { type: "string" } }, required: ["oldText", "newText"], additionalProperties: false }
} as const

const DEFAULT_MAX_CHANGE_FILES = 32
const DEFAULT_MAX_CHANGE_BYTES = 1024 * 1024

export const WORKSPACE_CHANGESET_INPUT_SCHEMA = {
    type: "object",
    properties: {
      title: { type: "string", maxLength: 512 },
      changes: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          properties: {
            path: { type: "string", minLength: 1, maxLength: 4_096 },
            kind: { type: "string", enum: ["create", "update", "delete"] },
            baseText: { type: "string", description: "Optional complete unchanged original. Prefer baseSha256 alone. Never put modified content here." },
            baseSha256: { type: "string", minLength: 64, maxLength: 64 },
            targetText: { type: "string" },
            edits: WORKSPACE_TEXT_EDITS_SCHEMA
          },
          required: ["path", "kind"],
          additionalProperties: false
        }
      }
    },
    required: ["changes"],
    additionalProperties: false
  } as const

export class WorkspaceApplyChangeSetTool implements ToolDefinition {
  readonly name = "workspace_apply_changeset"
  readonly description =
    "Apply text changes with durable undo. Update/delete requires baseSha256 from workspace_read_text or full baseText. Updates accept either unique exact edits:[{oldText,newText}] against the same original version, or full targetText. Create requires targetText. Max materialized file 4 MiB, batch 8 MiB."
  readonly inputSchema = WORKSPACE_CHANGESET_INPUT_SCHEMA
  readonly risk = "mutating" as const
  readonly idempotent = false
  readonly concurrency = "exclusive" as const
  readonly resultMode = "immediate" as const
  readonly annotations = {
    destructiveHint: true,
    openWorldHint: false
  } as const
  readonly runtimeBinding

  private readonly runtime: WorkspaceRuntime
  private readonly scopeId: string
  private readonly maxFiles: number
  private readonly maxBytes: number

  constructor(options: {
    readonly scopeId: string
    readonly runtime: WorkspaceRuntime
    readonly maxFiles?: number
    readonly maxBytes?: number
  }) {
    this.runtime = options.runtime
    this.scopeId = requireWorkspaceToolScopeId(options.scopeId)
    this.maxFiles = options.maxFiles ?? DEFAULT_MAX_CHANGE_FILES
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_CHANGE_BYTES
    if (!Number.isInteger(this.maxFiles) || this.maxFiles <= 0) {
      throw new Error("workspace changeset maxFiles must be a positive integer")
    }
    if (!Number.isInteger(this.maxBytes) || this.maxBytes <= 0) {
      throw new Error("workspace changeset maxBytes must be a positive integer")
    }
    this.runtimeBinding = createToolRuntimeBinding({
      implementationId: "wanex.workspace.tool.apply-changeset",
      implementationRevision: "3",
      configuration: {
        scopeId: this.scopeId,
        workspaceId: options.runtime.workspaceId,
        maxFiles: this.maxFiles,
        maxBytes: this.maxBytes
      }
    })
  }

  presentCall(input: JsonValue) {
    const changeSet = parseChangeSet(input, this.maxFiles, this.maxBytes)
    return changeSetPresentation(
      `Apply ${changeSet.changes.length} workspace ${changeSet.changes.length === 1 ? "change" : "changes"}`,
      changeSet
    )
  }

  presentResult(request: {
    readonly input: JsonValue
    readonly result: ToolExecutionResult
  }) {
    const changeSet = parseChangeSet(
      request.input,
      this.maxFiles,
      this.maxBytes
    )
    return changeSetPresentation(
      request.result.outcome === "succeeded"
        ? "Workspace changes applied"
        : "Workspace changes failed",
      changeSet
    )
  }

  presentFailure(request: {
    readonly input: JsonValue
    readonly reason: "exception" | "cancelled" | "timed_out"
  }) {
    const changeSet = parseChangeSet(
      request.input,
      this.maxFiles,
      this.maxBytes
    )
    return changeSetPresentation(
      request.reason === "timed_out"
        ? "Workspace changes timed out"
        : request.reason === "cancelled"
          ? "Workspace changes stopped"
          : "Workspace changes failed",
      changeSet
    )
  }

  async invoke(invocation: ToolInvocation): Promise<ToolExecutionResult> {
    let changeSet: ChangeSetIntent
    try { changeSet = parseChangeSet(
      invocation.input,
      this.maxFiles,
      this.maxBytes,
      changeSetId(this.scopeId, invocation.idempotencyKey)
    ) } catch (error) {
      if (error instanceof WorkspaceEditInputError) return editFailure(invocation, error)
      throw error
    }
    let applied: Awaited<ReturnType<WorkspaceRuntime["applyChangeSet"]>>
    try {
      applied = await this.runtime.applyChangeSet({
        changeSet,
        principalId: invocation.principalId,
        mutation: {
          sourceKind: "tool",
          sourceId: `${invocation.sessionId}:${invocation.turnId}:${invocation.attemptId}:${invocation.toolCallId}`,
          idempotencyKey: invocation.idempotencyKey,
          ownerId: invocation.principalId
        },
        ...(invocation.signal === undefined ? {} : { signal: invocation.signal })
      })
    } catch (error) {
      if (error instanceof WorkspaceEditInputError) return editFailure(invocation, error)
      if (error instanceof WorkspaceTransactionFailedError) return { outcome: "failed", toolCallId: invocation.toolCallId, content: jsonToolResultContent(transactionFailureContent(error)), diagnostic: workspaceTransactionFailureEvidence(error, error.phase) }
      if (error instanceof WorkspaceTransactionRecoveryRequiredError || error instanceof WorkspaceTransactionCleanupRequiredError) {
        return { outcome: "ambiguous", toolCallId: invocation.toolCallId, message: "Workspace changes require recovery before continuing.", reconciliationRef: error.transactionId }
      }
      return { outcome: "failed", toolCallId: invocation.toolCallId, content: jsonToolResultContent({ code: "workspace_edit_failed", effects: "unknown", message: "Directory editing failed. Review saved changes and recovery status before retrying." }), diagnostic: workspaceTransactionFailureEvidence(error, "planning") }
    }
    return {
      outcome: applied.receipt.status === "conflicted" ? "failed" : "succeeded",
      toolCallId: invocation.toolCallId,
      content: jsonToolResultContent({
        changeSetId: applied.changeSet.id,
        state: applied.changeSet.currentState,
        operationId: applied.operation.id,
        status: applied.receipt.status,
        files: applied.receipt.files.map((file) => ({
          path: file.path,
          kind: file.kind,
          beforeSha256: file.beforeSha256 ?? null,
          afterSha256: file.afterSha256 ?? null
        })),
        conflicts: applied.receipt.conflicts.map((conflict) => ({
          path: conflict.path,
          reason: conflict.reason,
          currentSha256: conflict.currentSha256 ?? null,
          expectedSha256: conflict.expectedSha256 ?? null
        }))
      } satisfies JsonValue)
    }
  }
}

/** Only semantic, settled transaction evidence reaches model-facing content. */
export function transactionFailureContent(error: WorkspaceTransactionFailedError): JsonValue {
  const reason = error.failureCode
  const code = reason === "access_denied" ? "workspace_edit_access_denied"
    : reason === "unsupported_attributes" ? "workspace_edit_unsupported_attributes"
    : reason === "content_conflict" ? "workspace_edit_stale_version"
    : "workspace_edit_save_failed"
  return {
    code, phase: error.phase, transactionId: error.transactionId, effects: "targets_unchanged",
    message: reason === "access_denied" ? "The operating system denied file access. Target files were not changed; temporary artifacts were cleaned up. Check directory access before retrying."
      : reason === "unsupported_attributes" ? "The text editor cannot preserve this file's attributes. Target files were not changed; temporary artifacts were cleaned up."
      : reason === "content_conflict" ? "File state changed before saving. Target files were not changed; read the current version before preparing a new edit."
      : "File saving failed before publication. Target files were not changed; temporary artifacts were cleaned up. See the transaction diagnostics."
  }
}

function changeSetPresentation(
  summary: string,
  changeSet: ChangeSet
) {
  const paths = changeSet.changes
    .slice(0, 3)
    .map((change) => change.path.slice(0, 80))
  const omitted = changeSet.changes.length - paths.length
  const pathSummary = `${paths.join(", ")}${omitted === 0 ? "" : `, +${omitted} more`}`
  return {
    summary,
    action: "edit" as const,
    targets: changeSet.changes.slice(0, 32).map(change => change.path),
    details: [
      { label: "Files", value: String(changeSet.changes.length) },
      { label: "Paths", value: pathSummary }
    ]
  }
}

export function parseChangeSet(
  input: JsonValue,
  maxFiles = DEFAULT_MAX_CHANGE_FILES,
  maxBytes = DEFAULT_MAX_CHANGE_BYTES,
  id = "wcs_workspace_tool_presentation"
): ChangeSetIntent {
  const record = inputRecord(input)
  const rawChanges = record.changes
  if (!Array.isArray(rawChanges) || rawChanges.length === 0) {
    throw new Error("workspace tool changes must be a non-empty array")
  }
  if (rawChanges.length > maxFiles) {
    throw new Error(`workspace changeset exceeds file limit: ${maxFiles}`)
  }
  let bytes = 0
  const changes = rawChanges.map((value): FileChangeIntent => {
    const change = inputRecord(value)
    const path = requiredString(change, "path")
    const kind = requiredString(change, "kind")
    if (kind !== "create" && kind !== "update" && kind !== "delete") {
      throw new Error(`invalid workspace file change kind: ${kind}`)
    }
    const baseText = optionalString(change, "baseText")
    const baseSha256 = optionalString(change, "baseSha256")
    const targetText = optionalString(change, "targetText")
    if (change.edits !== undefined && !Array.isArray(change.edits)) throw new WorkspaceEditInputError("invalid_input", path, "edits must be an array")
    const edits = (change.edits as JsonValue[] | undefined)?.map(value => {
      const edit = inputRecord(value)
      const oldText = requiredString(edit, "oldText")
      const newText = optionalString(edit, "newText")
      if (newText === undefined) throw new WorkspaceEditInputError("invalid_input", path, "newText is required")
      bytes += Buffer.byteLength(oldText, "utf8") + Buffer.byteLength(newText, "utf8")
      return { oldText, newText }
    })
    bytes += Buffer.byteLength(path, "utf8")
    bytes += Buffer.byteLength(baseText ?? "", "utf8")
    bytes += Buffer.byteLength(targetText ?? "", "utf8")
    return {
      path,
      kind,
      ...(baseText === undefined ? {} : { baseText }),
      ...(baseSha256 === undefined ? {} : { baseSha256 }),
      ...(targetText === undefined ? {} : { targetText }),
      ...(edits === undefined ? {} : { edits })
    }
  })
  if (bytes > maxBytes) {
    throw new Error(`workspace changeset exceeds byte limit: ${bytes} > ${maxBytes}`)
  }
  const title = optionalString(record, "title")
  const result = { id, ...(title === undefined ? {} : { title }), changes }
  validateChangeSet(result)
  return result
}

function changeSetId(scopeId: string, idempotencyKey: string): string {
  return `wcs_tool_${createHash("sha256")
    .update(scopeId)
    .update("\0")
    .update(idempotencyKey)
    .digest("hex")
    .slice(0, 32)}`
}

function editFailure(invocation: ToolInvocation, error: WorkspaceEditInputError): ToolExecutionResult {
  return { outcome: "failed", toolCallId: invocation.toolCallId,
    content: jsonToolResultContent({ code: `workspace_edit_${error.code}`, path: error.path, ...(error.editIndex === undefined ? {} : { editIndex: error.editIndex }), effects: "none", message: error.message }), diagnostic: workspaceTransactionFailureEvidence(error, "planning") }
}
