import type { JsonValue, WorkspaceChangeSetRecord } from "@wanex/protocol"
import { expectString, rpcRecord, withOptionalFields } from "./codec-common.js"
import {
  workspaceFileChangeFromJson,
  workspaceFileChangeToJson
} from "./codec-workspace-file-change.js"

export function workspaceChangeSetToJson(
  changeSet: WorkspaceChangeSetRecord["changeSet"]
): JsonValue {
  return {
    id: changeSet.id,
    ...(changeSet.intentSha256 === undefined ? {} : { intentSha256: changeSet.intentSha256 }),
    ...(changeSet.title === undefined ? {} : { title: changeSet.title }),
    ...(changeSet.baseRevision === undefined ? {} : { baseRevision: changeSet.baseRevision }),
    changes: changeSet.changes.map((change) => workspaceFileChangeToJson(change))
  }
}

export function workspaceChangeSetFromJson(
  value: JsonValue
): WorkspaceChangeSetRecord["changeSet"] {
  const r = rpcRecord(value, "workspace changeset payload")
  return withOptionalFields(
    { id: r.str("id"), changes: r.arr("changes", workspaceFileChangeFromJson) },
    {
      intentSha256:
        r.raw.intentSha256 === undefined
          ? undefined
          : expectString(r.raw.intentSha256, "workspace changeset intentSha256"),
      title: r.optStr("title"),
      baseRevision: r.optStr("baseRevision")
    }
  )
}
