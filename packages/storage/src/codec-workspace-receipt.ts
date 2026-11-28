import type { JsonValue, WorkspaceChangeSetReceipt } from "@wanex/protocol"
import { rpcRecord } from "./codec-common.js"
import {
  workspaceAppliedFileChangeFromJson,
  workspaceAppliedFileChangeToJson
} from "./codec-workspace-applied-file-change.js"
import { expectWorkspaceChangeApplyStatus } from "./codec-workspace-value-enums.js"
import {
  workspaceFileConflictFromJson,
  workspaceFileConflictToJson
} from "./codec-workspace-file-conflict.js"

export function workspaceChangeReceiptToJson(receipt: WorkspaceChangeSetReceipt): JsonValue {
  return {
    changeSetId: receipt.changeSetId,
    status: receipt.status,
    files: receipt.files.map((file) => workspaceAppliedFileChangeToJson(file)),
    conflicts: receipt.conflicts.map((conflict) => workspaceFileConflictToJson(conflict))
  }
}

export function workspaceChangeReceiptFromJson(value: JsonValue): WorkspaceChangeSetReceipt {
  const r = rpcRecord(value, "workspace change receipt")
  return {
    changeSetId: r.str("changeSetId"),
    status: expectWorkspaceChangeApplyStatus(r.raw.status, "workspace change receipt.status"),
    files: r.arr("files", workspaceAppliedFileChangeFromJson),
    conflicts: r.arr("conflicts", workspaceFileConflictFromJson)
  }
}
