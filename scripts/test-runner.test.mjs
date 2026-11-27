import { describe, expect, it } from "vite-plus/test"
import {
  createWorkspaceCheckSteps,
  parseWorkspaceCheckConcurrency,
  resolveCheckConcurrency
} from "./check.mjs"
import { runWithConcurrency } from "./concurrency.mjs"
import { createPackageTestSteps } from "./run-package-test.mjs"
import {
  createWorkspaceTestSteps,
  parseTestRunnerArgs,
  parseWorkspaceTestConcurrency,
  resolveTestConcurrency
} from "./test.mjs"

describe("workspace check runner", () => {
  it("uses full CPU concurrency bounded by memory without topological serialization", () => {
    const gib = 1024 ** 3
    expect(resolveCheckConcurrency({ parallelism: 4, memoryBytes: 16 * gib })).toBe(4)
    expect(resolveCheckConcurrency({ parallelism: 18, memoryBytes: 64 * gib })).toBe(18)
    expect(resolveCheckConcurrency({ parallelism: 16, memoryBytes: 4 * gib })).toBe(4)
    expect(resolveCheckConcurrency({ parallelism: 1, memoryBytes: gib })).toBe(1)
    expect(parseWorkspaceCheckConcurrency(undefined)).toBe(resolveCheckConcurrency())
    expect(parseWorkspaceCheckConcurrency("6")).toBe(6)
    expect(() => parseWorkspaceCheckConcurrency("0")).toThrow(
      "WANEX_CHECK_CONCURRENCY must be a positive integer"
    )
    expect(createWorkspaceCheckSteps({ concurrency: 6 })).toEqual([
      { name: "Root workspace check", command: "vp", args: ["check"] },
      {
        name: "Workspace package checks",
        command: "vp",
        args: [
          "run",
          "--filter",
          "@wanex/*",
          "--parallel",
          "--concurrency-limit=6",
          "--no-cache",
          "check"
        ]
      }
    ])
  })

  it("preserves result ordering in bounded concurrency pools", async () => {
    const results = await runWithConcurrency([30, 5, 15, 1], 2, async (delay, index) => {
      await new Promise((resolve) => setTimeout(resolve, delay))
      return `${index}:${delay}`
    })
    expect(results).toEqual(["0:30", "1:5", "2:15", "3:1"])
    await expect(runWithConcurrency([1], 0, async () => {})).rejects.toThrow(
      "concurrency must be a positive integer"
    )
  })
})

