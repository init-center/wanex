import { describe, expect, it } from "vite-plus/test"
import { createPackageTestSteps } from "./run-package-test.mjs"
import {
  createWorkspaceTestSteps,
  parseWorkspaceTestConcurrency
} from "./test.mjs"

describe("workspace test runner", () => {
  it("builds once, isolates native packages, and bounds the parallel package lane", () => {
    const steps = createWorkspaceTestSteps()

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
          "test"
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
          "--maxWorkers=1"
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
          "--concurrency-limit=2",
          "--no-cache",
          "test",
          "--maxWorkers=1"
        ],
        env: {
          WANEX_SKIP_SYSTEM_SERVICE_BUILD: "1"
        }
      }
    ])
  })

  it("forwards Vitest args to recursive package tests", () => {
    const steps = createWorkspaceTestSteps({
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
      "--concurrency-limit=2",
      "--no-cache",
      "test",
      "--maxWorkers=1",
      "--runInBand"
    ])
  })

  it("supports an explicit package concurrency budget", () => {
    const steps = createWorkspaceTestSteps({ workspaceConcurrency: 4 })

    expect(steps[4].args).toContain("--concurrency-limit=4")
  })

  it("parses and validates the environment concurrency override", () => {
    expect(parseWorkspaceTestConcurrency(undefined)).toBe(2)
    expect(parseWorkspaceTestConcurrency("")).toBe(2)
    expect(parseWorkspaceTestConcurrency("3")).toBe(3)
    expect(() => parseWorkspaceTestConcurrency("0")).toThrow(
      "WANEX_TEST_CONCURRENCY must be a positive integer"
    )
    expect(() => parseWorkspaceTestConcurrency("2.5")).toThrow(
      "WANEX_TEST_CONCURRENCY must be a positive integer"
    )
  })

  it("forwards an explicit package worker budget without adding its own", () => {
    const steps = createWorkspaceTestSteps({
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
      "--concurrency-limit=2",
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
