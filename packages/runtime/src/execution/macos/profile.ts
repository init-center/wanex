import { isAbsolute, resolve } from "node:path"
import type {
  ExecutionFileEffect,
  ExecutionPolicySnapshot
} from "@wanex/protocol"
import { normalizeExecutionPolicy } from "../policy.js"
import {
  MACOS_SEATBELT_BASE_POLICY,
  MACOS_SEATBELT_PLATFORM_DEFAULTS
} from "./policies.js"

export const MACOS_SEATBELT_EXECUTABLE = "/usr/bin/sandbox-exec"

export interface MacosSeatbeltProfileRoot {
  readonly id: string
  readonly path: string
}

interface MatchedRoot extends MacosSeatbeltProfileRoot {
  readonly effects: readonly ExecutionFileEffect[]
  readonly readOnlyPaths?: readonly string[]
}

export interface MacosSeatbeltProfileRequest {
  readonly policy: ExecutionPolicySnapshot
  readonly roots: readonly MacosSeatbeltProfileRoot[]
  readonly cwd: string
  readonly program: string
  readonly executablePath?: string
  readonly args: readonly string[]
  readonly pathDirectories: readonly string[]
  readonly tempDir?: string
}

export interface MacosSeatbeltPathDefinition {
  readonly name: string
  readonly path: string
}

export interface MacosSeatbeltProfileProjection {
  readonly profile: string
  readonly definitions: readonly MacosSeatbeltPathDefinition[]
  readonly command: readonly string[]
}

/**
 * Projects an admitted execution policy into a closed-by-default Seatbelt
 * profile. The function has no filesystem or process effects; the supervisor
 * is responsible for passing the returned argv directly to sandbox-exec.
 */
export function projectMacosSeatbeltProfile(
  request: MacosSeatbeltProfileRequest,
): MacosSeatbeltProfileProjection {
  const policy = normalizeExecutionPolicy(request.policy)
  const cwd = absolutePath(request.cwd, "working directory")
  const roots = matchRoots(policy, request.roots)
  const pathDirectories = uniquePaths(
    request.pathDirectories.map((path) => absolutePath(path, "PATH directory")),
  )
  const definitions: MacosSeatbeltPathDefinition[] = [
    { name: "WORKING_DIRECTORY", path: cwd },
  ]
  const readRoots: string[] = []
  const writeRoots: string[] = []
  const createRoots: string[] = []
  const removeRoots: string[] = []
  const mutableRoots: string[] = []
  const modeRoots: string[] = []
  const protectedRoots: string[] = []

  for (const [index, root] of roots.entries()) {
    const path = absolutePath(root.path, `filesystem root ${root.id}`)
    for (const [part, relative] of (root.readOnlyPaths ?? []).entries()) {
      const name = `PROTECTED_ROOT_${index}_${part}`
      definitions.push({ name, path: `${path}/${relative}` })
      protectedRoots.push(name)
    }
    const effects = new Set(root.effects)
    if (effects.has("read")) {
      const name = `READ_ROOT_${index}`
      definitions.push({ name, path })
      readRoots.push(name)
    }
    if (effects.has("write")) {
      const name = `WRITE_ROOT_${index}`
      definitions.push({ name, path })
      writeRoots.push(name)
      // Atomic replacement creates a private file, then restores its ordinary
      // permissions. Require both effects on the same root for this operation.
      if (effects.has("create")) modeRoots.push(name)
    }
    if (effects.has("create")) {
      const name = `CREATE_ROOT_${index}`
      definitions.push({ name, path })
      createRoots.push(name)
    }
    if (effects.has("remove")) {
      const name = `REMOVE_ROOT_${index}`
      definitions.push({ name, path })
      removeRoots.push(name)
    }
    if (
      effects.has("write") ||
      effects.has("create") ||
      effects.has("remove")
    ) {
      const name = `MUTABLE_ROOT_${index}`
      definitions.push({ name, path })
      mutableRoots.push(name)
    }
  }

  const command = [request.program, ...request.args]
  const executable = executablePath(request.program, cwd)
  const resolvedExecutable =
    request.executablePath !== undefined
      ? executablePath(request.executablePath, cwd)
      : undefined
  const primaryExecutable = resolvedExecutable ?? executable
  const executableDefs: string[] = []
  if (primaryExecutable !== undefined) {
    definitions.push({ name: "EXECUTABLE", path: primaryExecutable })
    executableDefs.push("EXECUTABLE")
  }
  if (executable !== undefined && executable !== primaryExecutable) {
    definitions.push({ name: "EXECUTABLE_LINK", path: executable })
    executableDefs.push("EXECUTABLE_LINK")
  }
  const tempDir =
    request.tempDir !== undefined
      ? absolutePath(request.tempDir, "sandbox temp directory")
      : undefined
  if (tempDir !== undefined) {
    definitions.push({ name: "TEMP_DIR", path: tempDir })
  }
  for (const [index, path] of pathDirectories.entries()) {
    definitions.push({ name: `PATH_${index}`, path })
  }

  const sections = [
    MACOS_SEATBELT_BASE_POLICY,
    MACOS_SEATBELT_PLATFORM_DEFAULTS,
    allowMetadata("WORKING_DIRECTORY"),
    allowPath("file-read* file-test-existence", readRoots),
    allowPath("file-write-data", writeRoots, protectedRoots),
    allowPath("file-write-create", createRoots, protectedRoots),
    ...modeRoots.map(name =>
      `(allow file-write-mode (require-all ${writablePath(name, protectedRoots)} (vnode-type REGULAR-FILE)))`),
    // Allow the native copier to preserve current access records on staging files.
    // No directory, arbitrary xattr, or existing destination metadata writes.
    ...modeRoots.map(name =>
      `(allow file-write-xattr (require-all ${writablePath(name, protectedRoots)} (vnode-type REGULAR-FILE) (regex #"/\\.wanex-[0-9a-f]+-[0-9]+\\.tmp$") (xattr "com.apple.macl")))`),
    allowPath("file-write-unlink", removeRoots, protectedRoots),
    tempDir === undefined
      ? ""
      : `(allow file-read* file-write* file-test-existence (subpath (param "TEMP_DIR")))`,
    executableDefs.length === 0
      ? ""
      : allowPath(
          "file-read* file-test-existence file-map-executable",
          executableDefs,
        ),
    allowPath(
      "file-read-data file-read-metadata file-test-existence file-map-executable",
      pathDirectories.map((_path, index) => `PATH_${index}`),
    ),
    ...mutableRoots.map(
      (name) =>
        `(deny file-write-unlink (require-all (literal (param \"${name}\")) (vnode-type DIRECTORY)))`,
    ),
    ...protectedRoots.map(name => `(deny file-write* (subpath (param "${name}")))`),
    networkPolicy(policy.network),
  ].filter((section) => section.length > 0)

  const profile = sections.join("\n")
  const definitionArgs = definitions.map(
    ({ name, path }) => `-D${name}=${path}`,
  )
  return Object.freeze({
    profile,
    definitions: Object.freeze(definitions.map((definition) => Object.freeze(definition))),
    command: Object.freeze([
      ...definitionArgs,
      "-p",
      profile,
      "--",
      ...command,
    ]),
  })
}