describe("workspace test runner", () => {
  it("builds once, isolates native packages, and runs the parallel package lane without topological caps", () => {
    const steps = createWorkspaceTestSteps({ workerBudget: 8 })

    expect(steps).toEqual([
      {
        name: "System service binary",
        command: "cargo",
        args: ["build", "-p", "wanex-system-service"]
      },
      {
        name: "Runtime package tests",
        command: "vp",
        args: [
          "run",
          "--filter",
          "@wanex/runtime",
          "--no-cache",
          "test",
          "--maxWorkers=8"
        ],
        env: {
          WANEX_SKIP_SYSTEM_SERVICE_BUILD: "1"
        }
      },
      {
        name: "Assistant Host package tests",
        command: "vp",
        args: [
          "run",
          "--filter",
          "@wanex/assistant-host",
          "--no-cache",
          "test",
          "--maxWorkers=8"
        ],
        env: {
          WANEX_SKIP_SYSTEM_SERVICE_BUILD: "1"
        }
      },
      {
        name: "Remote Host TLS conformance",
        command: "vp",
        args: ["run", "--no-cache", "test:remote-host-conformance"],
        env: {
          WANEX_SKIP_SYSTEM_SERVICE_BUILD: "1"
        }
      },
      {
        name: "Parallel package tests",
        command: "vp",
        args: [
          "run",
          "--filter",
          "@wanex/*",
          "--filter",
          "!@wanex/runtime",
          "--filter",
          "!@wanex/assistant-host",
          "--parallel",
          "--concurrency-limit=8",
          "--no-cache",
          "test",
          "--maxWorkers=2"
        ],
        env: {
          WANEX_SKIP_SYSTEM_SERVICE_BUILD: "1"
        }
      }
    ])
  })

  it("scales worker budget to full CPU parallelism bounded by memory", () => {
    const gib = 1024 ** 3
    expect(resolveTestConcurrency({ parallelism: 18, memoryBytes: 64 * gib })).toEqual({
      workerBudget: 18,
      workspaceConcurrency: 18
    })
    expect(resolveTestConcurrency({ parallelism: 4, memoryBytes: 16 * gib })).toEqual({
      workerBudget: 4,
      workspaceConcurrency: 4
    })
    expect(resolveTestConcurrency({ parallelism: 2, memoryBytes: 4 * gib })).toEqual({
      workerBudget: 2,
      workspaceConcurrency: 2
    })
    expect(resolveTestConcurrency({ parallelism: 16, memoryBytes: 4 * gib })).toEqual({
      workerBudget: 2,
      workspaceConcurrency: 2
    })
    expect(resolveTestConcurrency({ parallelism: 1, memoryBytes: gib })).toEqual({
      workerBudget: 1,
      workspaceConcurrency: 1
    })
    expect(() => resolveTestConcurrency({ parallelism: 0, memoryBytes: gib })).toThrow()
    expect(() => createWorkspaceTestSteps({ workerBudget: 0 })).toThrow()
    for (const workerBudget of [1, 2, 3, 4, 8, 18]) {
      const steps = createWorkspaceTestSteps({ workerBudget })
      const expectedParallelWorkers = workerBudget <= 2 ? 1 : 2
      expect(steps[1].args).toContain(`--maxWorkers=${workerBudget}`)
      expect(steps[2].args).toContain(`--maxWorkers=${workerBudget}`)
      expect(steps[4].args).toContain("--parallel")
      expect(steps[4].args).toContain(`--concurrency-limit=${workerBudget}`)
      expect(steps[4].args).toContain(`--maxWorkers=${expectedParallelWorkers}`)
    }
  })

  it("partitions workspace package test lanes cleanly across shards without omissions or duplicates", () => {
    expect(parseTestRunnerArgs([])).toEqual({ shard: "all", vitestArgs: [] })
    expect(parseTestRunnerArgs(["--shard", "runtime", "--reporter=dot"])).toEqual({
      shard: "runtime",
      vitestArgs: ["--reporter=dot"]
    })
    expect(() => parseTestRunnerArgs(["--shard", "unknown"])).toThrow("unknown test shard")

    const full = createWorkspaceTestSteps({ workerBudget: 4, skipSystemServiceBuild: true })
    const sharded = [
      ...createWorkspaceTestSteps({ shard: "runtime", workerBudget: 4, skipSystemServiceBuild: true }),
      ...createWorkspaceTestSteps({ shard: "assistant-host", workerBudget: 4, skipSystemServiceBuild: true }),
      ...createWorkspaceTestSteps({ shard: "packages", workerBudget: 4, skipSystemServiceBuild: true })
    ]
    expect(sharded).toEqual(full)
    expect(new Set(sharded.map((step) => step.name)).size).toBe(sharded.length)
  })

  it("forwards Vitest args to recursive package tests", () => {
    const steps = createWorkspaceTestSteps({
      workerBudget: 8,
      vitestArgs: ["--maxWorkers=1", "--runInBand"]
    })

    expect(steps[1].args).toEqual([
      "run",
      "--filter",
      "@wanex/runtime",
      "--no-cache",
      "test",
      "--maxWorkers=1",
      "--runInBand"
    ])
    expect(steps[2].args).toEqual([
      "run",
      "--filter",
      "@wanex/assistant-host",
      "--no-cache",
      "test",
      "--maxWorkers=1",
      "--runInBand"
    ])
    expect(steps[4].args).toEqual([
      "run",
      "--filter",
      "@wanex/*",
      "--filter",
      "!@wanex/runtime",
      "--filter",
      "!@wanex/assistant-host",
      "--parallel",
      "--concurrency-limit=8",
      "--no-cache",
      "test",
      "--maxWorkers=1",
      "--runInBand"
    ])
  })

  it("supports an explicit package concurrency budget", () => {
    const steps = createWorkspaceTestSteps({ workerBudget: 8, workspaceConcurrency: 2 })

    expect(steps[4].args).toContain("--concurrency-limit=2")
    expect(steps[4].args).toContain("--maxWorkers=4")
  })

  it("parses and validates the environment concurrency override", () => {
    expect(parseWorkspaceTestConcurrency(undefined)).toBe(resolveTestConcurrency().workspaceConcurrency)
    expect(parseWorkspaceTestConcurrency("")).toBe(resolveTestConcurrency().workspaceConcurrency)
    expect(parseWorkspaceTestConcurrency("3")).toBe(3)
    expect(() => parseWorkspaceTestConcurrency("0")).toThrow(
      "WANEX_TEST_CONCURRENCY must be a positive integer"
    )
    expect(() => parseWorkspaceTestConcurrency("999999999999999999999")).toThrow("WANEX_TEST_CONCURRENCY must be a positive integer")
    expect(() => parseWorkspaceTestConcurrency("2.5")).toThrow(
      "WANEX_TEST_CONCURRENCY must be a positive integer"
    )
  })

  it("forwards an explicit package worker budget without adding its own", () => {
    const steps = createWorkspaceTestSteps({
      workerBudget: 8,
      vitestArgs: ["--maxWorkers", "3"]
    })

    expect(steps[1].args).toEqual([
      "run",
      "--filter",
      "@wanex/runtime",
      "--no-cache",
      "test",
      "--maxWorkers",
      "3"
    ])
    expect(steps[2].args).toEqual([
      "run",
      "--filter",
      "@wanex/assistant-host",
      "--no-cache",
      "test",
      "--maxWorkers",
      "3"
    ])
    expect(steps[4].args).toEqual([
      "run",
      "--filter",
      "@wanex/*",
      "--filter",
      "!@wanex/runtime",
      "--filter",
      "!@wanex/assistant-host",
      "--parallel",
      "--concurrency-limit=8",
      "--no-cache",
      "test",
      "--maxWorkers",
      "3"
    ])
  })
})
describe("package test runner", () => {
  it("keeps direct package tests self-sufficient", () => {
    expect(createPackageTestSteps()).toEqual([
      {
        name: "System service binary",
        command: "cargo",
        args: ["build", "-p", "wanex-system-service"]
      },
      {
        name: "Package Vitest",
        command: "vp",
        args: ["test", "run"]
      }
    ])
  })

  it("skips repeated builds when the workspace runner prepared the binary", () => {
    expect(
      createPackageTestSteps({
        skipSystemServiceBuild: true,
        vitestArgs: ["--maxWorkers=1"]
      })
    ).toEqual([
      {
        name: "Package Vitest",
        command: "vp",
        args: ["test", "run", "--maxWorkers=1"]
      }
    ])
  })
})
