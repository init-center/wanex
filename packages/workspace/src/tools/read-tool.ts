import { createHash } from "node:crypto"
import type { ExecutionFileSystem } from "@wanex/runtime/execution"
import type { JsonValue } from "@wanex/protocol"
import type {
  ToolDefinition,
  ToolExecutionResult,
  ToolInvocation
} from "@wanex/runtime/tools"
import { createToolRuntimeBinding, jsonToolResultContent } from "@wanex/runtime/tools"
import { WorkspacePathResolver } from "../path-policy.js"
import { inputRecord, optionalPositiveInteger, requiredString } from "./input.js"
import { requireWorkspaceToolScopeId } from "./scope.js"

const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024
const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024

export class WorkspaceReadTextTool implements ToolDefinition {
  readonly name = "workspace_read_text"
  readonly description = "Read bounded UTF-8 text and its full-file SHA-256. Use startLine/lineCount to select lines, or copy the returned nextCursor unchanged to continue a truncated read."
  readonly inputSchema = {
    type: "object",
    properties: {
      path: { type: "string", minLength: 1, maxLength: 4_096 },
      cursor: { type: "string", minLength: 1, maxLength: 512, description: "Copy nextCursor from the previous read unchanged. Cannot accompany startLine. Bound to this path and file version." },
      startLine: { type: "integer", minimum: 1, description: "First line to read (1-based). Prefer this for reading a section." },
      lineCount: { type: "integer", minimum: 1 }
    },
    required: ["path"],
    additionalProperties: false
  } as const
  readonly risk = "read_only" as const
  readonly idempotent = true
  readonly concurrency = "parallel_safe" as const
  readonly resultMode = "immediate" as const
  readonly annotations = {
    readOnlyHint: true,
    idempotentHint: true
  } as const
  readonly runtimeBinding

  private readonly paths: WorkspacePathResolver
  private readonly fileSystem: ExecutionFileSystem
  private readonly maxFileBytes: number
  private readonly maxOutputBytes: number

  constructor(options: {
    readonly scopeId: string
    readonly rootDir: string
    readonly fileSystem: ExecutionFileSystem
    readonly maxFileBytes?: number
    readonly maxOutputBytes?: number
  }) {
    this.fileSystem = options.fileSystem
    this.paths = new WorkspacePathResolver(options.rootDir, options.fileSystem)
    this.maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
    this.maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
    validateReadLimits(this.maxFileBytes, this.maxOutputBytes)
    this.runtimeBinding = createToolRuntimeBinding({
      implementationId: "wanex.workspace.tool.read-text",
      implementationRevision: "3",
      configuration: {
        scopeId: requireWorkspaceToolScopeId(options.scopeId),
        maxFileBytes: this.maxFileBytes,
        maxOutputBytes: this.maxOutputBytes
      }
    })
  }

  presentCall(input: JsonValue) {
    const path = requiredString(inputRecord(input), "path")
    return {
      summary: "Read workspace file",
      action: "read" as const,
      targets: [path],
      details: [{ label: "Path", value: path }]
    }
  }

  presentResult(request: {
    readonly input: JsonValue
    readonly result: ToolExecutionResult
  }) {
    const path = requiredString(inputRecord(request.input), "path")
    return {
      summary: request.result.outcome === "succeeded"
        ? "Workspace file read"
        : "Workspace file read failed",
      details: [{ label: "Path", value: path }]
    }
  }

  presentFailure(request: {
    readonly input: JsonValue
    readonly reason: "exception" | "cancelled" | "timed_out"
  }) {
    const path = requiredString(inputRecord(request.input), "path")
    return {
      summary: request.reason === "timed_out"
        ? "Workspace read timed out"
        : request.reason === "cancelled"
          ? "Workspace read stopped"
          : "Workspace file read failed",
      details: [{ label: "Path", value: path }]
    }
  }

