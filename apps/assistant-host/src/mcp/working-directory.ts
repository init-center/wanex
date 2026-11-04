import { mkdir, realpath, lstat } from "node:fs/promises"
import { join } from "node:path"

/** Resolve an explicit Host-owned cwd; never inherit the desktop's launch directory. */
export async function prepareMcpWorkingDirectory(root: string, serverId: string): Promise<string> {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/u.test(serverId)) throw new Error("Invalid MCP identity")
  await mkdir(root, { recursive: true, mode: 0o700 })
  const directory = join(await realpath(root), serverId)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) throw new Error("MCP working directory changed")
  return directory
}
