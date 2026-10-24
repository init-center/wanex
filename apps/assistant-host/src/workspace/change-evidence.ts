import type { WorkspaceChangeSetRecord, WorkspaceChangeSetReceipt, WorkspaceChangeOperationRecord } from "@wanex/protocol"

/** Native preservation evidence is not part of model-facing text change history. */
export function modelChangeSet(record: WorkspaceChangeSetRecord) {
  return { ...record, changeSet: { ...record.changeSet, changes: record.changeSet.changes.map(({ metadataPolicy: _policy, baseAttributes: _base, targetAttributes: _target, ...change }) => change) } }
}
export function modelChangeReceipt(receipt: WorkspaceChangeSetReceipt) {
  return { ...receipt, files: receipt.files.map(({ metadataPolicy: _policy, beforeAttributes: _before, afterAttributes: _after, ...file }) => file) }
}
export function modelChangeOperation(operation: WorkspaceChangeOperationRecord) {
  return { ...operation, receipt: modelChangeReceipt(operation.receipt) }
}