  async invoke(invocation: ToolInvocation): Promise<ToolExecutionResult> {
    const input = inputRecord(invocation.input)
    const path = requiredString(input, "path")
    try {
      if (input.offsetBytes !== undefined) throw new ReadTextInputError("workspace_read_invalid_range", "Use startLine/lineCount, or the returned nextCursor. Byte offsets are not accepted.")
      if (input.cursor !== undefined && (typeof input.cursor !== "string" || input.startLine !== undefined)) throw new ReadTextInputError("workspace_read_invalid_range", "cursor must be copied from nextCursor and cannot accompany startLine")
      const result = await readBoundedText(
        this.fileSystem,
        await this.paths.resolveRead(path),
        this.maxFileBytes,
        this.maxOutputBytes,
        optionalPositiveInteger(input, "startLine") ?? 1,
        optionalPositiveInteger(input, "lineCount"),
        input.cursor as string | undefined
      )
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: jsonToolResultContent({
          path,
          ...result
        } satisfies JsonValue)
      }
    } catch (error) {
      if (!(error instanceof ReadTextInputError)) throw error
      return { outcome: "failed", toolCallId: invocation.toolCallId, content: jsonToolResultContent({ code: error.code, message: error.message, effects: "none" }) }
    }
  }
}

class ReadTextInputError extends Error {
  constructor(readonly code: "workspace_read_invalid_range" | "workspace_read_invalid_utf8" | "workspace_read_version_changed", message: string) { super(message) }
}

async function readBoundedText(
  fileSystem: ExecutionFileSystem,
  path: string,
  maxFileBytes: number,
  maxOutputBytes: number,
  startLine: number,
  lineCount: number | undefined,
  cursor: string | undefined
) {
  const before = await fileSystem.metadata(path)
  if (before === null || before.kind !== "file") throw new Error("workspace read target is not a file")
  if (before.size > maxFileBytes) throw new Error(`workspace read file exceeds limit: ${before.size} > ${maxFileBytes}`)
  const bytes = await fileSystem.read(path)
  const after = await fileSystem.metadata(path)
  if (bytes.byteLength > maxFileBytes) throw new Error("workspace read file exceeds limit")
  if (after === null || before.device !== after.device || before.inode !== after.inode ||
      before.size !== after.size || before.modifiedAt !== after.modifiedAt || bytes.byteLength !== after.size) {
    throw new Error("workspace read file changed during read; read again")
  }
  if (bytes.includes(0)) throw new ReadTextInputError("workspace_read_invalid_utf8", "This file is not UTF-8 text; use the tool appropriate for its format")
  try { new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) }
  catch { throw new ReadTextInputError("workspace_read_invalid_utf8", "This file is not UTF-8 text; use the tool appropriate for its format") }
  // Single pass over raw UTF-8 bytes: LF (0x0A) cannot appear inside a multi-byte UTF-8 sequence.
  const lineStarts: number[] = bytes.length > 0 ? [0] : []
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x0a && i + 1 < bytes.length) lineStarts.push(i + 1)
  }
  const totalLines = lineStarts.length
  if (startLine > Math.max(1, totalLines)) throw new ReadTextInputError("workspace_read_invalid_range", "startLine exceeds the file line count; read from line 1 to obtain totalLines")
  const version = createHash("sha256").update(bytes).digest("hex")
  const offsetBytes = cursor === undefined ? undefined : readCursor(cursor, path, version)
  const startOffset = offsetBytes ?? (startLine <= totalLines ? lineStarts[startLine - 1]! : bytes.length)
  if (startOffset > bytes.length || (startOffset < bytes.length && (bytes[startOffset]! & 0xc0) === 0x80)) throw new ReadTextInputError("workspace_read_invalid_range", "The continuation is not valid for this file; start a new read using startLine/lineCount.")
  if (offsetBytes !== undefined) {
    let linesBefore = 0
    for (let i = 0; i < startOffset; i += 1) {
      if (bytes[i] === 0x0a) linesBefore += 1
    }
    startLine = 1 + linesBefore
  }
  let selectedEnd = bytes.length
  if (lineCount !== undefined) {
    if (lineCount === 0) {
      selectedEnd = startOffset
    } else {
      let seen = 0
      for (let i = startOffset; i < bytes.length; i += 1) {
        if (bytes[i] === 0x0a) {
          seen += 1
          if (seen === lineCount) {
            selectedEnd = i + 1
            break
          }
        }
      }
    }
  }
  const selectedLength = selectedEnd - startOffset
  let retainedBytes = Math.min(selectedLength, maxOutputBytes)
  // Back up to a code point boundary, never manufacture replacement characters.
  while (retainedBytes < selectedLength && retainedBytes > 0 && (bytes[startOffset + retainedBytes]! & 0xc0) === 0x80) retainedBytes--
  if (retainedBytes === 0 && selectedLength > 0) throw new Error("workspace output limit is too small for the next UTF-8 character")
  const retainedSlice = bytes.subarray(startOffset, startOffset + retainedBytes)
  const retained = Buffer.from(retainedSlice.buffer, retainedSlice.byteOffset, retainedSlice.byteLength).toString("utf8")
  let retainedLines = 0
  if (retainedBytes > 0) {
    retainedLines = 1
    for (let i = 0; i < retainedBytes - 1; i += 1) {
      if (retainedSlice[i] === 0x0a) retainedLines += 1
    }
  }
  const endLine = startLine - 1 + retainedLines
  const partialLine = retainedBytes < selectedLength && (retainedBytes === 0 || retainedSlice[retainedBytes - 1] !== 0x0a)
  return {
    text: retained,
    nextCursor: startOffset + retainedBytes < bytes.length ? makeCursor(path, version, startOffset + retainedBytes) : null,
    totalBytes: bytes.byteLength,
    retainedBytes,
    truncated: startOffset > 0 || retainedBytes < selectedLength || endLine < totalLines,
    sha256: version,
    startLine,
    endLine,
    totalLines,
    partialLine,
    nextStartLine: partialLine ? null : endLine < totalLines ? endLine + 1 : null
  }
}

