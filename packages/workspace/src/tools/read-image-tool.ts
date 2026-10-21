import { basename } from "node:path"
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
import { inputRecord, requiredString } from "./input.js"
import { requireWorkspaceToolScopeId } from "./scope.js"

const DEFAULT_MAX_FILE_BYTES = 20 * 1024 * 1024

/** Reads supported raster images as canonical conversation resources. */
export class WorkspaceReadImageTool implements ToolDefinition {
  readonly name = "workspace_read_image"
  readonly description =
    "Read a PNG, JPEG, GIF or WebP image inside existing workspace authority and return its pixels to an image-capable model. Use this instead of the text reader for local image files."
  readonly inputSchema = {
    type: "object",
    properties: {
      path: { type: "string", minLength: 1, maxLength: 4_096 }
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

  constructor(options: {
    readonly scopeId: string
    readonly rootDir: string
    readonly fileSystem: ExecutionFileSystem
    readonly maxFileBytes?: number
  }) {
    this.fileSystem = options.fileSystem
    this.paths = new WorkspacePathResolver(options.rootDir, options.fileSystem)
    this.maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
    if (!Number.isSafeInteger(this.maxFileBytes) || this.maxFileBytes <= 0) {
      throw new Error("workspace image maxFileBytes must be a positive integer")
    }
    this.runtimeBinding = createToolRuntimeBinding({
      implementationId: "wanex.workspace.tool.read-image",
      implementationRevision: "1",
      configuration: {
        scopeId: requireWorkspaceToolScopeId(options.scopeId),
        maxFileBytes: this.maxFileBytes
      }
    })
  }

  presentCall(input: JsonValue) {
    const path = requiredString(inputRecord(input), "path")
    return {
      summary: "Read workspace image",
      action: "read" as const,
      targets: [path],
      details: [{ label: "Path", value: path }]
    }
  }

  presentResult(request: {
    readonly input: JsonValue
    readonly result: ToolExecutionResult
  }) {
    return {
      summary: request.result.outcome === "succeeded"
        ? "Workspace image read"
        : "Workspace image read failed",
      details: [{ label: "Path", value: requiredString(inputRecord(request.input), "path") }]
    }
  }

  presentFailure(request: {
    readonly input: JsonValue
    readonly reason: "exception" | "cancelled" | "timed_out"
  }) {
    return {
      summary: request.reason === "timed_out"
        ? "Workspace image read timed out"
        : request.reason === "cancelled"
          ? "Workspace image read stopped"
          : "Workspace image read failed",
      details: [{ label: "Path", value: requiredString(inputRecord(request.input), "path") }]
    }
  }

  async invoke(invocation: ToolInvocation): Promise<ToolExecutionResult> {
    const path = requiredString(inputRecord(invocation.input), "path")
    const canonical = await this.paths.resolveRead(path)
    const image = await readBoundedImage(this.fileSystem, canonical, this.maxFileBytes)
    const resource = await invocation.resources.publish({
      content: image.content,
      kind: "image",
      mediaType: image.mediaType,
      label: basename(path)
    })
    return {
      outcome: "succeeded",
      toolCallId: invocation.toolCallId,
      content: [
        ...jsonToolResultContent({
          path,
          mediaType: image.mediaType,
          sizeBytes: image.content.byteLength,
          sha256: image.sha256
        } satisfies JsonValue),
        resource
      ]
    }
  }
}

async function readBoundedImage(
  fileSystem: ExecutionFileSystem,
  path: string,
  maxFileBytes: number
): Promise<{
  readonly content: Uint8Array
  readonly mediaType: string
  readonly sha256: string
}> {
  const file = await fileSystem.metadata(path)
  if (file === null || file.kind !== "file") {
    throw new Error("workspace image target is not a file")
  }
  if (file.size <= 0) throw new Error("workspace image file is empty")
  if (file.size > maxFileBytes) {
    throw new Error(`workspace image file exceeds limit: ${file.size} > ${maxFileBytes}`)
  }

  const chunks: Buffer[] = []
  let position = 0
  while (position < file.size) {
    const chunk = await fileSystem.readRange(path, {
      offset: position,
      length: Math.min(64 * 1024, file.size - position)
    })
    if (chunk.byteLength === 0) throw new Error("workspace image ended before its declared size")
    chunks.push(Buffer.from(chunk))
    position += chunk.byteLength
  }
  const content = Buffer.concat(chunks)
  if (content.byteLength !== file.size) {
    throw new Error("workspace image size changed while reading")
  }
  return {
    content,
    mediaType: imageMediaType(content),
    sha256: createHash("sha256").update(content).digest("hex")
  }
}

function imageMediaType(content: Uint8Array): string {
  if (
    content.length >= 8 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => content[index] === value)
  ) return "image/png"
  if (content.length >= 3 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) {
    return "image/jpeg"
  }
  if (
    content.length >= 6 &&
    (
      String.fromCharCode(...content.subarray(0, 6)) === "GIF87a" ||
      String.fromCharCode(...content.subarray(0, 6)) === "GIF89a"
    )
  ) return "image/gif"
  if (
    content.length >= 12 &&
    String.fromCharCode(...content.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...content.subarray(8, 12)) === "WEBP"
  ) return "image/webp"
  throw new Error("workspace image format is not a supported PNG, JPEG, GIF or WebP image")
}
