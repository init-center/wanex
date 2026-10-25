import { describe, expect, it } from "vite-plus/test"
import {
  parseWorkspaceTaskProfile,
  parseWorkspaceTaskProfileJson,
  workspaceTaskProfileDigest
} from "../../src/tasks/profile.js"

const profile = {
  version: 1 as const,
  materialize: {
    copy: [".env.local", "config/local.*"],
    reuse: ["node_modules", ".cache"]
  },
  prepare: [{ program: "pnpm", args: ["install", "--frozen-lockfile"], timeoutMs: 120_000 }],
  verify: [{ program: "pnpm", args: ["test"] }],
  preview: {
    provider: "web" as const,
    launch: { program: "pnpm", args: ["dev"], cwd: ".", required: true },
    readinessPath: "/"
  }
}

describe("Workspace task profile", () => {
  it("accepts an empty profile and a bounded language-neutral profile", () => {
    expect(parseWorkspaceTaskProfile({ version: 1 })).toEqual({ version: 1 })
    const parsed = parseWorkspaceTaskProfile(profile)
    expect(parsed).toEqual(profile)
    expect(Object.isFrozen(parsed)).toBe(true)
    expect(Object.isFrozen(parsed.prepare)).toBe(true)
    expect(workspaceTaskProfileDigest(parsed)).toMatch(/^[0-9a-f]{64}$/)
    expect(workspaceTaskProfileDigest(parsed)).toBe(workspaceTaskProfileDigest(parseWorkspaceTaskProfile(profile)))
  })

  it("rejects shell expressions, escaping paths and unexpected fields", () => {
    expect(() => parseWorkspaceTaskProfile({ version: 1, unknown: true })).toThrow("unknown field")
    expect(() => parseWorkspaceTaskProfile({ version: 1, prepare: [{ program: "sh -c echo" }] })).toThrow("executable alias")
    expect(() => parseWorkspaceTaskProfile({ version: 1, prepare: [{ program: "pnpm", cwd: "../outside" }] })).toThrow("project-relative")
    expect(() => parseWorkspaceTaskProfile({ version: 1, materialize: { copy: ["/etc/passwd"] } })).toThrow("project-relative pattern")
    expect(() => parseWorkspaceTaskProfile({ version: 1, materialize: { copy: ["../secret"] } })).toThrow("project-relative pattern")
    expect(() => parseWorkspaceTaskProfile({ version: 1, materialize: { copy: [".git/config"] } })).toThrow("project-relative pattern")
    expect(() => parseWorkspaceTaskProfile({ version: 1, materialize: { copy: ["config/**"] } })).toThrow("project-relative pattern")
    expect(() => parseWorkspaceTaskProfile({ version: 1, materialize: { copy: [".env", ".env"] } })).toThrow("duplicate")
    expect(() => parseWorkspaceTaskProfile({ version: 1, materialize: { copy: [".env"], reuse: [".env"] } })).toThrow("must not overlap")
  })

  it("rejects invalid command and preview bounds", () => {
    expect(() => parseWorkspaceTaskProfile({ version: 1, prepare: [{ program: "pnpm", timeoutMs: 99 }] })).toThrow("between 100")
    expect(() => parseWorkspaceTaskProfile({ version: 1, prepare: [{ program: "pnpm", args: ["bad\narg"] }] })).toThrow("control characters")
    expect(() => parseWorkspaceTaskProfile({ version: 1, verify: Array.from({ length: 33 }, () => ({ program: "pnpm" })) })).toThrow("at most 32")
    expect(() => parseWorkspaceTaskProfile({ version: 1, preview: { provider: "none", launch: { program: "pnpm" } } })).toThrow("requires a preview provider")
    expect(() => parseWorkspaceTaskProfile({ version: 1, preview: { provider: "web", readinessPath: "health" } })).toThrow("single-slash HTTP path")
    expect(() => parseWorkspaceTaskProfile({ version: 1, preview: { provider: "web", readinessPath: "//outside" } })).toThrow("single-slash HTTP path")
  })

  it("validates JSON size, syntax and UTF-8 surrogate handling", () => {
    expect(parseWorkspaceTaskProfileJson('{"version":1}')).toEqual({ version: 1 })
    expect(() => parseWorkspaceTaskProfileJson("{")).toThrow("not valid JSON")
    expect(() => parseWorkspaceTaskProfileJson(" ".repeat(64 * 1024 + 1))).toThrow("exceeds")
  })
})
