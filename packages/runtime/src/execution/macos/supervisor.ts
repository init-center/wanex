import { realpath } from "node:fs/promises"
import type {
  ChildManagedProcess,
  ChildInteractiveTerminalProcess,
  ChildProcessRun,
  ChildSupervisor,
  ChildSupervisorStartRequest
} from "../supervisor-types.js"
import {
  MACOS_SEATBELT_EXECUTABLE,
  pathDirectoriesFromEnvironment,
  projectMacosSeatbeltProfile,
  type MacosSeatbeltProfileRoot
} from "./profile.js"
import { resolveMacosSeatbeltCommand } from "./executable.js"
import type { ExecutionPolicySnapshot } from "@wanex/protocol"

export interface MacosSeatbeltChildSupervisorOptions {
  readonly delegate: ChildSupervisor
  readonly policy: ExecutionPolicySnapshot
  readonly roots: readonly MacosSeatbeltProfileRoot[]
  readonly tempDir?: string
}

/**
 * Decorates the existing supervised child protocol with a per-request
 * Seatbelt launcher. The delegate still owns the helper process, streams, and
 * cleanup evidence; this class only changes the command being supervised.
 */
export class MacosSeatbeltChildSupervisor implements ChildSupervisor {
  readonly #delegate: ChildSupervisor
  readonly #startManaged: NonNullable<ChildSupervisor["startManaged"]>
  readonly #policy: ExecutionPolicySnapshot
  readonly #roots: readonly MacosSeatbeltProfileRoot[]
  readonly #tempDir: string | undefined

  constructor(options: MacosSeatbeltChildSupervisorOptions) {
    if (options.delegate.startManaged === undefined) {
      throw new Error("macOS Seatbelt requires a managed child supervisor")
    }
    this.#delegate = options.delegate
    this.#startManaged = options.delegate.startManaged.bind(options.delegate)
    this.#policy = options.policy
    this.#roots = Object.freeze(options.roots.map((root) => Object.freeze({ ...root })))
    this.#tempDir = options.tempDir
  }

  async start(request: ChildSupervisorStartRequest): Promise<ChildProcessRun> {
    return await this.#delegate.start(await this.#wrap(request))
  }

  async startManaged(
    request: ChildSupervisorStartRequest,
  ): Promise<ChildManagedProcess> {
    return await this.#startManaged(await this.#wrap(request))
  }

  async startTerminal(
    request: ChildSupervisorStartRequest,
  ): Promise<ChildInteractiveTerminalProcess> {
    const startTerminal = this.#delegate.startTerminal
    if (startTerminal === undefined) {
      throw new Error("macOS Seatbelt terminal supervisor is unavailable")
    }
    return await startTerminal.call(this.#delegate, await this.#wrap(request))
  }

  async #wrap(
    request: ChildSupervisorStartRequest,
  ): Promise<ChildSupervisorStartRequest> {
    const resolved = await resolveMacosSeatbeltCommand({
      program: request.program,
      cwd: request.cwd,
      pathValue: request.environment.PATH,
    })
    const rawPathDirs = pathDirectoriesFromEnvironment(
      request.environment.PATH,
      request.cwd,
    )
    const expandedPathDirs = new Set<string>(rawPathDirs)
    for (const dir of rawPathDirs) {
      try {
        expandedPathDirs.add(await realpath(dir))
      } catch {
        // Keep raw entry when directory cannot be canonicalized.
      }
    }
    const projection = projectMacosSeatbeltProfile({
      policy: this.#policy,
      roots: this.#roots,
      cwd: request.cwd,
      program: resolved.argv0,
      executablePath: resolved.executablePath,
      args: request.args,
      pathDirectories: [...expandedPathDirs],
      ...(this.#tempDir === undefined ? {} : { tempDir: this.#tempDir }),
    })
    return {
      ...request,
      environment: {
        ...request.environment,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        ...(this.#tempDir === undefined
          ? {}
          : {
              TMPDIR: this.#tempDir,
              TMP: this.#tempDir,
              TEMP: this.#tempDir,
            }),
      },
      program: MACOS_SEATBELT_EXECUTABLE,
      args: projection.command,
    }
  }
}
