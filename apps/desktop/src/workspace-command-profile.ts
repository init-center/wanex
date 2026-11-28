const COMMON_WORKSPACE_COMMAND_PROGRAMS = [
  "bun",
  "cargo",
  "cmake",
  "composer",
  "curl",
  "deno",
  "dotnet",
  "eslint",
  "git",
  "go",
  "gradle",
  "java",
  "make",
  "mvn",
  "ninja",
  "node",
  "npm",
  "npx",
  "php",
  "pip",
  "pip3",
  "pnpm",
  "prettier",
  "python",
  "python3",
  "rg",
  "ruby",
  "rustc",
  "tsc",
  "uv",
  "vitest",
  "yarn",
] as const;

const POSIX_WORKSPACE_COMMAND_PROGRAMS = [
  "awk",
  "cat",
  "find",
  "grep",
  "head",
  "ls",
  "pwd",
  "sed",
  "tail",
  "test",
  "wc",
  "which",
] as const;

const DARWIN_ONLY_WORKSPACE_COMMAND_PROGRAMS = [
  "swift",
  "xcodebuild",
] as const;

const WINDOWS_ONLY_WORKSPACE_COMMAND_PROGRAMS = [
  "findstr",
  "msbuild",
  "py",
  "where",
  "winget",
] as const;

/**
 * Structured executables available to model commands outside full access for a
 * given OS platform. Shells are intentionally absent: commands use program +
 * argv, never a model-composed shell string.
 */
export function resolveDesktopWorkspaceCommandPrograms(
  platform: NodeJS.Platform = process.platform,
): ReadonlySet<string> {
  if (platform === "win32") {
    return new Set([
      ...COMMON_WORKSPACE_COMMAND_PROGRAMS,
      ...WINDOWS_ONLY_WORKSPACE_COMMAND_PROGRAMS,
    ]);
  }
  if (platform === "darwin") {
    return new Set([
      ...COMMON_WORKSPACE_COMMAND_PROGRAMS,
      ...POSIX_WORKSPACE_COMMAND_PROGRAMS,
      ...DARWIN_ONLY_WORKSPACE_COMMAND_PROGRAMS,
    ]);
  }
  return new Set([
    ...COMMON_WORKSPACE_COMMAND_PROGRAMS,
    ...POSIX_WORKSPACE_COMMAND_PROGRAMS,
  ]);
}

export const DESKTOP_WORKSPACE_COMMAND_PROGRAMS: ReadonlySet<string> =
  resolveDesktopWorkspaceCommandPrograms(process.platform);
