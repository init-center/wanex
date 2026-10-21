import { createHash } from "node:crypto"
import { join } from "node:path"
import type { ExecutionFileSystem } from "@wanex/runtime/execution"

export const WORKSPACE_TASK_PROFILE_PATH = ".wanex/task-profile.json"
export const WORKSPACE_TASK_PROFILE_MAX_BYTES = 64 * 1024

export interface WorkspaceTaskCommand {
  readonly program: string
  readonly args?: readonly string[]
  readonly cwd?: string
  readonly timeoutMs?: number
  readonly required?: boolean
}

export interface WorkspaceTaskPreviewProfile {
  readonly provider: "web" | "document" | "desktop" | "none"
  readonly launch?: WorkspaceTaskCommand
  readonly readinessPath?: string
}

export interface WorkspaceTaskProfile {
  readonly version: 1
  readonly materialize?: {
    readonly copy?: readonly string[]
    readonly reuse?: readonly string[]
  }
  readonly prepare?: readonly WorkspaceTaskCommand[]
  readonly verify?: readonly WorkspaceTaskCommand[]
  readonly preview?: WorkspaceTaskPreviewProfile
}

/** Parse only trusted, bounded data. Execution authorization remains Host-owned. */
export function parseWorkspaceTaskProfile(input: unknown): WorkspaceTaskProfile {
  const profile = object(input, "task profile")
  exactKeys(profile, ["version", "materialize", "prepare", "verify", "preview"], "task profile")
  if (profile.version !== 1) throw new Error("task profile.version must be 1")

  const materialize = profile.materialize === undefined
    ? undefined
    : object(profile.materialize, "task profile.materialize")
  if (materialize !== undefined) {
    exactKeys(materialize, ["copy", "reuse"], "task profile.materialize")
  }
  const copy = patterns(materialize?.copy, "task profile.materialize.copy")
  const reuse = patterns(materialize?.reuse, "task profile.materialize.reuse")
  if (copy !== undefined && reuse !== undefined && copy.some(pattern => reuse.includes(pattern))) {
    throw new Error("task profile.materialize patterns must not overlap")
  }
  const prepare = commands(profile.prepare, "task profile.prepare")
  const verify = commands(profile.verify, "task profile.verify")
  const preview = profile.preview === undefined
    ? undefined
    : previewProfile(profile.preview)

  return Object.freeze({
    version: 1,
    ...(copy === undefined && reuse === undefined
      ? {}
      : {
          materialize: Object.freeze({
            ...(copy === undefined ? {} : { copy }),
            ...(reuse === undefined ? {} : { reuse })
          })
        }),
    ...(prepare === undefined ? {} : { prepare }),
    ...(verify === undefined ? {} : { verify }),
    ...(preview === undefined ? {} : { preview })
  })
}

export function parseWorkspaceTaskProfileJson(text: string): WorkspaceTaskProfile {
  if (Buffer.byteLength(text, "utf8") > WORKSPACE_TASK_PROFILE_MAX_BYTES) {
    throw new Error(`task profile exceeds ${WORKSPACE_TASK_PROFILE_MAX_BYTES} bytes`)
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error("task profile is not valid JSON")
  }
  return parseWorkspaceTaskProfile(value)
}

export async function loadWorkspaceTaskProfile(
  fileSystem: ExecutionFileSystem,
  rootDir: string
): Promise<WorkspaceTaskProfile | undefined> {
  const root = await fileSystem.canonicalize(rootDir)
  const candidate = join(root, WORKSPACE_TASK_PROFILE_PATH)
  const metadata = await fileSystem.metadata(candidate)
  if (metadata === null) return undefined
  if (metadata.kind !== "file") throw new Error("task profile must be a regular file")
  const path = await fileSystem.canonicalize(candidate)
  let bytes: Uint8Array
  try {
    bytes = await fileSystem.read(path)
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined
    throw error
  }
  if (bytes.byteLength > WORKSPACE_TASK_PROFILE_MAX_BYTES) {
    throw new Error(`task profile exceeds ${WORKSPACE_TASK_PROFILE_MAX_BYTES} bytes`)
  }
  return parseWorkspaceTaskProfileJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
}

export function workspaceTaskProfileDigest(profile: WorkspaceTaskProfile): string {
  return createHash("sha256").update(JSON.stringify(profile)).digest("hex")
}

function commands(value: unknown, path: string): readonly WorkspaceTaskCommand[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > 32) {
    throw new Error(`${path} must contain at most 32 commands`)
  }
  return Object.freeze(value.map((entry, index) => command(entry, `${path}[${index}]`)))
}