export function pathDirectoriesFromEnvironment(
  pathValue: string | undefined,
  cwd: string,
): readonly string[] {
  if (pathValue === undefined) return []
  const base = absolutePath(cwd, "working directory")
  return uniquePaths(
    pathValue.split(":").map((segment) =>
      absolutePath(segment.length === 0 ? base : resolve(base, segment), "PATH directory"),
    ),
  )
}

function allowMetadata(name: string): string {
  return `(allow file-read-metadata file-test-existence (literal (param \"${name}\")))`
}

function allowPath(
  actions: string,
  names: readonly string[],
  excluded: readonly string[] = [],
): string {
  if (names.length === 0) return ""
  const filters = names.map((name) => writablePath(name, excluded))
  return `(allow ${actions}\n  ${filters.join("\n  ")})`
}

function writablePath(name: string, excluded: readonly string[]): string {
  const path = `(subpath (param "${name}"))`
  if (excluded.length === 0) return path
  return `(require-all ${path} ${excluded.map(entry => `(require-not (subpath (param "${entry}")))`).join(" ")})`
}

function networkPolicy(network: ExecutionPolicySnapshot["network"]): string {
  if (network === "denied") return ""
  return "(allow network-outbound)\n(allow network-inbound)"
}

function matchRoots(
  policy: ExecutionPolicySnapshot,
  bindings: readonly MacosSeatbeltProfileRoot[],
): readonly MatchedRoot[] {
  const paths = new Map(bindings.map((binding) => [binding.id, binding.path]))
  if (
    paths.size !== bindings.length ||
    paths.size !== policy.filesystem.roots.length
  ) {
    throw new Error("execution filesystem root binding does not match policy")
  }
  return policy.filesystem.roots.map((root) => {
    const path = paths.get(root.id)
    if (path === undefined) {
      throw new Error(`execution filesystem root binding is missing: ${root.id}`)
    }
    return { id: root.id, path, effects: root.effects, ...(root.readOnlyPaths === undefined ? {} : { readOnlyPaths: root.readOnlyPaths }) }
  })
}

function executablePath(program: string, cwd: string): string | undefined {
  if (!program.includes("/")) return undefined
  return absolutePath(resolve(cwd, program), "executable")
}

function absolutePath(value: string, label: string): string {
  if (!isAbsolute(value) || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error(`Seatbelt ${label} must be an absolute path without control characters`)
  }
  return resolve(value)
}

function uniquePaths(paths: readonly string[]): readonly string[] {
  return [...new Set(paths)]
}

export type { ExecutionFileEffect }
