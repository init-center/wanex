#!/usr/bin/env node
import { fileURLToPath } from "node:url"
import { dirname } from "node:path"
import {
  assertPositiveInteger,
  parsePositiveIntEnv,
  resolveCpuMemoryConcurrency
} from "./concurrency.mjs"
import { runProcessStep } from "./process-step.mjs"
import { ensureBrowserAssetsBuilt } from "./ensure-browser-assets.mjs"

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))
const defaultConcurrency = resolveTestConcurrency()
const VALID_SHARDS = new Set(["all", "runtime", "assistant-host", "packages"])

if (import.meta.main) {
  const parsed = parseTestRunnerArgs(process.argv.slice(2))
  await runWorkspaceTests({
    env: process.env,
    shard: parsed.shard,
    vitestArgs: parsed.vitestArgs
  })
  console.log(
    parsed.shard === "all"
      ? "\nwanex package tests passed"
      : `\nwanex package tests (${parsed.shard} shard) passed`
  )
}

export function parseTestRunnerArgs(args) {
  let shard = "all"
  const vitestArgs = []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === "--shard") {
      const value = args[index + 1]
      if (value === undefined || !VALID_SHARDS.has(value)) {
        throw new Error(
          `unknown test shard: ${String(value)}; use all|runtime|assistant-host|packages`
        )
      }
      shard = value
      index += 1
      continue
    }
    vitestArgs.push(arg)
  }
  return { shard, vitestArgs }
}

export function createWorkspaceTestSteps(options = {}) {
  const shard = options.shard ?? "all"
  if (!VALID_SHARDS.has(shard)) {
    throw new Error(
      `unknown test shard: ${String(shard)}; use all|runtime|assistant-host|packages`
    )
  }
  const workerBudget = options.workerBudget ?? defaultConcurrency.workerBudget
  const workspaceConcurrency = options.workspaceConcurrency ?? workerBudget
  const skipSystemServiceBuild = options.skipSystemServiceBuild ?? false
  assertPositiveInteger(workerBudget, "test worker budget")
  assertPositiveInteger(workspaceConcurrency, "workspace test concurrency")
  const vitestArgs = options.vitestArgs ?? []
  const singlePackageVitestArgs = withDefaultPackageWorkerLimit(
    vitestArgs,
    workerBudget
  )
  const parallelWorkers = workerBudget <= 2
    ? 1
    : Math.min(
        workerBudget,
        Math.max(2, Math.floor(workerBudget / workspaceConcurrency))
      )
  const parallelVitestArgs = withDefaultPackageWorkerLimit(
    vitestArgs,
    parallelWorkers
  )

  const steps = []
  if (!skipSystemServiceBuild) {
    steps.push({
      name: "System service binary",
      command: "cargo",
      args: ["build", "-p", "wanex-system-service"]
    })
  }
  if (shard === "all" || shard === "runtime") {
    steps.push({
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
    })
  }
  if (shard === "all" || shard === "assistant-host") {
    steps.push(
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
      }
    )
  }
  if (shard === "all" || shard === "packages") {
    steps.push({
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
        `--concurrency-limit=${workspaceConcurrency}`,
        "--no-cache",
        "test",
        ...parallelVitestArgs
      ],
      env: {
        WANEX_SKIP_SYSTEM_SERVICE_BUILD: "1"
      }
    })
  }
  return steps
}

export async function runWorkspaceTests(options = {}) {
  const env = options.env ?? process.env
  const shard = options.shard ?? "all"
  const vitestArgs = options.vitestArgs ?? []
  const workspaceConcurrency = parseWorkspaceTestConcurrency(
    env.WANEX_TEST_CONCURRENCY
  )
  const skipSystemServiceBuild = env.WANEX_SKIP_SYSTEM_SERVICE_BUILD === "1"

  if (shard !== "runtime") {
    await ensureBrowserAssetsBuilt({ env })
  }

  for (const step of createWorkspaceTestSteps({
    shard,
    vitestArgs,
    workspaceConcurrency,
    skipSystemServiceBuild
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
  return parsePositiveIntEnv(
    value,
    defaultConcurrency.workspaceConcurrency,
    "WANEX_TEST_CONCURRENCY"
  )
}

/** Use full available CPU parallelism bounded only by an OOM-safe memory budget. */
export function resolveTestConcurrency(options = {}) {
  const workerBudget = resolveCpuMemoryConcurrency({
    ...options,
    bytesPerWorker: 2 * 1024 ** 3
  })
  return { workerBudget, workspaceConcurrency: workerBudget }
}

function withDefaultPackageWorkerLimit(vitestArgs, workers) {
  if (vitestArgs.some((arg) =>
    arg === "--maxWorkers" || arg.startsWith("--maxWorkers=")
  )) {
    return [...vitestArgs]
  }
  return [`--maxWorkers=${workers}`, ...vitestArgs]
}
