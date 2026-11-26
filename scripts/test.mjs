#!/usr/bin/env node
import { fileURLToPath } from "node:url"
import { dirname } from "node:path"
import { availableParallelism, totalmem } from "node:os"
import { runProcessStep } from "./process-step.mjs"

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))
const defaultConcurrency = resolveTestConcurrency()

if (import.meta.main) {
  await runWorkspaceTests({
    env: process.env,
    vitestArgs: process.argv.slice(2)
  })
  console.log("\nwanex package tests passed")
}

export function createWorkspaceTestSteps(options = {}) {
  const workerBudget = options.workerBudget ?? defaultConcurrency.workerBudget
  const workspaceConcurrency = options.workspaceConcurrency ??
    Math.min(4, workerBudget)
  assertPositiveInteger(workerBudget, "test worker budget")
  assertPositiveInteger(workspaceConcurrency, "workspace test concurrency")
  const vitestArgs = options.vitestArgs ?? []
  const singlePackageVitestArgs = withDefaultPackageWorkerLimit(vitestArgs, workerBudget)
  const parallelVitestArgs = withDefaultPackageWorkerLimit(vitestArgs,
    Math.max(1, Math.floor(workerBudget / workspaceConcurrency)))
  return [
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
        ...singlePackageVitestArgs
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
        ...singlePackageVitestArgs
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
        `--concurrency-limit=${workspaceConcurrency}`,
        "--no-cache",
        "test",
        ...parallelVitestArgs
      ],
      env: {
        WANEX_SKIP_SYSTEM_SERVICE_BUILD: "1"
      }
    }
  ]
}

export async function runWorkspaceTests(options = {}) {
  const env = options.env ?? process.env
  const vitestArgs = options.vitestArgs ?? []
  const workspaceConcurrency = parseWorkspaceTestConcurrency(
    env.WANEX_TEST_CONCURRENCY
  )

  for (const step of createWorkspaceTestSteps({
    vitestArgs,
    workspaceConcurrency
  })) {
    await runProcessStep(step, {
      cwd: rootDir,
      env: {
        ...env,
        ...(step.env ?? {})
      }
    })
  }
}

export function parseWorkspaceTestConcurrency(value) {
  if (value === undefined || value === "") return defaultConcurrency.workspaceConcurrency
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error("WANEX_TEST_CONCURRENCY must be a positive integer")
  }
  const concurrency = Number(value)
  if (!Number.isSafeInteger(concurrency)) throw new Error("WANEX_TEST_CONCURRENCY must be a positive integer")
  return concurrency
}

/** One nested-parallelism budget; keep capacity available for the user's other work. */
export function resolveTestConcurrency(options = {}) {
  const parallelism = options.parallelism ?? availableParallelism()
  const memoryBytes = options.memoryBytes ?? totalmem()
  assertPositiveInteger(parallelism, "available CPU parallelism")
  assertPositiveInteger(memoryBytes, "available memory budget")
  const workerBudget = Math.max(1, Math.min(8, Math.floor(parallelism / 2),
    Math.floor(memoryBytes / (2 * 1024 ** 3))))
  return { workerBudget, workspaceConcurrency: Math.min(4, workerBudget) }
}

function withDefaultPackageWorkerLimit(vitestArgs, workers) {
  if (vitestArgs.some((arg) =>
    arg === "--maxWorkers" || arg.startsWith("--maxWorkers=")
  )) {
    return [...vitestArgs]
  }
  return [`--maxWorkers=${workers}`, ...vitestArgs]
}

function assertPositiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`)
  }
}
