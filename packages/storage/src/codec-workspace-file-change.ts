import type { JsonValue, WorkspaceFileChange } from "@wanex/protocol"
import { isRecord, rpcRecord, withOptionalFields } from "./codec-common.js"
import { expectWorkspaceFileChangeKind } from "./codec-workspace-file-kind.js"

export function workspaceFileChangeToJson(change: WorkspaceFileChange): JsonValue {
  return {
    path: change.path,
    ...(change.metadataPolicy === undefined ? {} : { metadataPolicy: change.metadataPolicy }),
    ...(change.baseAttributes === undefined ? {} : { baseAttributes: { ...change.baseAttributes } }),
    ...(change.baseMode === undefined ? {} : { baseMode: change.baseMode }),
    ...(change.targetAttributes === undefined ? {} : { targetAttributes: { ...change.targetAttributes } }),
    ...(change.targetMode === undefined ? {} : { targetMode: change.targetMode }),
    kind: change.kind,
    ...(change.baseText === undefined ? {} : { baseText: change.baseText }),
    ...(change.baseSha256 === undefined ? {} : { baseSha256: change.baseSha256 }),
    ...(change.targetText === undefined ? {} : { targetText: change.targetText })
  }
}

export function workspaceFileChangeFromJson(
  value: JsonValue,
  index: number
): WorkspaceFileChange {
  const prefix = `workspace file change ${index}`
  const r = rpcRecord(value, prefix)
  return withOptionalFields(
    { path: r.str("path"), kind: expectWorkspaceFileChangeKind(r.raw.kind, `${prefix}.kind`) },
    {
      metadataPolicy: optionalMetadataPolicy(r.raw.metadataPolicy),
      baseMode: optionalFileMode(r.raw.baseMode),
      baseAttributes: optionalFileAttributes(r.raw.baseAttributes),
      targetMode: optionalFileMode(r.raw.targetMode),
      targetAttributes: optionalFileAttributes(r.raw.targetAttributes),
      baseText: r.optStr("baseText"),
      baseSha256: r.optStr("baseSha256"),
      targetText: r.optStr("targetText")
    }
  )
}

export function optionalMetadataPolicy(value: JsonValue | undefined): "platform-v1" | undefined {
  if (value === undefined) return undefined
  if (value !== "platform-v1") throw new Error("invalid workspace metadata policy")
  return value
}

export function optionalFileMode(value: JsonValue | undefined): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 0o777) {
    throw new Error("invalid workspace file permission bits")
  }
  return value
}

export function optionalFileAttributes(
  value: JsonValue | undefined
): Readonly<Record<string, string>> | undefined {
  if (value === undefined || value === null) return undefined
  if (
    !isRecord(value) ||
    Object.entries(value).some(
      ([name, hex]) =>
        name !== "com.apple.macl" ||
        typeof hex !== "string" ||
        hex.length > 8192 ||
        !/^(?:[0-9a-f]{2})*$/u.test(hex)
    )
  ) {
    throw new Error("invalid workspace extended attribute evidence")
  }
  return value as Record<string, string>
}
