import { describe, expect, it } from "vite-plus/test"
import { DESKTOP_WORKSPACE_COMMAND_PROGRAMS } from "../src/workspace-command-profile.js"

describe("Desktop workspace command profile", () => {
  it("allows development programs but never exposes a shell string entrypoint", () => {
    expect(DESKTOP_WORKSPACE_COMMAND_PROGRAMS).toContain("node")
    expect(DESKTOP_WORKSPACE_COMMAND_PROGRAMS).toContain("git")
    expect(DESKTOP_WORKSPACE_COMMAND_PROGRAMS).toContain("pnpm")
    expect(DESKTOP_WORKSPACE_COMMAND_PROGRAMS).not.toContain("sh")
    expect(DESKTOP_WORKSPACE_COMMAND_PROGRAMS).not.toContain("bash")
    expect(DESKTOP_WORKSPACE_COMMAND_PROGRAMS).not.toContain("zsh")
  })
})