function command(value: unknown, path: string): WorkspaceTaskCommand {
  const record = object(value, path)
  exactKeys(record, ["program", "args", "cwd", "timeoutMs", "required"], path)
  const program = text(record.program, `${path}.program`, 128)
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/u.test(program)) {
    throw new Error(`${path}.program must be an executable alias, not a path or shell expression`)
  }
  let args: readonly string[] | undefined
  if (record.args !== undefined) {
    if (!Array.isArray(record.args) || record.args.length > 64) {
      throw new Error(`${path}.args must contain at most 64 entries`)
    }
    let bytes = 0
    args = Object.freeze(record.args.map((arg, index) => {
      const value = text(arg, `${path}.args[${index}]`, 4096)
      bytes += Buffer.byteLength(value, "utf8")
      return value
    }))
    if (bytes > 32 * 1024) throw new Error(`${path}.args exceeds 32768 bytes`)
  }
  const cwd = record.cwd === undefined ? undefined : relativePath(record.cwd, `${path}.cwd`)
  const timeoutMs = record.timeoutMs
  if (timeoutMs !== undefined &&
      (!Number.isSafeInteger(timeoutMs) || (timeoutMs as number) < 100 || (timeoutMs as number) > 600_000)) {
    throw new Error(`${path}.timeoutMs must be between 100 and 600000`)
  }
  if (record.required !== undefined && typeof record.required !== "boolean") {
    throw new Error(`${path}.required must be a boolean`)
  }
  return Object.freeze({
    program,
    ...(args === undefined ? {} : { args }),
    ...(cwd === undefined ? {} : { cwd }),
    ...(timeoutMs === undefined ? {} : { timeoutMs: timeoutMs as number }),
    ...(record.required === undefined ? {} : { required: record.required })
  })
}

function previewProfile(value: unknown): WorkspaceTaskPreviewProfile {
  const record = object(value, "task profile.preview")
  exactKeys(record, ["provider", "launch", "readinessPath"], "task profile.preview")
  const provider = record.provider
  if (provider !== "web" && provider !== "document" && provider !== "desktop" && provider !== "none") {
    throw new Error("task profile.preview.provider is invalid")
  }
  const launch = record.launch === undefined
    ? undefined
    : command(record.launch, "task profile.preview.launch")
  if (provider === "none" && launch !== undefined) {
    throw new Error("task profile.preview.launch requires a preview provider")
  }
  const readinessPath = record.readinessPath === undefined
    ? undefined
    : text(record.readinessPath, "task profile.preview.readinessPath", 2048)
  if (readinessPath !== undefined &&
      (!readinessPath.startsWith("/") || readinessPath.startsWith("//") || readinessPath.includes("\\"))) {
    throw new Error("task profile.preview.readinessPath must be a single-slash HTTP path")
  }
  return Object.freeze({
    provider,
    ...(launch === undefined ? {} : { launch }),
    ...(readinessPath === undefined ? {} : { readinessPath })
  })
}

function patterns(value: unknown, path: string): readonly string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > 64) throw new Error(`${path} must contain at most 64 patterns`)
  const seen = new Set<string>()
  return Object.freeze(value.map((entry, index) => {
    const pattern = relativePattern(entry, `${path}[${index}]`)
    if (seen.has(pattern)) throw new Error(`${path} contains duplicate pattern`)
    seen.add(pattern)
    return pattern
  }))
}

function relativePattern(value: unknown, path: string): string {
  const pattern = text(value, path, 512).replaceAll("\\", "/")
  if (pattern.startsWith("/") || /^[A-Za-z]:\//u.test(pattern) || pattern.startsWith("~") ||
      pattern.includes("**") || pattern.endsWith("/") ||
      pattern.split("/").some(segment => segment === "..") ||
      pattern.split("/").some(segment => segment.split(":")[0]!.replace(/[ .]+$/gu, "").toLowerCase() === ".git")) {
    throw new Error(`${path} must be a safe project-relative pattern`)
  }
  return pattern
}

function relativePath(value: unknown, path: string): string {
  const relative = text(value, path, 4096).replaceAll("\\", "/")
  if (relative.startsWith("/") || /^[A-Za-z]:\//u.test(relative) || relative.split("/").some(segment => segment === "..")) {
    throw new Error(`${path} must be project-relative`)
  }
  return relative || "."
}

function object(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${path} must be an object`)
  }
  return value as Record<string, unknown>
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
  const unknown = Object.keys(value).find(key => !allowed.includes(key))
  if (unknown !== undefined) throw new Error(`${path} contains unknown field: ${unknown}`)
}

function text(value: unknown, path: string, maxBytes: number): string {
  if (typeof value !== "string" || value.length === 0 || /\p{Cc}/u.test(value)) {
    throw new Error(`${path} must be non-empty text without control characters`)
  }
  if (Buffer.byteLength(value, "utf8") > maxBytes) throw new Error(`${path} exceeds ${maxBytes} bytes`)
  return value
}

function errorCode(error: unknown): string | undefined {
  return error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined
}
