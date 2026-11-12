import { sha256Text } from "./hash.js"
import { validateChangeSet } from "./validate.js"
import { WorkspaceEditInputError } from "./edit-error.js"
import type { ChangeSet, ChangeSetIntent, FileChange, FileChangeIntent, WorkspaceReader } from "./types.js"

export const MAX_EDIT_FILE_BYTES = 4 * 1024 * 1024
export const MAX_MATERIALIZED_BYTES = 8 * 1024 * 1024

export function editIntentDigest(changeSet: ChangeSetIntent): string {
  return sha256Text(JSON.stringify({
    id: changeSet.id, title: changeSet.title, baseRevision: changeSet.baseRevision,
    changes: changeSet.changes.map(change => ({
      path: change.path, kind: change.kind, baseText: change.baseText,
      baseSha256: change.baseSha256, targetText: change.targetText,
      edits: change.edits?.map(edit => ({ oldText: edit.oldText, newText: edit.newText }))
    }))
  }))
}

/** Resolve snippets once, before publishing a review or entering execution. */
export async function materializeChangeSet(reader: WorkspaceReader, intent: ChangeSetIntent): Promise<ChangeSet> {
  validateChangeSet(intent)
  const changes: FileChange[] = []
  let bytes = 0
  for (const change of intent.changes) {
    let baseText = change.baseText
    let targetText = change.targetText
    if (change.kind !== "create" && (baseText === undefined || change.edits !== undefined)) {
      const current = await reader.readText(change.path)
      if (current === null) throw new WorkspaceEditInputError("missing_file", change.path, "The edit target no longer exists; read again")
      if (sha256Text(current) !== (change.baseSha256 ?? sha256Text(baseText!))) {
        throw new WorkspaceEditInputError("stale_version", change.path, "The submitted baseline does not match this file; read the target file again and use its own sha256")
      }
      baseText = current
    }
    if (change.edits !== undefined) targetText = applyTextEdits(baseText!, change.edits, change.path)
    for (const text of [baseText, targetText]) {
      const size = Buffer.byteLength(text ?? "", "utf8")
      bytes += size
      if (size > MAX_EDIT_FILE_BYTES || bytes > MAX_MATERIALIZED_BYTES) {
        throw new WorkspaceEditInputError("materialized_limit", change.path, "Materialized edit exceeds 4 MiB per file side or 8 MiB per batch")
      }
    }
    const baseMode = await reader.readMode?.(change.path)
    if (baseMode !== undefined && (baseMode & 0o7000) !== 0) throw new WorkspaceEditInputError("unsupported_attributes", change.path, "Editing special permission bits is unsupported")
    const targetMode = change.kind === "delete" ? undefined : baseMode ?? await reader.defaultFileMode?.()
    const { metadataPolicy: _metadataPolicy, edits: _edits, baseMode: _baseMode, targetMode: _targetMode, baseAttributes: _baseAttributes, targetAttributes: _targetAttributes, ...rest } = change as FileChangeIntent & FileChange
    changes.push({ ...rest,
      ...(baseMode === undefined ? {} : { baseMode }),
      ...(targetMode === undefined ? {} : { targetMode }),
      ...(baseText === undefined ? {} : { baseText, baseSha256: sha256Text(baseText) }),
      ...(targetText === undefined ? {} : { targetText })
    })
  }
  return { ...intent, intentSha256: editIntentDigest(intent), changes }
}

export function applyTextEdits(base: string, edits: NonNullable<FileChangeIntent["edits"]>, path: string): string {
  const located = edits.map((edit, editIndex) => {
    const start = base.indexOf(edit.oldText)
    if (start < 0) throw new WorkspaceEditInputError("no_match", path, `Edit ${editIndex + 1}: oldText was not found; read the relevant lines again`, { editIndex })
    if (base.indexOf(edit.oldText, start + 1) >= 0) throw new WorkspaceEditInputError("ambiguous_match", path, `Edit ${editIndex + 1}: oldText matches more than once; include more surrounding context`, { editIndex })
    return { ...edit, start, end: start + edit.oldText.length }
  }).sort((left, right) => left.start - right.start)
  for (let index = 1; index < located.length; index++) {
    if (located[index]!.start < located[index - 1]!.end) throw new WorkspaceEditInputError("overlapping_edits", path, "Edits overlap in the original file; combine them into one edit")
  }
  const parts: string[] = []
  let cursor = 0
  let size = Buffer.byteLength(base, "utf8")
  for (const edit of located) {
    size += Buffer.byteLength(edit.newText, "utf8") - Buffer.byteLength(edit.oldText, "utf8")
    if (size > MAX_EDIT_FILE_BYTES) throw new WorkspaceEditInputError("materialized_limit", path, "Materialized file exceeds 4 MiB")
    parts.push(base.slice(cursor, edit.start), edit.newText)
    cursor = edit.end
  }
  parts.push(base.slice(cursor))
  return parts.join("")
}