function validateReadLimits(maxFileBytes: number, maxOutputBytes: number): void {
  if (!Number.isInteger(maxFileBytes) || maxFileBytes <= 0) {
    throw new Error("workspace read maxFileBytes must be a positive integer")
  }
  if (
    !Number.isInteger(maxOutputBytes) ||
    maxOutputBytes <= 0 ||
    maxOutputBytes > maxFileBytes
  ) {
    throw new Error(
      "workspace read maxOutputBytes must be positive and no greater than maxFileBytes"
    )
  }
}

// A cursor is a bounded location/version hint, never authorization. Every read
// still resolves its path through the current execution scope before using it.
function makeCursor(path: string, version: string, offset: number): string {
  return Buffer.from(JSON.stringify({ v: 1, file: createHash("sha256").update(path).digest("hex"), version, offset })).toString("base64url")
}
function readCursor(cursor: string, path: string, version: string): number {
  if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/u.test(cursor)) throw new ReadTextInputError("workspace_read_invalid_range", "Invalid cursor; copy nextCursor unchanged or read by line number")
  let value: unknown
  try { value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) }
  catch { throw new ReadTextInputError("workspace_read_invalid_range", "Invalid cursor; copy nextCursor unchanged or read by line number") }
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new ReadTextInputError("workspace_read_invalid_range", "Invalid continuation cursor")
  const data = value as Record<string, unknown>
  if (data.v !== 1 || data.file !== createHash("sha256").update(path).digest("hex") || typeof data.version !== "string" || !/^[a-f0-9]{64}$/u.test(data.version) || !Number.isSafeInteger(data.offset) || (data.offset as number) <= 0 || Object.keys(data).length !== 4 || makeCursor(path, data.version, data.offset as number) !== cursor) throw new ReadTextInputError("workspace_read_invalid_range", "Cursor belongs to another file or is malformed; read by line number")
  if (data.version !== version) throw new ReadTextInputError("workspace_read_version_changed", "The file changed since the previous page; start a new read by line number")
  return data.offset as number
}
