#!/usr/bin/env node
import { fileURLToPath } from "node:url"
import { dirname } from "node:path"
import {
  assertPositiveInteger,
  parsePositiveIntEnv,
  resolveCpuMemoryConcurrency
} from "./concurrency.mjs"
import { runProcessStep } from "./process-step.mjs"

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))
const defaultCheckConcurrency = resolveCheckConcurrency()

if (import.meta.main) {
  await runWorkspaceChecks({ env: process.env })
}

export function resolveCheckConcurrency(options = {}) {
  return resolveCpuMemoryConcurrency({
    ...options,
    bytesPerWorker: 1024 ** 3
  })
}

export function parseWorkspaceCheckConcurrency(value) {
  return parsePositiveIntEnv(
    value,
    defaultCheckConcurrency,
    "WANEX_CHECK_CONCURRENCY"
  )
}

export function createWorkspaceCheckSteps(options = {}) {
  const concurrency = options.concurrency ?? defaultCheckConcurrency
  assertPositiveInteger(concurrency, "workspace check concurrency")
  return [
    {
      name: "Root workspace check",
      command: "vp",
      args: ["check"]
    },
    {
      name: "Workspace package checks",
      command: "vp",
      args: [
        "run",
        "--filter",
        "@wanex/*",
        "--parallel",
        `--concurrency-limit=${concurrency}`,
        "--no-cache",
        "check"
      ]
    }
  ]
}

export async function runWorkspaceChecks(options = {}) {
  const env = options.env ?? process.env
  const concurrency = parseWorkspaceCheckConcurrency(
    env.WANEX_CHECK_CONCURRENCY
  )
  for (const step of createWorkspaceCheckSteps({ concurrency })) {
    await runProcessStep(step, { cwd: rootDir, env })
  }
}
