import { describe, expect, it } from "vite-plus/test"
import { createPackageTestSteps } from "./run-package-test.mjs"
import {
  createWorkspaceTestSteps,
  parseWorkspaceTestConcurrency,
  resolveTestConcurrency
} from "./test.mjs"

describe("workspace test runner", () => {
  it("builds once, isolates native packages, and bounds the parallel package lane", () => {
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
          "--concurrency-limit=4",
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

  it("adapts one worker budget to CPU and memory without multiplying nested defaults", () => {
    const gib = 1024 ** 3
    expect(resolveTestConcurrency({ parallelism: 18, memoryBytes: 64 * gib })).toEqual({ workerBudget: 8, workspaceConcurrency: 4 })
    expect(resolveTestConcurrency({ parallelism: 2, memoryBytes: 4 * gib })).toEqual({ workerBudget: 1, workspaceConcurrency: 1 })
    expect(resolveTestConcurrency({ parallelism: 16, memoryBytes: 4 * gib })).toEqual({ workerBudget: 2, workspaceConcurrency: 2 })
    expect(resolveTestConcurrency({ parallelism: 1, memoryBytes: gib })).toEqual({ workerBudget: 1, workspaceConcurrency: 1 })
    expect(() => resolveTestConcurrency({ parallelism: 0, memoryBytes: gib })).toThrow()
    expect(() => createWorkspaceTestSteps({ workerBudget: 0 })).toThrow()
    for (const workerBudget of [1, 2, 3, 4, 8]) {
      const steps = createWorkspaceTestSteps({ workerBudget })
      const packages = Math.min(4, workerBudget)
      expect(steps[1].args).toContain(`--maxWorkers=${workerBudget}`)
      expect(steps[2].args).toContain(`--maxWorkers=${workerBudget}`)
      expect(steps[4].args).toContain(`--concurrency-limit=${packages}`)
      expect(steps[4].args).toContain(`--maxWorkers=${Math.max(1, Math.floor(workerBudget / packages))}`)
    }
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
      "--concurrency-limit=4",
      "--no-cache",
      "test",
      "--maxWorkers=1",
      "--runInBand"
    ])
  })

  it("supports an explicit package concurrency budget", () => {
    const steps = createWorkspaceTestSteps({ workerBudget: 8, workspaceConcurrency: 3 })

    expect(steps[4].args).toContain("--concurrency-limit=3")
    expect(steps[4].args).toContain("--maxWorkers=2")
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
      "--concurrency-limit=4",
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
