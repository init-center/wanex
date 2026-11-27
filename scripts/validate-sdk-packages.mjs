#!/usr/bin/env node
import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import {
  resolveCpuMemoryConcurrency,
  runWithConcurrency
} from "./concurrency.mjs"
import { resolvePackageBinary } from "./process-step.mjs"
import { loadSdkDistributionPolicy, workspaceRoot } from "./sdk/distribution-policy.mjs"

const execFileAsync = promisify(execFile)
const policy = await loadSdkDistributionPolicy()
const report = JSON.parse(await readFile(
  join(policy.outputDir, "reports/artifacts.json"),
  "utf8"
))
const publintBin = resolvePackageBinary("publint", "publint")
const attwBin = resolvePackageBinary("@arethetypeswrong/cli", "attw")
const tasks = report.packages.flatMap((artifact) => {
  const tarball = join(policy.outputDir, "tarballs", artifact.filename)
  return [
    {
      package: artifact.name,
      name: "publint",
      command: process.execPath,
      args: [publintBin, "run", tarball, "--strict"]
    },
    {
      package: artifact.name,
      name: "attw",
      command: process.execPath,
      args: [attwBin, tarball, "--profile", "esm-only", "--quiet"]
    }
  ]
})

const concurrency = resolveCpuMemoryConcurrency({
  bytesPerWorker: 512 * 1024 ** 2
})
const results = await runWithConcurrency(tasks, concurrency, async (validation) => {
  try {
    await execFileAsync(validation.command, validation.args, {
      cwd: workspaceRoot,
      maxBuffer: 10 * 1024 * 1024
    })
    return null
  } catch (error) {
    return {
      package: validation.package,
      validator: validation.name,
      message: error.stderr || error.stdout || error.message
    }
  }
})
const failures = results.filter((item) => item !== null)
for (const artifact of report.packages) {
  console.log(`${artifact.name}: publint + attw`)
}

console.log(`SDK package validation failures: ${failures.length}`)
if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`${failure.package} ${failure.validator}: ${failure.message}`)
  }
  process.exitCode = 1
}
