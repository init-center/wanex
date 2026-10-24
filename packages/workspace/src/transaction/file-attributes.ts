import { inspectWorkspaceFiles } from "./process-executor.js"
import type { WorkspaceTransactionOptions } from "./types.js"
import { WorkspaceEditInputError } from "../changesets/edit-error.js"
import { sha256Text } from "../changesets/hash.js"
import type { ChangeSet } from "../changesets/types.js"

/** Validate native preservation support; OS access records are not document versions. */
export async function captureChangeSetAttributes(options: WorkspaceTransactionOptions & { readonly changeSet: ChangeSet }): Promise<ChangeSet> {
  try {
    const observations = await inspectWorkspaceFiles(options, options.changeSet.changes.map((change, ordinal) => ({
      ordinal, path: change.path, metadataPolicy: "platform-v1",
      beforeSha256: change.baseSha256 ?? sha256Text(change.targetText ?? "")
    })))
    if (observations.length !== options.changeSet.changes.length || observations.some((item, index) => item.ordinal !== index)) throw new Error("workspace attribute inspection identity mismatch")
    return { ...options.changeSet, changes: options.changeSet.changes.map((change, index) => {
      const attributes = observations[index]!.attributes
      return { ...change, metadataPolicy: "platform-v1", baseAttributes: attributes, targetAttributes: change.kind === "delete" ? {} : attributes }
    }) }
  } catch (error) {
    if (error instanceof Error && /workspace text editing does not support|attribute preservation is unsupported/.test(error.message)) {
      throw new WorkspaceEditInputError("unsupported_attributes", "", "The text editor cannot preserve this file's attributes. No file content was changed. Supplying baseText will not resolve this; do not bypass preservation with a command-line write.", { cause: error })
    }
    throw error
  }
}
