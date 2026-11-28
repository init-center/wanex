import { describe, expect, it } from "vite-plus/test"
import {
  DESKTOP_WORKSPACE_COMMAND_PROGRAMS,
  resolveDesktopWorkspaceCommandPrograms,
} from "../src/workspace-command-profile.js"

describe("Desktop workspace command profile", () => {
  it("allows development programs per platform without exposing shell entrypoints", () => {
    expect(DESKTOP_WORKSPACE_COMMAND_PROGRAMS).toContain("node")
    expect(DESKTOP_WORKSPACE_COMMAND_PROGRAMS).toContain("git")
    expect(DESKTOP_WORKSPACE_COMMAND_PROGRAMS).toContain("pnpm")

    const darwin = resolveDesktopWorkspaceCommandPrograms("darwin")
    const linux = resolveDesktopWorkspaceCommandPrograms("linux")
    const win32 = resolveDesktopWorkspaceCommandPrograms("win32")

    expect(darwin).toContain("swift")
    expect(darwin).toContain("xcodebuild")
    expect(darwin).not.toContain("findstr")

    expect(linux).not.toContain("xcodebuild")
    expect(linux).not.toContain("findstr")
    expect(linux).toContain("grep")

    expect(win32).toContain("findstr")
    expect(win32).toContain("msbuild")
    expect(win32).toContain("where")
    expect(win32).not.toContain("xcodebuild")

    for (const list of [darwin, linux, win32]) {
      for (const shell of ["sh", "bash", "zsh", "cmd", "powershell", "pwsh"]) {
        expect(list).not.toContain(shell)
      }
    }
  })
})
