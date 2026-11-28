import type { JsonValue, WorkspaceFileConflict } from "@wanex/protocol"
import { rpcRecord, withOptionalFields } from "./codec-common.js"

const FILE_CONFLICT_REASONS = [
  "file_attributes_changed",
  "missing_base",
  "base_hash_mismatch",
  "already_exists",
  "missing_file",
  "undo_target_changed"
] as const satisfies readonly WorkspaceFileConflict["reason"][]

export function workspaceFileConflictToJson(conflict: WorkspaceFileConflict): JsonValue {
  return {
    path: conflict.path,
    reason: conflict.reason,
    ...(conflict.currentSha256 === undefined ? {} : { currentSha256: conflict.currentSha256 }),
    ...(conflict.expectedSha256 === undefined ? {} : { expectedSha256: conflict.expectedSha256 })
  }
}

export function workspaceFileConflictFromJson(
  value: JsonValue,
  index: number
): WorkspaceFileConflict {
  const r = rpcRecord(value, `workspace file conflict ${index}`)
  return withOptionalFields(
    {
      path: r.str("path"),
      reason: r.oneOf("reason", "workspace file conflict reason", FILE_CONFLICT_REASONS)
    },
    { currentSha256: r.optStr("currentSha256"), expectedSha256: r.optStr("expectedSha256") }
  )
}
