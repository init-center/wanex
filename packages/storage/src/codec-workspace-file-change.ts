import {
  type JsonValue,
  type WorkspaceFileChange
} from "@wanex/protocol"

import {
  expectString,
  isRecord,
  withOptionalFields
} from "./codec-common.js"
import { expectWorkspaceFileChangeKind } from "./codec-workspace-file-kind.js"

export function workspaceFileChangeToJson(
  change: WorkspaceFileChange
): JsonValue {
  return {
    path: change.path,
    ...(change.metadataPolicy === undefined ? {} : { metadataPolicy: change.metadataPolicy }),
    ...(change.baseAttributes === undefined ? {} : { baseAttributes: { ...change.baseAttributes } }),
    ...(change.baseMode === undefined ? {} : { baseMode: change.baseMode }),
    ...(change.targetAttributes === undefined ? {} : { targetAttributes: { ...change.targetAttributes } }),
    ...(change.targetMode === undefined ? {} : { targetMode: change.targetMode }),
    kind: change.kind,
    ...(change.baseText === undefined ? {} : { baseText: change.baseText }),
    ...(change.baseSha256 === undefined
      ? {}
      : { baseSha256: change.baseSha256 }),
    ...(change.targetText === undefined ? {} : { targetText: change.targetText })
  }
}

export function workspaceFileChangeFromJson(
  value: JsonValue,
  index: number
): WorkspaceFileChange {
  if (!isRecord(value)) {
    throw new Error(`workspace file change ${index} must be an object`)
  }
  return withOptionalFields(
    {
      path: expectString(value.path, `workspace file change ${index}.path`),
      kind: expectWorkspaceFileChangeKind(
        value.kind,
        `workspace file change ${index}.kind`
      )
    },
    {
      metadataPolicy: optionalMetadataPolicy(value.metadataPolicy),
      baseMode: optionalFileMode(value.baseMode),
      baseAttributes: optionalFileAttributes(value.baseAttributes),
      targetMode: optionalFileMode(value.targetMode),
      targetAttributes: optionalFileAttributes(value.targetAttributes),
      baseText:
        value.baseText === null || value.baseText === undefined
          ? undefined
          : expectString(
              value.baseText,
              `workspace file change ${index}.baseText`
            ),
      baseSha256:
        value.baseSha256 === null || value.baseSha256 === undefined
          ? undefined
          : expectString(
              value.baseSha256,
              `workspace file change ${index}.baseSha256`
            ),
      targetText:
        value.targetText === null || value.targetText === undefined
          ? undefined
          : expectString(
              value.targetText,
              `workspace file change ${index}.targetText`
            )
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
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 0o777) throw new Error("invalid workspace file permission bits")
  return value
}

export function optionalFileAttributes(value: JsonValue | undefined): Readonly<Record<string, string>> | undefined {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value) || Object.entries(value).some(([name, hex]) => name !== "com.apple.macl" || typeof hex !== "string" || hex.length > 8192 || !/^(?:[0-9a-f]{2})*$/u.test(hex))) throw new Error("invalid workspace extended attribute evidence")
  return value as Record<string, string>
}
