import { dirname, join } from "node:path"
import type { RuntimeAbortSignal } from "@wanex/protocol"
import type { ExecutionFileMetadata, ExecutionFileSystem } from "@wanex/runtime/execution"
import {
  WORKSPACE_TASK_PROFILE_PATH,
  type WorkspaceTaskProfile
} from "@wanex/workspace/tasks"
import {
  WorkspaceTaskProfileError,
  type WorkspaceTaskMaterializationStage
} from "./profile.js"

const MAX_ENTRIES = 20_000
const MAX_BYTES = 512 * 1024 * 1024
const MAX_DEPTH = 32

interface MatchedPath {
  readonly path: string
  readonly kind: "file" | "directory"
  readonly mode: "copy" | "reuse"
}

interface MutableMaterializationProgress {
  configuredPaths: number
  matchedPaths: number
  materializedEntries: number
  copiedFiles: number
  reusedFiles: number
  skippedFiles: number
  bytes: number
}

export interface WorkspaceTaskMaterializationResult {
  readonly stage: WorkspaceTaskMaterializationStage
  /** Top-level matched paths used to reject ChangeSet collisions. */
  readonly paths: readonly string[]
}

export async function preflightWorkspaceTaskProfileMaterialization(options: {
  readonly profile: WorkspaceTaskProfile | undefined
  readonly fileSystem: ExecutionFileSystem
  readonly sourceRoot: string
  readonly signal?: RuntimeAbortSignal
}): Promise<void> {
  const configuration = options.profile?.materialize
  const configuredPaths = (configuration?.copy?.length ?? 0) + (configuration?.reuse?.length ?? 0)
  if (configuredPaths === 0) return
  const progress: MutableMaterializationProgress = {
    configuredPaths,
    matchedPaths: 0,
    materializedEntries: 0,
    copiedFiles: 0,
    reusedFiles: 0,
    skippedFiles: 0,
    bytes: 0
  }
  try {
    const matches = await expandMatches({
      fileSystem: options.fileSystem,
      sourceRoot: options.sourceRoot,
      copy: configuration?.copy ?? [],
      reuse: configuration?.reuse ?? [],
      progress,
      ...(options.signal === undefined ? {} : { signal: options.signal })
    })
    progress.matchedPaths = matches.length
    for (const match of matches) {
      await preflightMatch({
        fileSystem: options.fileSystem,
        source: join(options.sourceRoot, match.path),
        relativePath: match.path,
        progress,
        ...(options.signal === undefined ? {} : { signal: options.signal })
      })
    }
  } catch (error) {
    if (isAbortError(error) || options.signal?.aborted === true) throw error
    if (error instanceof WorkspaceTaskProfileError) throw error
    throw new WorkspaceTaskProfileError(
      "profile_materialization_failed",
      "workspace task profile materialization preflight failed",
      undefined,
      progress
    )
  }
}

export async function materializeWorkspaceTaskProfile(options: {
  readonly profile: WorkspaceTaskProfile | undefined
  readonly fileSystem: ExecutionFileSystem
  readonly sourceRoot: string
  readonly targetRoot: string
  readonly signal?: RuntimeAbortSignal
}): Promise<WorkspaceTaskMaterializationResult> {
  const configuration = options.profile?.materialize
  const copy = configuration?.copy ?? []
  const reuse = configuration?.reuse ?? []
  const configuredPaths = copy.length + reuse.length
  if (configuredPaths === 0) {
    return {
      stage: notConfigured(),
      paths: []
    }
  }
  const progress: MutableMaterializationProgress = {
    configuredPaths,
    matchedPaths: 0,
    materializedEntries: 0,
    copiedFiles: 0,
    reusedFiles: 0,
    skippedFiles: 0,
    bytes: 0
  }
  try {
    const matches = await expandMatches({
      fileSystem: options.fileSystem,
      sourceRoot: options.sourceRoot,
      copy,
      reuse,
      progress,
      ...(options.signal === undefined ? {} : { signal: options.signal })
    })
    progress.matchedPaths = matches.length
    for (const match of matches) {
      assertNotCancelled(options.signal)
      await copyMatch({
        fileSystem: options.fileSystem,
        source: join(options.sourceRoot, match.path),
        destination: join(options.targetRoot, match.path),
        relativePath: match.path,
        mode: match.mode,
        progress,
        ...(options.signal === undefined ? {} : { signal: options.signal })
      })
    }
    return {
      stage: {
        status: "passed",
        ...progress
      },
      paths: matches.map(({ path }) => path)
    }
  } catch (error) {
    if (isAbortError(error) || options.signal?.aborted === true) throw error
    if (error instanceof WorkspaceTaskProfileError) throw error
    throw new WorkspaceTaskProfileError(
      "profile_materialization_failed",
      "workspace task profile materialization failed",
      undefined,
      progress
    )
  }
}

