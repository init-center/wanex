import { relative, resolve } from "node:path"
import type { RuntimeAbortSignal } from "@wanex/protocol"
import type { ExecutionFileSystem, ExecutionProcess } from "@wanex/runtime/execution"
import { loadWorkspaceTaskProfile, workspaceTaskProfileDigest, type WorkspaceTaskCommand, type WorkspaceTaskProfile } from "@wanex/workspace/tasks"
import type { WorkspaceControllerDependencies, WorkspaceToolFactoryOptions } from "../model.js"

export interface WorkspaceTaskProfileStage {
  readonly status: "not_configured" | "passed" | "failed" | "cancelled"
  readonly commandCount: number
  readonly optionalFailures: number
  readonly failureCode?: WorkspaceTaskProfileError["code"]
}

export interface WorkspaceTaskMaterializationProgress {
  readonly configuredPaths: number
  readonly matchedPaths: number
  readonly materializedEntries: number
  readonly copiedFiles: number
  readonly reusedFiles: number
  readonly skippedFiles: number
  readonly bytes: number
}

export interface WorkspaceTaskMaterializationStage extends WorkspaceTaskMaterializationProgress {
  readonly status: "not_configured" | "passed" | "failed" | "cancelled"
  readonly failureCode?: WorkspaceTaskProfileError["code"]
}

export interface WorkspaceTaskPreviewStage {
  readonly status: "not_configured" | "ready" | "failed" | "cancelled"
  readonly failureCode?: WorkspaceTaskProfileError["code"]
}

export type WorkspaceTaskProfileErrorCode =
  | "profile_invalid"
  | "profile_not_authorized"
  | "profile_program_not_allowed"
  | "profile_materialization_failed"
  | "profile_materialization_unsafe"
  | "profile_materialization_limit"
  | "profile_preview_failed"
  | "profile_command_failed"

export class WorkspaceTaskProfileError extends Error {
  constructor(
    readonly code: WorkspaceTaskProfileErrorCode,
    message: string,
    readonly progress?: {
      readonly commandCount: number
      readonly optionalFailures: number
    },
    readonly materialization?: WorkspaceTaskMaterializationProgress,
    readonly cleanupProven = false
  ) {
    super(message)
    this.name = "WorkspaceTaskProfileError"
  }
}

export async function loadAuthorizedWorkspaceTaskProfile(options: {
  readonly taskOptions: WorkspaceToolFactoryOptions
  readonly root: import("../model.js").RootIdentity
  readonly fileSystem: ExecutionFileSystem
}): Promise<{ readonly profile?: WorkspaceTaskProfile; readonly digest?: string }> {
  let profile: WorkspaceTaskProfile | undefined
  try {
    profile = await loadWorkspaceTaskProfile(options.fileSystem, options.root.path)
  } catch {
    throw new WorkspaceTaskProfileError("profile_invalid", "task profile is invalid")
  }
  if (profile === undefined) return {}
  const digest = workspaceTaskProfileDigest(profile)
  const materializeCount = (profile.materialize?.copy?.length ?? 0) + (profile.materialize?.reuse?.length ?? 0)
  const commandCount = (profile.prepare?.length ?? 0) + (profile.verify?.length ?? 0)
  const preview = profile.preview?.provider === "none" ? undefined : profile.preview
  if (preview !== undefined && (preview.provider !== "web" || preview.launch === undefined)) {
    throw new WorkspaceTaskProfileError(
      "profile_preview_failed",
      "task profile preview requires a supported launch command"
    )
  }
  if (materializeCount > 0 || commandCount > 0 || preview !== undefined) {
    await authorizeProfile(options.taskOptions.taskProfilePolicy, options.root, profile, digest)
  }
  if (commandCount > 0 || preview !== undefined) {
    assertAllowedPrograms(options.taskOptions.taskProfilePolicy, profile)
  }
  return { profile, digest }
}

export function failedWorkspaceTaskMaterializationStage(
  profile: WorkspaceTaskProfile | undefined,
  error: unknown,
  cancelled: boolean
): WorkspaceTaskMaterializationStage {
  const progress = error instanceof WorkspaceTaskProfileError ? error.materialization : undefined
  return {
    status: cancelled || isAbortError(error) ? "cancelled" : "failed",
    configuredPaths: progress?.configuredPaths ??
      (profile?.materialize?.copy?.length ?? 0) + (profile?.materialize?.reuse?.length ?? 0),
    matchedPaths: progress?.matchedPaths ?? 0,
    materializedEntries: progress?.materializedEntries ?? 0,
    copiedFiles: progress?.copiedFiles ?? 0,
    reusedFiles: progress?.reusedFiles ?? 0,
    skippedFiles: progress?.skippedFiles ?? 0,
    bytes: progress?.bytes ?? 0,
    ...(error instanceof WorkspaceTaskProfileError ? { failureCode: error.code } : {})
  }
}

