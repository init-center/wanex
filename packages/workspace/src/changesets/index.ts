export const WANEX_WORKSPACE_CHANGESETS = "wanex-workspace-changesets" as const

export { sha256Text } from "./hash.js"
export { planChangeSetApply, planChangeSetUndo } from "./plan.js"
export { WorkspaceFileReader } from "./workspace.js"
export type {
  AppliedFileChange,
  ChangeApplyStatus,
  ChangeSet,
  ChangeSetIntent,
  FileChangeIntent,
  ChangeSetReceipt,
  FileChange,
  FileChangeKind,
  FileConflict,
  WorkspaceReader
} from "./types.js"

export { materializeChangeSet, editIntentDigest } from "./materialize.js"
export { WorkspaceEditInputError } from "./edit-error.js"
