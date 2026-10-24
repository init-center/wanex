import { WorkspaceEditInputError } from "./changesets/edit-error.js"
import { randomUUID } from "node:crypto"
import { captureChangeSetAttributes } from "./transaction/file-attributes.js"
import {
  WorkspaceFileReader,
  materializeChangeSet,
  editIntentDigest,
  planChangeSetApply,
  planChangeSetUndo
} from "./changesets/index.js"
import type { PrincipalId, WorkspaceChangeSetRecord } from "@wanex/protocol"
import type { WorkspaceStore } from "@wanex/storage/workspace"
import { latestApplicableApplyOperation } from "./history.js"
import {
  DEFAULT_WORKSPACE_TRANSACTION_LEASE_MS,
  WorkspaceChangeTransactionRuntime
} from "./transaction/runtime.js"
import type {
  ApplyWorkspaceChangeSetRequest,
  ApplyWorkspaceChangeSetResult,
  ListWorkspaceRuntimeChangeSetsRequest,
  UndoWorkspaceChangeSetRequest,
  UndoWorkspaceChangeSetResult,
  ReapplyWorkspaceChangeSetRequest,
  ReapplyWorkspaceChangeSetResult,
  WorkspaceRuntimeOptions,
  WorkspaceChangeSetHistory
} from "./types.js"

export const WANEX_WORKSPACE = "wanex-workspace" as const

const DEFAULT_WORKSPACE_ID = "local"
const DEFAULT_PRINCIPAL_ID = "workspace"

export class WorkspaceRuntime {
  readonly workspaceId: string
  readonly transactionLeaseMs: number

  private readonly storage: WorkspaceStore
  private readonly reader: WorkspaceFileReader
  private readonly principalId: PrincipalId
  private readonly options: WorkspaceRuntimeOptions
  private readonly transactions: WorkspaceChangeTransactionRuntime

  constructor(options: WorkspaceRuntimeOptions) {
    this.options = options
    this.storage = options.storage
    this.workspaceId = options.workspaceId ?? DEFAULT_WORKSPACE_ID
    this.transactionLeaseMs =
      options.transactionLeaseMs ?? DEFAULT_WORKSPACE_TRANSACTION_LEASE_MS
    this.principalId = options.principalId ?? DEFAULT_PRINCIPAL_ID
    this.reader = new WorkspaceFileReader(
      options.rootDir,
      options.executionScope.fileSystem
    )
    this.transactions = new WorkspaceChangeTransactionRuntime({
      storage: options.storage,
      rootDir: options.rootDir,
      serviceBin: options.serviceBin,
      executionScope: options.executionScope,
      leaseMs: this.transactionLeaseMs
    })
  }

  async recoverPendingTransactions(
    workspaceId: string = this.workspaceId
  ): Promise<void> {
    await this.transactions.recoverPending(workspaceId)
  }

  async prepareChangeSet(
    request: Pick<ApplyWorkspaceChangeSetRequest, "changeSet" | "workspaceId" | "principalId">
  ): Promise<WorkspaceChangeSetRecord> {
    const workspaceId = request.workspaceId ?? this.workspaceId
    const principalId = request.principalId ?? this.principalId
    const existing = await this.storage.getWorkspaceChangeSet({ changeSetId: request.changeSet.id })
    if (existing !== null) {
      const frozenInput = "intentSha256" in request.changeSet || request.changeSet.changes.some(change => "metadataPolicy" in change || "baseMode" in change || "targetMode" in change || "baseAttributes" in change || "targetAttributes" in change)
      if (existing.workspaceId !== workspaceId || existing.principalId !== principalId ||
          ((frozenInput || (existing.changeSet.intentSha256 ?? editIntentDigest(existing.changeSet)) !== editIntentDigest(request.changeSet)) &&
           frozenDigest(existing.changeSet) !== frozenDigest(request.changeSet))) {
        throw new Error("workspace changeset id already exists with different content")
      }
      return existing
    }
    const changeSet = await captureChangeSetAttributes({
      ...this.options,
      transactionId: `wtx_attributes_${randomUUID()}`,
      changeSet: await materializeChangeSet(this.reader, request.changeSet)
    })
    return await this.storage.putWorkspaceChangeSet({ workspaceId, principalId, changeSet })
  }

