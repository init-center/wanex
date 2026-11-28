import { describe, expect, it, vi } from "vite-plus/test"
import type { LocalConfigurationPort, WorkspaceTaskProfile } from "@wanex/assistant-host"
import type { JsonValue } from "@wanex/protocol"
import {
  createDesktopWorkspaceTaskProfilePolicy,
  formatWorkspaceTaskProfileTrustDetail,
  type WorkspaceTaskProfileTrustRequest
} from "../src/workspace-task-profile-trust.js"

const TRUST_KEY = "desktop.workspace_task_profile_trust.v2"

describe("Desktop Workspace task profile trust", () => {
  it("persists one project identity trust in SQLite configuration across profile and root-ID changes", async () => {
    const { configuration, values } = createInMemoryConfiguration()
    const confirm = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true)
    const policy = createDesktopWorkspaceTaskProfilePolicy({ configuration, confirm })
    const request = trustRequest(profile())

    await expect(policy.authorize(request)).resolves.toBe(false)
    await expect(policy.authorize(request)).resolves.toBe(true)
    await expect(policy.authorize(request)).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(values.get(TRUST_KEY)?.value).toMatchObject({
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

  it("fails closed for malformed config entries and recovers cleanly after a transient persistence failure", async () => {
    const { configuration, setFailNextWrite } = createInMemoryConfiguration({
      [TRUST_KEY]: {
        version: 2,
        entries: [{ rootId: "root-project", rootPath: "/workspace/project", device: "10", inode: "20", approvedAt: "bad" }]
      }
    })
    const confirm = vi.fn(async () => false)
    const policy = createDesktopWorkspaceTaskProfilePolicy({ configuration, confirm })

    expect(policy.allowedPrograms.has("node")).toBe(true)
    expect(policy.allowedPrograms.has("sh")).toBe(false)
    await expect(policy.authorize(trustRequest(profile()))).resolves.toBe(false)
    expect(confirm).toHaveBeenCalledOnce()

    // Verify a failed write does not poison subsequent trust approvals.
    const approveConfirm = vi.fn(async () => true)
    const retryPolicy = createDesktopWorkspaceTaskProfilePolicy({
      configuration,
      confirm: approveConfirm
    })
    setFailNextWrite(true)
    await expect(retryPolicy.authorize(trustRequest(profile()))).rejects.toThrow("transient storage failure")
    await expect(retryPolicy.authorize(trustRequest(profile()))).resolves.toBe(true)
    await expect(retryPolicy.authorize(trustRequest(profile()))).resolves.toBe(true)
    expect(approveConfirm).toHaveBeenCalledTimes(2)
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

function createInMemoryConfiguration(initial: Readonly<Record<string, JsonValue>> = {}) {
  const values = new Map<string, { value: JsonValue; revision: number }>()
  for (const [key, value] of Object.entries(initial)) {
    values.set(key, { value, revision: 1 })
  }
  let failNextWrite = false
  const entryOf = (key: string) => {
    const entry = values.get(key)
    return entry === undefined
      ? null
      : { key, value: entry.value, revision: entry.revision, updatedAt: 0 }
  }
  const configuration: LocalConfigurationPort = {
    async getConfig(key) {
      return values.get(key)?.value ?? null
    },
    async getConfigEntry(key) {
      return entryOf(key)
    },
    async listConfigEntries(request) {
      return [...values.keys()]
        .filter((key) => key.startsWith(request.prefix))
        .sort()
        .map((key) => entryOf(key)!)
    },
    async compareAndApplyConfigMutations(request) {
      if (failNextWrite) {
        failNextWrite = false
        throw new Error("transient storage failure")
      }
      for (const cond of request.conditions) {
        const current = entryOf(cond.key)
        const actual = current?.revision ?? null
        if (actual !== cond.expectedRevision) {
          return {
            kind: "conflict",
            conflicts: [{
              key: cond.key,
              expectedRevision: cond.expectedRevision,
              current
            }]
          }
        }
      }
      const entries = []
      for (const put of request.puts) {
        const prev = values.get(put.key)?.revision ?? 0
        values.set(put.key, { value: put.value, revision: prev + 1 })
        entries.push(entryOf(put.key)!)
      }
      for (const del of request.deletes) values.delete(del)
      return { kind: "applied", entries }
    }
  }
  return {
    configuration,
    values,
    setFailNextWrite(flag: boolean) {
      failNextWrite = flag
    }
  }
}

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
