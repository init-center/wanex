import type { JsonValue, WorkspaceAppliedFileChange } from "@wanex/protocol"
import { rpcRecord, withOptionalFields } from "./codec-common.js"
import {
  optionalFileAttributes,
  optionalFileMode,
  optionalMetadataPolicy
} from "./codec-workspace-file-change.js"
import { expectWorkspaceFileChangeKind } from "./codec-workspace-file-kind.js"

export function workspaceAppliedFileChangeToJson(file: WorkspaceAppliedFileChange): JsonValue {
  return {
    path: file.path,
    ...(file.metadataPolicy === undefined ? {} : { metadataPolicy: file.metadataPolicy }),
    ...(file.beforeAttributes === undefined ? {} : { beforeAttributes: { ...file.beforeAttributes } }),
    ...(file.beforeMode === undefined ? {} : { beforeMode: file.beforeMode }),
    ...(file.afterAttributes === undefined ? {} : { afterAttributes: { ...file.afterAttributes } }),
    ...(file.afterMode === undefined ? {} : { afterMode: file.afterMode }),
    kind: file.kind,
    ...(file.beforeText === undefined ? {} : { beforeText: file.beforeText }),
    ...(file.afterText === undefined ? {} : { afterText: file.afterText }),
    ...(file.beforeSha256 === undefined ? {} : { beforeSha256: file.beforeSha256 }),
    ...(file.afterSha256 === undefined ? {} : { afterSha256: file.afterSha256 })
  }
}

export function workspaceAppliedFileChangeFromJson(
  value: JsonValue,
  index: number
): WorkspaceAppliedFileChange {
  const prefix = `workspace applied file change ${index}`
  const r = rpcRecord(value, prefix)
  return withOptionalFields(
    { path: r.str("path"), kind: expectWorkspaceFileChangeKind(r.raw.kind, `${prefix}.kind`) },
    {
      metadataPolicy: optionalMetadataPolicy(r.raw.metadataPolicy),
      beforeAttributes: optionalFileAttributes(r.raw.beforeAttributes),
      beforeMode: optionalFileMode(r.raw.beforeMode),
      afterAttributes: optionalFileAttributes(r.raw.afterAttributes),
      afterMode: optionalFileMode(r.raw.afterMode),
      beforeText: r.optStr("beforeText"),
      afterText: r.optStr("afterText"),
      beforeSha256: r.optStr("beforeSha256"),
      afterSha256: r.optStr("afterSha256")
    }
  )
}