async function expandMatches(options: {
  readonly fileSystem: ExecutionFileSystem
  readonly sourceRoot: string
  readonly copy: readonly string[]
  readonly reuse: readonly string[]
  readonly progress: MutableMaterializationProgress
  readonly signal?: RuntimeAbortSignal
}): Promise<readonly MatchedPath[]> {
  const selected = new Map<string, MatchedPath>()
  for (const [mode, patterns] of [["copy", options.copy], ["reuse", options.reuse]] as const) {
    for (const pattern of patterns) {
      const matches = await expandPattern({
        fileSystem: options.fileSystem,
        sourceRoot: options.sourceRoot,
        pattern,
        mode,
        progress: options.progress,
        ...(options.signal === undefined ? {} : { signal: options.signal })
      })
      for (const match of matches) {
        const existing = selected.get(match.path)
        if (existing !== undefined && existing.mode !== match.mode) {
          throw new WorkspaceTaskProfileError(
            "profile_materialization_unsafe",
            "workspace task profile materialization paths overlap",
            undefined,
            options.progress
          )
        }
        selected.set(match.path, match)
      }
    }
  }
  assertNoModeOverlap(selected, options.progress)
  return [...selected.values()].sort((left, right) => left.path.localeCompare(right.path))
}

function assertNoModeOverlap(
  selected: ReadonlyMap<string, MatchedPath>,
  progress: MutableMaterializationProgress
): void {
  for (const match of selected.values()) {
    const segments = match.path.split("/")
    for (let index = 1; index < segments.length; index += 1) {
      const ancestor = selected.get(segments.slice(0, index).join("/"))
      if (ancestor !== undefined && ancestor.mode !== match.mode) {
        throw new WorkspaceTaskProfileError(
          "profile_materialization_unsafe",
          "workspace task profile materialization paths overlap",
          undefined,
          progress
        )
      }
    }
  }
}

async function expandPattern(options: {
  readonly fileSystem: ExecutionFileSystem
  readonly sourceRoot: string
  readonly pattern: string
  readonly mode: "copy" | "reuse"
  readonly progress: MutableMaterializationProgress
  readonly signal?: RuntimeAbortSignal
}): Promise<readonly MatchedPath[]> {
  const segments = options.pattern.split("/")
  if (segments.length > MAX_DEPTH) throw materializationLimit(options.progress)
  const matches: MatchedPath[] = []
  async function visit(directory: string, index: number): Promise<void> {
    assertNotCancelled(options.signal)
    const entries = await options.fileSystem.list(join(options.sourceRoot, directory))
    for (const entry of entries) {
      if (!matchesSegment(segments[index]!, entry.name)) continue
      const path = directory.length === 0 ? entry.name : `${directory}/${entry.name}`
      assertSafeMaterializedPath(path, entry.kind, options.progress)
      if (index === segments.length - 1) {
        if (path === WORKSPACE_TASK_PROFILE_PATH) continue
        if (entry.kind !== "file" && entry.kind !== "directory") {
          assertSafeMaterializedPath(path, entry.kind, options.progress)
          continue
        }
        matches.push({ path, kind: entry.kind, mode: options.mode })
        continue
      }
      if (entry.kind === "directory") await visit(path, index + 1)
    }
  }
  await visit("", 0)
  return matches
}

async function copyMatch(options: {
  readonly fileSystem: ExecutionFileSystem
  readonly source: string
  readonly destination: string
  readonly relativePath: string
  readonly mode: "copy" | "reuse"
  readonly progress: MutableMaterializationProgress
  readonly signal?: RuntimeAbortSignal
}): Promise<void> {
  assertNotCancelled(options.signal)
  const metadata = await options.fileSystem.metadata(options.source)
  if (metadata === null) return
  assertSafeMetadata(options.relativePath, metadata, options.progress)
  if (metadata.kind === "file") {
    await copyFile(options)
    return
  }
  await options.fileSystem.createDirectory(options.destination, { recursive: true })
  incrementEntries(options.progress)
  const entries = await options.fileSystem.list(options.source)
  for (const entry of entries) {
    if (entry.name === ".git") continue
    const childPath = `${options.relativePath}/${entry.name}`
    if (childPath === WORKSPACE_TASK_PROFILE_PATH) continue
    assertSafeMaterializedPath(childPath, entry.kind, options.progress)
    await copyMatch({
      ...options,
      source: join(options.source, entry.name),
      destination: join(options.destination, entry.name),
      relativePath: childPath
    })
  }
}

async function preflightMatch(options: {
  readonly fileSystem: ExecutionFileSystem
  readonly source: string
  readonly relativePath: string
  readonly progress: MutableMaterializationProgress
  readonly signal?: RuntimeAbortSignal
}): Promise<void> {
  assertNotCancelled(options.signal)
  const metadata = await options.fileSystem.metadata(options.source)
  if (metadata === null) return
  assertSafeMetadata(options.relativePath, metadata, options.progress)
  incrementEntries(options.progress)
  if (metadata.kind === "file") {
    if (options.progress.bytes + metadata.size > MAX_BYTES) {
      throw materializationLimit(options.progress)
    }
    options.progress.bytes += metadata.size
    return
  }
  const entries = await options.fileSystem.list(options.source)
  for (const entry of entries) {
    if (entry.name === ".git") continue
    const childPath = `${options.relativePath}/${entry.name}`
    if (childPath === WORKSPACE_TASK_PROFILE_PATH) continue
    assertSafeMaterializedPath(childPath, entry.kind, options.progress)
    await preflightMatch({
      ...options,
      source: join(options.source, entry.name),
      relativePath: childPath
    })
  }
}

