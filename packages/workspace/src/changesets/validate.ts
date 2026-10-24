import { normalizeWorkspaceRelativePath } from "../path-policy.js"
import { sha256Text } from "./hash.js"
import { WorkspaceEditInputError } from "./edit-error.js"
import type { ChangeSetIntent } from "./types.js"

export function validateChangeSet(changeSet: ChangeSetIntent): void {
  if (changeSet.id.length === 0) {
    throw new Error("changeset id must not be empty")
  }
  if (changeSet.changes.length === 0) {
    throw new Error("changeset must include at least one file change")
  }
  const paths = new Set<string>()
  for (const change of changeSet.changes) {
    for (const text of [change.baseText, change.targetText, ...(change.edits ?? []).flatMap(edit => [edit.oldText, edit.newText])]) {
      if (text !== undefined && (text.includes("\0") || Buffer.from(text, "utf8").toString("utf8") !== text)) throw new WorkspaceEditInputError("invalid_input", change.path, "Text must be valid Unicode without NUL bytes")
    }
    try {
      if (normalizeWorkspaceRelativePath(change.path) !== change.path) throw new Error("noncanonical path")
    } catch {
      throw new WorkspaceEditInputError("invalid_input", change.path, "workspace path escapes root or is not normalized")
    }
    if (change.path.length === 0) {
      throw new Error("file change path must not be empty")
    }
    if (paths.has(change.path)) {
      throw new Error(`changeset contains duplicate path: ${change.path}`)
    }
    paths.add(change.path)
    if (change.baseSha256 !== undefined && !/^[a-f0-9]{64}$/u.test(change.baseSha256)) {
      throw new WorkspaceEditInputError("invalid_input", change.path, "baseSha256 must be a lowercase SHA-256 digest")
    }
    if (change.baseText !== undefined && change.baseSha256 !== undefined && sha256Text(change.baseText) !== change.baseSha256) {
      throw new WorkspaceEditInputError("invalid_input", change.path, "baseText does not match baseSha256: baseText must be the unchanged original, never the edited text. Prefer omitting baseText and passing the hash from workspace_read_text with edits or targetText.")
    }
    if (change.kind !== "create" && change.baseText === undefined && change.baseSha256 === undefined) {
      throw new WorkspaceEditInputError("missing_basis", change.path, "Supply baseSha256 from workspace_read_text (or complete baseText)")
    }
    if (change.edits !== undefined) {
      if (change.kind !== "update" || change.targetText !== undefined || change.edits.length === 0 || change.edits.length > 128 || change.edits.some(edit => !edit.oldText.length)) {
        throw new WorkspaceEditInputError("invalid_input", change.path, "edits requires update, 1–128 nonempty oldText snippets, and no targetText")
      }
    }
    if (change.kind === "delete" && change.targetText !== undefined) {
      throw new WorkspaceEditInputError("invalid_input", change.path, "delete must not supply targetText")
    }
    if (change.kind !== "delete" && change.targetText === undefined && change.edits === undefined) {
      throw new Error(`file change targetText is required: ${change.path}`)
    }
  }
}
