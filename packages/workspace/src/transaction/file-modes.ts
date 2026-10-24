import type { WorkspaceStore } from "@wanex/storage/workspace"
import type { WorkspaceChangeTransactionSnapshot } from "@wanex/protocol"
import { transactionFilePlans } from "./artifacts.js"
import type { WorkspaceExecutionFilePlan } from "./types.js"

/** Reconstruct execution attributes from the same immutable owner as the original plan. */
export async function recoverFileModes(storage: WorkspaceStore, snapshot: WorkspaceChangeTransactionSnapshot): Promise<readonly WorkspaceExecutionFilePlan[]> {
  const transaction = snapshot.transaction
  const modes = new Map<string, { metadataPolicy?: "platform-v1"; beforeMode?: number; afterMode?: number; beforeAttributes?: Readonly<Record<string, string>>; afterAttributes?: Readonly<Record<string, string>> }>()
  if (transaction.operation === "undo") {
    const source = (await storage.listWorkspaceChangeOperations({ changeSetId: transaction.changeSetId }))
      .find(operation => operation.id === transaction.undoSourceOperationId)
    if (source === undefined) throw new Error("workspace recovery lost undo attribute evidence")
    for (const file of source.receipt.files) modes.set(file.path, {
      ...(file.metadataPolicy === undefined ? {} : { metadataPolicy: file.metadataPolicy }),
      ...(file.afterAttributes === undefined ? {} : { beforeAttributes: file.afterAttributes }),
      ...(file.beforeAttributes === undefined ? {} : { afterAttributes: file.beforeAttributes }),
      ...(file.afterMode === undefined ? {} : { beforeMode: file.afterMode }),
      ...(file.beforeMode === undefined ? {} : { afterMode: file.beforeMode })
    })
  } else {
    const source = await storage.getWorkspaceChangeSet({ changeSetId: transaction.changeSetId })
    if (source === null) throw new Error("workspace recovery lost file attribute evidence")
    for (const file of source.changeSet.changes) modes.set(file.path, {
      ...(file.metadataPolicy === undefined ? {} : { metadataPolicy: file.metadataPolicy }),
      ...(file.baseAttributes === undefined ? {} : { beforeAttributes: file.baseAttributes }),
      ...(file.targetAttributes === undefined ? {} : { afterAttributes: file.targetAttributes }),
      ...(file.baseMode === undefined ? {} : { beforeMode: file.baseMode }),
      ...(file.targetMode === undefined ? {} : { afterMode: file.targetMode })
    })
  }
  return transactionFilePlans(snapshot.files).map(file => {
    if (!modes.has(file.path)) throw new Error("workspace recovery lost file attribute identity")
    return { ...file, ...modes.get(file.path) }
  })
}