async function copyFile(options: {
  readonly fileSystem: ExecutionFileSystem
  readonly source: string
  readonly destination: string
  readonly relativePath: string
  readonly mode: "copy" | "reuse"
  readonly progress: MutableMaterializationProgress
  readonly signal?: RuntimeAbortSignal
}): Promise<void> {
  assertNotCancelled(options.signal)
  const metadata = await options.fileSystem.metadata(options.source)
  if (metadata === null || metadata.kind !== "file") return
  if (options.progress.bytes + metadata.size > MAX_BYTES) {
    throw materializationLimit(options.progress)
  }
  incrementEntries(options.progress)
  await options.fileSystem.createDirectory(dirname(options.destination), { recursive: true })
  const destination = await options.fileSystem.metadata(options.destination)
  if (destination !== null) {
    if (destination.kind !== "file" || !await sameContents(
      options.fileSystem,
      options.source,
      options.destination,
      metadata,
      destination,
      options.progress
    )) {
      throw new WorkspaceTaskProfileError(
        "profile_materialization_unsafe",
        "workspace task profile materialization would overwrite an existing file",
        undefined,
        options.progress
      )
    }
    options.progress.skippedFiles += 1
    return
  }
  const copied = await options.fileSystem.copyFile(options.source, options.destination, {
    overwrite: false,
    clone: options.mode === "reuse"
  })
  if (options.progress.bytes + copied.bytes > MAX_BYTES) {
    throw materializationLimit(options.progress)
  }
  options.progress.bytes += copied.bytes
  if (options.mode === "copy") {
    options.progress.copiedFiles += 1
  } else {
    options.progress.reusedFiles += 1
  }
}

async function sameContents(
  fileSystem: ExecutionFileSystem,
  source: string,
  destination: string,
  sourceMetadata: ExecutionFileMetadata,
  destinationMetadata: ExecutionFileMetadata,
  progress: MutableMaterializationProgress
): Promise<boolean> {
  if (sourceMetadata.size !== destinationMetadata.size) return false
  try {
    const [sourceBytes, destinationBytes] = await Promise.all([
      fileSystem.read(source),
      fileSystem.read(destination)
    ])
    if (sourceBytes.byteLength !== destinationBytes.byteLength) return false
    return sourceBytes.every((byte, index) => byte === destinationBytes[index])
  } catch {
    throw new WorkspaceTaskProfileError(
      "profile_materialization_unsafe",
      "workspace task profile cannot verify an existing materialized file",
      undefined,
      progress
    )
  }
}

function assertSafeMetadata(
  path: string,
  metadata: ExecutionFileMetadata,
  progress: MutableMaterializationProgress
): void {
  assertSafeMaterializedPath(path, metadata.kind, progress)
}

function assertSafeMaterializedPath(
  path: string,
  kind: ExecutionFileMetadata["kind"],
  progress: MutableMaterializationProgress
): void {
  if (
    kind === "symlink" ||
    kind === "other" ||
    path.split("/").some((segment) =>
      segment.length === 0 ||
      segment === "." ||
      segment === ".." ||
      segment.split(":")[0]!.replace(/[ .]+$/gu, "").toLowerCase() === ".git"
    )
  ) {
    throw new WorkspaceTaskProfileError(
      "profile_materialization_unsafe",
      "workspace task profile materialization contains an unsafe path",
      undefined,
      progress
    )
  }
}

function incrementEntries(progress: MutableMaterializationProgress): void {
  progress.materializedEntries += 1
  if (progress.materializedEntries > MAX_ENTRIES) throw materializationLimit(progress)
}

function materializationLimit(progress: MutableMaterializationProgress): WorkspaceTaskProfileError {
  return new WorkspaceTaskProfileError(
    "profile_materialization_limit",
    "workspace task profile materialization exceeds its limit",
    undefined,
    progress
  )
}

function matchesSegment(pattern: string, value: string): boolean {
  let expression = "^"
  for (const character of pattern) {
    if (character === "*") expression += ".*"
    else if (character === "?") expression += "."
    else expression += character.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&")
  }
  return new RegExp(`${expression}$`, "u").test(value)
}

function assertNotCancelled(signal: RuntimeAbortSignal | undefined): void {
  if (!signal?.aborted) return
  const error = new Error("workspace task was cancelled")
  error.name = "AbortError"
  throw error
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError"
}

function notConfigured(): WorkspaceTaskMaterializationStage {
  return {
    status: "not_configured",
    configuredPaths: 0,
    matchedPaths: 0,
    materializedEntries: 0,
    copiedFiles: 0,
    reusedFiles: 0,
    skippedFiles: 0,
    bytes: 0
  }
}
