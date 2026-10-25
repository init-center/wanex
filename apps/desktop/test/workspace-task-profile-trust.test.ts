import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import type { WorkspaceTaskProfile } from "@wanex/assistant-host"
import {
  createDesktopWorkspaceTaskProfilePolicy,
  formatWorkspaceTaskProfileTrustDetail,
  type WorkspaceTaskProfileTrustRequest
} from "../src/workspace-task-profile-trust.js"

const directories: string[] = []

afterEach(async () => {
  while (directories.length > 0) await rm(directories.pop()!, { recursive: true, force: true })
})

describe("Desktop Workspace task profile trust", () => {
  it("persists one project identity trust across profile and root-ID changes", async () => {
    const directory = await temporary()
    const filePath = join(directory, "trust.json")
    const confirm = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true)
    const policy = createDesktopWorkspaceTaskProfilePolicy({ filePath, confirm })
    const request = trustRequest(profile())

    await expect(policy.authorize(request)).resolves.toBe(false)
    await expect(policy.authorize(request)).resolves.toBe(true)
    await expect(policy.authorize(request)).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(JSON.parse(await readFile(filePath, "utf8"))).toMatchObject({
      version: 2,
      entries: [{
        rootId: "root-project",
        rootPath: "/workspace/project",
        device: "10",
        inode: "20"
      }]
    })

    const changedProfile = trustRequest(profile({ verify: [{ program: "node", args: ["test.js"] }] }), "b".repeat(64))
    await expect(policy.authorize(changedProfile)).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)
    await expect(policy.authorize({
      ...changedProfile,
      rootId: "root-renamed"
    })).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)
    await expect(policy.authorize({
      ...changedProfile,
      rootPath: "/workspace/other"
    })).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledTimes(3)
    await expect(policy.authorize({
      ...changedProfile,
      inode: "21"
    })).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledTimes(4)
  })

  it("fails closed for malformed trust files and limits executable aliases", async () => {
    const directory = await temporary()
    const filePath = join(directory, "trust.json")
    await writeFile(filePath, JSON.stringify({
      version: 2,
      entries: [{ rootId: "root-project", rootPath: "/workspace/project", device: "10", inode: "20", approvedAt: "bad" }]
    }))
    const confirm = vi.fn(async () => false)
    const policy = createDesktopWorkspaceTaskProfilePolicy({ filePath, confirm })

    expect(policy.allowedPrograms.has("node")).toBe(true)
    expect(policy.allowedPrograms.has("sh")).toBe(false)
    await expect(policy.authorize(trustRequest(profile()))).resolves.toBe(false)
    expect(confirm).toHaveBeenCalledOnce()
  })

  it("formats bounded command and file review text without exposing obvious secrets", () => {
    const request = trustRequest(profile({
      materialize: { copy: [".env.local"], reuse: ["node_modules"] },
      prepare: [{ program: "node", args: ["build.js", "--token", "secret-value", "--password=other-secret"] }],
      preview: {
        provider: "web",
        launch: { program: "node", args: ["server.js", "{port}"] }
      }
    }))
    const detail = formatWorkspaceTaskProfileTrustDetail(request, {
      project: "Project",
      commands: "Commands",
      copy: "Copy",
      reuse: "Reuse",
      digest: "Digest",
      invalidation: "Invalidation"
    })
    expect(detail).toContain("Project: /workspace/project")
    expect(detail).toContain("node build.js --token [redacted] --password=[redacted]")
    expect(detail).toContain("node server.js {port}")
    expect(detail).toContain("Copy: .env.local")
    expect(detail).toContain("Reuse: node_modules")
    expect(detail).not.toContain("secret-value")
    expect(detail).not.toContain("other-secret")
  })
})

function profile(overrides: Partial<WorkspaceTaskProfile> = {}): WorkspaceTaskProfile {
  return {
    version: 1,
    prepare: [{ program: "node", args: ["prepare.js"] }],
    ...overrides
  }
}

function trustRequest(taskProfile: WorkspaceTaskProfile, digest = "a".repeat(64)): WorkspaceTaskProfileTrustRequest {
  return {
    profile: taskProfile,
    digest,
    rootId: "root-project",
    rootPath: "/workspace/project",
    device: "10",
    inode: "20"
  }
}

async function temporary(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "wanex-task-profile-trust-"))
  directories.push(directory)
  return directory
}
