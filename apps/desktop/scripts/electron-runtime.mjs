import { accessSync, constants, readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"

const require = createRequire(import.meta.url)
const installCommand = "pnpm --filter @wanex/desktop exec install-electron --no"

class DesktopElectronError extends Error {}

/** Inspect the installed runtime without requiring Electron's download-on-load entry. */
export function resolveWorkspaceElectronExecutable({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  resolvePackage = () => require.resolve("electron/package.json"),
} = {}) {
  let packagePath
  try {
    packagePath = resolvePackage()
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error
    throw new DesktopElectronError([
      "[desktop] Electron dependency is missing.",
      "Run from the workspace root:",
      "  pnpm install --frozen-lockfile",
      `  ${installCommand}`,
    ].join("\n"), { cause: error })
  }
  const root = dirname(packagePath)
  const { version } = JSON.parse(readFileSync(packagePath, "utf8"))
  const label = `Electron ${version} (${platform}-${arch})`
  let relativePath
  try {
    relativePath = readFileSync(join(root, "path.txt"), "utf8").trim()
  } catch (error) {
    if (error.code !== "ENOENT") throw error
  }
  const override = env.ELECTRON_OVERRIDE_DIST_PATH
  if (!relativePath && !override) throw missingRuntime(label)
  const executable = override
    ? join(override, relativePath || "electron")
    : join(root, "dist", relativePath)
  try {
    if (!statSync(executable).isFile()) throw missingRuntime(label, override)
    accessSync(executable, platform === "win32" ? constants.F_OK : constants.X_OK)
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") throw missingRuntime(label, override)
    if (error.code === "EACCES" || error.code === "EPERM") {
      throw new DesktopElectronError([
        `[desktop] ${label} cannot be accessed or executed.`,
        `Check file permissions and operating-system access for: ${executable}`,
      ].join("\n"), { cause: error })
    }
    throw error
  }
  return executable
}

function missingRuntime(label, override) {
  return new DesktopElectronError(override ? [
    `[desktop] ${label} was not found in ELECTRON_OVERRIDE_DIST_PATH.`,
    "Correct or unset ELECTRON_OVERRIDE_DIST_PATH, then retry.",
  ].join("\n") : [
    `[desktop] ${label} runtime files are missing or incomplete.`,
    "Run from the workspace root:",
    `  ${installCommand}`,
    "If the download fails, check access to GitHub Releases.",
    "To use your configured HTTP(S) proxy, set ELECTRON_GET_USE_PROXY=1 for the install command.",
  ].join("\n"))
}

export function reportDesktopStartupError(error) {
  // Expected setup failures need a recovery action; unexpected failures keep their stack.
  console.error(error instanceof DesktopElectronError ? error.message : error)
  process.exitCode = 1
}
