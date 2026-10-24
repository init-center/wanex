export type FileChangeKind = "create" | "update" | "delete"
export type ChangeApplyStatus = "applied" | "already_applied" | "conflicted"

export interface FileChange {
  readonly metadataPolicy?: "platform-v1"
  readonly path: string
  readonly kind: FileChangeKind
  readonly baseText?: string
  readonly baseSha256?: string
  readonly targetText?: string
  readonly baseMode?: number
  readonly baseAttributes?: Readonly<Record<string, string>>
  readonly targetMode?: number
  readonly targetAttributes?: Readonly<Record<string, string>>
}

export interface ChangeSet {
  readonly id: string
  readonly title?: string
  readonly baseRevision?: string
  /** Digest of the original edit intent; materialized plans are immutable. */
  readonly intentSha256?: string
  readonly changes: readonly FileChange[]
}

/** Model-facing intent. Snippets never appear in a stored executable changeset. */
export interface FileChangeIntent extends Omit<FileChange, "metadataPolicy" | "baseMode" | "targetMode" | "baseAttributes" | "targetAttributes"> {
  readonly edits?: readonly { readonly oldText: string; readonly newText: string }[]
}
export interface ChangeSetIntent extends Omit<ChangeSet, "intentSha256" | "changes"> {
  readonly changes: readonly FileChangeIntent[]
}

export interface FileConflict {
  readonly path: string
  readonly reason:
    | "missing_base"
    | "base_hash_mismatch"
    | "already_exists"
    | "missing_file"
    | "file_attributes_changed"
    | "undo_target_changed"
  readonly currentSha256?: string
  readonly expectedSha256?: string
}

export interface AppliedFileChange {
  readonly metadataPolicy?: "platform-v1"
  readonly path: string
  readonly kind: FileChangeKind
  readonly beforeText?: string
  readonly afterText?: string
  readonly beforeSha256?: string
  readonly afterSha256?: string
  readonly beforeMode?: number
  readonly beforeAttributes?: Readonly<Record<string, string>>
  readonly afterMode?: number
  readonly afterAttributes?: Readonly<Record<string, string>>
}

export interface ChangeSetReceipt {
  readonly changeSetId: string
  readonly status: ChangeApplyStatus
  readonly files: readonly AppliedFileChange[]
  readonly conflicts: readonly FileConflict[]
}

export interface WorkspaceReader {
  readText(path: string): Promise<string | null>
  defaultFileMode?(): Promise<number | undefined>
  readMode?(path: string): Promise<number | undefined>
}

export type PlannedFileChange =
  | { readonly file: AppliedFileChange }
  | { readonly conflict: FileConflict }