  async applyChangeSet(
    request: ApplyWorkspaceChangeSetRequest
  ): Promise<ApplyWorkspaceChangeSetResult> {
    const changeSet = await this.prepareChangeSet(request)
    const executed = await this.transactions.execute({
      workspaceId: changeSet.workspaceId,
      changeSetId: changeSet.id,
      operation: "apply",
      mutation: request.mutation,
      plan: async () => await planChangeSetApply(this.reader, changeSet.changeSet),
      ...(request.signal === undefined ? {} : { signal: request.signal })
    })
    const latest =
      (await this.storage.getWorkspaceChangeSet({ changeSetId: changeSet.id })) ??
      changeSet
    return {
      changeSet: latest,
      operation: executed.operation,
      receipt: executed.receipt,
      transaction: executed.finalization
    }
  }

  async undoChangeSet(
    request: UndoWorkspaceChangeSetRequest
  ): Promise<UndoWorkspaceChangeSetResult> {
    const changeSet = await this.storage.getWorkspaceChangeSet({
      changeSetId: request.changeSetId
    })
    if (changeSet === null) {
      throw new Error(`workspace changeset does not exist: ${request.changeSetId}`)
    }
    const operations = await this.storage.listWorkspaceChangeOperations({
      changeSetId: request.changeSetId
    })
    const applyOperation = latestApplicableApplyOperation(operations)
    if (applyOperation === undefined) {
      throw new Error(
        `workspace changeset has no applied receipt to undo: ${request.changeSetId}`
      )
    }
    for (const file of applyOperation.receipt.files) {
      if (file.beforeText !== undefined && file.afterText === undefined && file.beforeAttributes === undefined) {
        throw new WorkspaceEditInputError("unsupported_attributes", file.path, "This historical deletion did not capture extended attributes; automatic restoration cannot preserve them")
      }
    }
    const executed = await this.transactions.execute({
      workspaceId: changeSet.workspaceId,
      changeSetId: request.changeSetId,
      operation: "undo",
      undoSourceOperationId: applyOperation.id,
      mutation: request.mutation,
      plan: async () => await planChangeSetUndo(this.reader, applyOperation.receipt),
      ...(request.signal === undefined ? {} : { signal: request.signal })
    })
    const latest =
      (await this.storage.getWorkspaceChangeSet({
        changeSetId: request.changeSetId
      })) ?? changeSet
    return {
      changeSet: latest,
      operation: executed.operation,
      receipt: executed.receipt,
      transaction: executed.finalization
    }
  }

  async reapplyChangeSet(
    request: ReapplyWorkspaceChangeSetRequest
  ): Promise<ReapplyWorkspaceChangeSetResult> {
    const changeSet = await this.storage.getWorkspaceChangeSet({
      changeSetId: request.changeSetId
    })
    if (changeSet === null) {
      throw new Error(`workspace changeset does not exist: ${request.changeSetId}`)
    }
    return await this.applyChangeSet({
      changeSet: changeSet.changeSet,
      workspaceId: changeSet.workspaceId,
      principalId: changeSet.principalId,
      mutation: request.mutation,
      ...(request.signal === undefined ? {} : { signal: request.signal })
    })
  }

  async getHistory(changeSetId: string): Promise<WorkspaceChangeSetHistory | null> {
    const changeSet = await this.storage.getWorkspaceChangeSet({ changeSetId })
    if (changeSet === null) {
      return null
    }
    const operations = await this.storage.listWorkspaceChangeOperations({
      changeSetId
    })
    return { changeSet, operations }
  }

  async listChangeSets(
    request: ListWorkspaceRuntimeChangeSetsRequest = {}
  ): Promise<WorkspaceChangeSetRecord[]> {
    return await this.storage.listWorkspaceChangeSets({
      workspaceId: request.workspaceId ?? this.workspaceId,
      ...(request.state === undefined ? {} : { state: request.state }),
      ...(request.limit === undefined ? {} : { limit: request.limit })
    })
  }
}

function frozenDigest(changeSet: ApplyWorkspaceChangeSetRequest["changeSet"]): string {
  return JSON.stringify({
    content: editIntentDigest(changeSet),
    intent: "intentSha256" in changeSet ? changeSet.intentSha256 : undefined,
    modes: changeSet.changes.map(change => ({
      metadataPolicy: "metadataPolicy" in change ? change.metadataPolicy : undefined,
      before: "baseMode" in change ? change.baseMode : undefined,
      after: "targetMode" in change ? change.targetMode : undefined,
      beforeAttributes: "baseAttributes" in change ? change.baseAttributes : undefined,
      afterAttributes: "targetAttributes" in change ? change.targetAttributes : undefined
    }))
  })
}
