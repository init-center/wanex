import { sha256Optional } from "./hash.js"
import { appliedFileRecord, conflictRecord } from "./records.js"
import type { FileChange, PlannedFileChange, WorkspaceReader } from "./types.js"

export async function planFileChange(
  workspace: WorkspaceReader,
  change: FileChange
): Promise<PlannedFileChange> {
  const current = await workspace.readText(change.path)
  const currentMode = await workspace.readMode?.(change.path)
  if (change.baseMode !== undefined && currentMode !== change.baseMode) return { conflict: conflictRecord(change.path, "file_attributes_changed") }
  const currentSha256 = sha256Optional(current)
  const baseText = change.baseText
  const baseSha256 = change.baseSha256 ?? sha256Optional(baseText)
  const targetSha256 = sha256Optional(change.targetText)

  if (change.kind === "create") {
    if (current !== null && change.targetMode !== undefined && currentMode !== change.targetMode) return { conflict: conflictRecord(change.path, "file_attributes_changed") }
    if (current !== null && currentSha256 !== targetSha256) {
      return {
        conflict: conflictRecord(change.path, "already_exists", {
          currentSha256
        })
      }
    }
    return {
      file: appliedFileRecord(
        {
          path: change.path,
          kind: change.kind
        },
        {
          metadataPolicy: change.metadataPolicy,
          beforeAttributes: change.baseAttributes, afterAttributes: change.targetAttributes,
          beforeMode: currentMode, afterMode: current === null ? change.targetMode : currentMode,
          beforeText: current ?? undefined,
          afterText: change.targetText,
          beforeSha256: currentSha256,
          afterSha256: targetSha256
        }
      )
    }
  }

  if (baseSha256 === undefined) {
    return {
      conflict: conflictRecord(change.path, "missing_base", {
        currentSha256, expectedSha256: baseSha256
      })
    }
  }
  const targetText = change.kind === "delete" ? null : (change.targetText ?? "")
  if (current === targetText) {
    return {
      file: appliedFileRecord(
        {
          path: change.path,
          kind: change.kind
        },
        {
          metadataPolicy: change.metadataPolicy,
          beforeAttributes: change.targetAttributes, afterAttributes: change.targetAttributes,
          beforeMode: currentMode, afterMode: currentMode,
          ...(current === null ? {} : { beforeText: current, afterText: current }),
          beforeSha256: currentSha256,
          afterSha256: currentSha256
        }
      )
    }
  }
  if (current === null) {
    return {
      conflict: conflictRecord(change.path, "missing_file", {
        expectedSha256: baseSha256
      })
    }
  }
  if (currentSha256 === baseSha256) {
    return {
      file: appliedFileRecord(
        {
          path: change.path,
          kind: change.kind
        },
        {
          metadataPolicy: change.metadataPolicy,
          beforeAttributes: change.baseAttributes, afterAttributes: change.targetAttributes,
          beforeMode: currentMode, afterMode: change.kind === "delete" ? undefined : change.targetMode ?? currentMode,
          beforeText: current,
          afterText: change.kind === "delete" ? undefined : change.targetText,
          beforeSha256: currentSha256,
          afterSha256: change.kind === "delete" ? undefined : targetSha256
        }
      )
    }
  }
  return {
    conflict: conflictRecord(change.path, "base_hash_mismatch", {
      currentSha256,
      expectedSha256: baseSha256
    })
  }
}