export function failedWorkspaceTaskPreviewStage(
  error: unknown,
  cancelled: boolean
): WorkspaceTaskPreviewStage {
  return {
    status: cancelled || isAbortError(error) ? "cancelled" : "failed",
    ...(error instanceof WorkspaceTaskProfileError ? { failureCode: error.code } : {})
  }
}

export async function runWorkspaceTaskProfileStage(options: {
  readonly profile: WorkspaceTaskProfile | undefined
  readonly phase: "prepare" | "verify"
  readonly taskOptions: Pick<WorkspaceToolFactoryOptions, "taskProfilePolicy">
  readonly rootDir: string
  readonly process: ExecutionProcess
  readonly signal?: RuntimeAbortSignal
}): Promise<WorkspaceTaskProfileStage> {
  const commands = options.profile?.[options.phase] ?? []
  if (commands.length === 0) {
    return { status: "not_configured", commandCount: 0, optionalFailures: 0 }
  }
  return await runProfileStage(options.phase, commands, {
    policy: options.taskOptions.taskProfilePolicy,
    rootDir: options.rootDir,
    process: options.process,
    ...(options.signal === undefined ? {} : { signal: options.signal })
  })
}

async function authorizeProfile(
  policy: WorkspaceControllerDependencies["taskProfilePolicy"],
  root: import("../model.js").RootIdentity,
  profile: WorkspaceTaskProfile,
  digest: string
): Promise<void> {
  if (policy === undefined || !(await policy.authorize({
    profile,
    digest,
    rootId: root.id,
    rootPath: root.path,
    device: root.device,
    inode: root.inode
  }))) {
    throw new WorkspaceTaskProfileError("profile_not_authorized", "task profile is not authorized")
  }
}

async function runProfileStage(
  phase: "prepare" | "verify",
  commands: readonly WorkspaceTaskCommand[],
  options: {
    readonly policy: WorkspaceControllerDependencies["taskProfilePolicy"]
    readonly rootDir: string
    readonly process: ExecutionProcess
    readonly signal?: RuntimeAbortSignal
  }
): Promise<WorkspaceTaskProfileStage> {
  let optionalFailures = 0
  for (const command of commands) {
    if (options.signal?.aborted) throw abortError()
    if (options.policy === undefined || !options.policy.allowedPrograms.has(command.program)) {
      throw new WorkspaceTaskProfileError(
        "profile_program_not_allowed",
        `task profile program is not allowed: ${command.program}`,
        { commandCount: commands.length, optionalFailures }
      )
    }
    const cwd = resolve(options.rootDir, command.cwd ?? ".")
    if (outside(options.rootDir, cwd)) {
      throw new WorkspaceTaskProfileError(
        "profile_command_failed",
        "task profile cwd is outside the workspace",
        { commandCount: commands.length, optionalFailures }
      )
    }
    let result
    try {
      result = await options.process.execute({
        program: command.program,
        args: command.args ?? [],
        cwd,
        output: { stdoutBytes: 128 * 1024, stderrBytes: 128 * 1024 },
        ...(command.timeoutMs === undefined ? {} : { timeoutMs: command.timeoutMs }),
        ...(options.signal === undefined ? {} : { signal: options.signal })
      })
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted === true) throw error
      throw new WorkspaceTaskProfileError(
        "profile_command_failed",
        `task profile ${phase} command failed`,
        { commandCount: commands.length, optionalFailures }
      )
    }
    if (result.termination === "cancelled") throw abortError()
    const passed = result.termination === "exited" &&
      result.exitCode === 0 &&
      result.cleanup !== "failed" &&
      !result.stdout.truncated &&
      !result.stderr.truncated
    if (!passed && command.required !== false) {
      throw new WorkspaceTaskProfileError(
        "profile_command_failed",
        `task profile ${phase} command failed`,
        { commandCount: commands.length, optionalFailures },
        undefined,
        result.cleanup !== "failed"
      )
    }
    if (!passed) optionalFailures += 1
  }
  return { status: "passed", commandCount: commands.length, optionalFailures }
}

function assertAllowedPrograms(
  policy: WorkspaceControllerDependencies["taskProfilePolicy"],
  profile: WorkspaceTaskProfile
): void {
  const preview = profile.preview?.provider === "none" ? undefined : profile.preview?.launch
  for (const command of [...(profile.prepare ?? []), ...(profile.verify ?? []), ...(preview === undefined ? [] : [preview])]) {
    if (policy === undefined || !policy.allowedPrograms.has(command.program)) {
      throw new WorkspaceTaskProfileError(
        "profile_program_not_allowed",
        `task profile program is not allowed: ${command.program}`
      )
    }
  }
}

function outside(root: string, candidate: string): boolean {
  const value = relative(resolve(root), resolve(candidate))
  return value === ".." || value.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || resolve(root, value) !== resolve(candidate)
}

function abortError(): Error {
  const error = new Error("workspace task was cancelled")
  error.name = "AbortError"
  return error
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError"
}
