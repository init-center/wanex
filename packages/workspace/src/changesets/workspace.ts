import type { ExecutionFileSystem } from "@wanex/runtime/execution"
import { WorkspacePathResolver } from "../path-policy.js"
import type { WorkspaceReader } from "./types.js"

export class WorkspaceFileReader implements WorkspaceReader {
  readonly rootDir: string

  private readonly paths: WorkspacePathResolver
  private readonly fileSystem: ExecutionFileSystem

  constructor(rootDir: string, fileSystem: ExecutionFileSystem) {
    this.fileSystem = fileSystem
    this.paths = new WorkspacePathResolver(rootDir, fileSystem)
    this.rootDir = this.paths.rootDir
  }

  async defaultFileMode(): Promise<number | undefined> {
    return (await this.fileSystem.metadata(this.rootDir))?.mode === undefined ? undefined : 0o600
  }

  async readMode(path: string): Promise<number | undefined> {
    const resolved = await this.paths.resolveOptionalRead(path)
    return resolved === null ? undefined : (await this.fileSystem.metadata(resolved))?.mode
  }

  async readText(path: string): Promise<string | null> {
    try {
      const resolved = await this.paths.resolveOptionalRead(path)
      if (resolved === null) return null
      const metadata = await this.fileSystem.metadata(resolved)
      if ((metadata?.size ?? 0) > 4 * 1024 * 1024) throw new Error("workspace text file exceeds 4 MiB limit")
      const bytes = await this.fileSystem.read(resolved)
      if (bytes.byteLength > 4 * 1024 * 1024) throw new Error("workspace text file exceeds 4 MiB limit")
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return null
      }
      throw error
    }
  }
}
