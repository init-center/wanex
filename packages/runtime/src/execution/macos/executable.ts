import { constants } from "node:fs"
import { access, realpath, stat } from "node:fs/promises"
import { join, resolve } from "node:path"
import { pathDirectoriesFromEnvironment } from "./profile.js"

export interface ResolvedMacosSeatbeltCommand {
  readonly argv0: string
  readonly executablePath: string
}

export async function resolveMacosSeatbeltCommand(request: {
  readonly program: string
  readonly cwd: string
  readonly pathValue: string | undefined
}): Promise<ResolvedMacosSeatbeltCommand> {
  const candidates = request.program.includes("/")
    ? [resolve(request.cwd, request.program)]
    : pathDirectoriesFromEnvironment(request.pathValue, request.cwd).map((directory) =>
        join(directory, request.program)
      )

  for (const candidate of candidates) {
    try {
      const canonical = await realpath(candidate)
      const status = await stat(canonical)
      if (!status.isFile()) continue
      await access(canonical, constants.X_OK)
      // Preserve candidate as argv0 so symlink-dispatched tools (Python venvs,
      // volta/mise/corepack shims) retain their expected argv[0], while passing
      // the canonical realpath for Seatbelt execute authorization.
      return { argv0: candidate, executablePath: canonical }
    } catch {
      // Preserve native spawn semantics when this candidate is unavailable.
    }
  }
  return { argv0: request.program, executablePath: request.program }
}

export async function resolveMacosSeatbeltProgram(request: {
  readonly program: string
  readonly cwd: string
  readonly pathValue: string | undefined
}): Promise<string> {
  return (await resolveMacosSeatbeltCommand(request)).executablePath
}
