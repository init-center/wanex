#!/usr/bin/env node
import { execFile } from "node:child_process"
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import {
  resolveCpuMemoryConcurrency,
  runWithConcurrency
} from "./concurrency.mjs"
import { buildNode } from "./toolchain/node-build.mjs"
import {
  artifactBareImportIsExternal,
  createStagingManifest,
  encodedPackageName,
  isAbsoluteModuleId,
  loadSdkDistributionPolicy,
  workspaceRoot
} from "./sdk/distribution-policy.mjs"
import { extractModuleSpecifiers } from "./sdk/artifact-policy.mjs"

const execFileAsync = promisify(execFile)
const scriptPath = fileURLToPath(import.meta.url)
// rolldown-plugin-dts retains TypeScript program state across build() calls in
// one process; isolate entries into small worker batches so CI stays well below
// Node's default 2 GB heap limit.
const MAX_ENTRIES_PER_WORKER = 4

const options = parseArgs(process.argv.slice(2))
const policy = await loadSdkDistributionPolicy()
const selected = options.packages.length === 0
  ? policy.packages
  : policy.packages.filter((item) => options.packages.includes(item.name))
if (selected.length !== (options.packages.length === 0
  ? policy.packages.length
  : options.packages.length)) {
  const selectedNames = new Set(selected.map((item) => item.name))
  const missing = options.packages.filter((name) => !selectedNames.has(name))
  throw new Error(`unknown SDK package: ${missing.join(", ")}`)
}

const stagingRoot = join(policy.outputDir, "staging")
if (options.worker) {
  if (selected.length !== 1) {
    throw new Error("--worker requires exactly one --package")
  }
  const packageInfo = selected[0]
  const start = options.entryStart ?? 0
  const count = options.entryCount ?? packageInfo.entries.length - start
  if (start < 0 || count <= 0 || start + count > packageInfo.entries.length) {
    throw new Error(`invalid worker entry slice for ${packageInfo.name}: ${start}+${count}`)
  }
  const stagingDir = join(stagingRoot, encodedPackageName(packageInfo.name))
  await buildEntries({
    packageInfo,
    policy,
    stagingDir,
    entries: packageInfo.entries.slice(start, start + count)
  })
} else {
  if (options.clean) {
    await rm(stagingRoot, { recursive: true, force: true })
  }
  await mkdir(stagingRoot, { recursive: true })

  const batches = []
  for (const packageInfo of selected) {
    const stagingDir = join(stagingRoot, encodedPackageName(packageInfo.name))
    await rm(stagingDir, { recursive: true, force: true })
    await mkdir(join(stagingDir, "dist"), { recursive: true })
    for (
      let offset = 0;
      offset < packageInfo.entries.length;
      offset += MAX_ENTRIES_PER_WORKER
    ) {
      const count = Math.min(
        MAX_ENTRIES_PER_WORKER,
        packageInfo.entries.length - offset
      )
      batches.push({ packageInfo, offset, count })
    }
  }

  const concurrency = resolveCpuMemoryConcurrency({
    bytesPerWorker: Math.floor(1.5 * 1024 ** 3)
  })
  const outputs = await runWithConcurrency(batches, concurrency, async (batch) =>
    await execFileAsync(
      process.execPath,
      [
        scriptPath,
        "--worker",
        "--package",
        batch.packageInfo.name,
        "--entry-start",
        String(batch.offset),
        "--entry-count",
        String(batch.count)
      ],
      {
        cwd: workspaceRoot,
        maxBuffer: 30 * 1024 * 1024
      }
    )
  )
  for (const result of outputs) {
    if (result.stdout) process.stdout.write(result.stdout)
    if (result.stderr) process.stderr.write(result.stderr)
  }

  await runWithConcurrency(selected, concurrency, async (packageInfo) => {
    await finalizePackage({ packageInfo, stagingRoot })
  })
  for (const packageInfo of selected) {
    console.log(`${packageInfo.name}: ${packageInfo.entries.length} entries`)
  }

  console.log(`SDK staging built: ${selected.length} packages`)
}

async function finalizePackage(request) {
  const stagingDir = join(
    request.stagingRoot,
    encodedPackageName(request.packageInfo.name)
  )
  const manifest = createStagingManifest(request.packageInfo)
  await writeFile(
    join(stagingDir, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8"
  )
  await cp(
    join(request.packageInfo.packageDir, "README.md"),
    join(stagingDir, "README.md")
  )
  await assertNoInternalProtocol(stagingDir)
}

async function buildEntries(request) {
  for (const entry of request.entries) {
    await buildNode({
      cwd: workspaceRoot,
      entry: { [entry.artifactPath]: resolve(request.packageInfo.packageDir, entry.sourceTarget) },
      outDir: join(request.stagingDir, "dist"),
      platform: request.packageInfo.platform,
      target: request.packageInfo.platform === "node" ? "node24" : "es2022",
      external: (id) => artifactBareImportIsExternal(id, request.policy),
      tsconfig: join(request.packageInfo.packageDir, "tsconfig.json"),
      deps: { neverBundle: true, alwaysBundle: ["@wanex/protocol"], dts: { alwaysBundle: ["@wanex/protocol"] } },
      dts: { generator: "tsc", compilerOptions: { rootDir: workspaceRoot, noEmit: false, stripInternal: true, skipLibCheck: true, paths: { "@wanex/protocol": [join(workspaceRoot, "packages/protocol/src/index.ts")] } } },
    })
  }
}

async function assertNoInternalProtocol(stagingDir) {
  const files = await readdir(join(stagingDir, "dist"), {
    recursive: true,
    withFileTypes: true
  })
  for (const file of files) {
    if (!file.isFile() || (!file.name.endsWith(".js") && !file.name.endsWith(".d.ts"))) {
      continue
    }
    const path = join(file.parentPath, file.name)
    const content = await readFile(path, "utf8")
    if (
      /(?:\bfrom\s*|\bimport\s*\()\s*["']@wanex\/protocol(?:\/[^"']*)?["']/.test(
        content
      )
    ) {
      throw new Error(`internal protocol leaked into ${path}`)
    }
    if (
      content.includes(workspaceRoot) ||
      extractModuleSpecifiers(content).some((specifier) => isAbsoluteModuleId(specifier))
    ) {
      throw new Error(`absolute workspace path leaked into ${path}`)
    }
    if (/(?:packages|apps)[\\/]+[^\n"']+[\\/]+src[\\/]+/.test(content)) {
      throw new Error(`workspace source path leaked into ${path}`)
    }
  }
}

function parseArgs(args) {
  const packages = []
  let clean = true
  let worker = false
  let entryStart
  let entryCount
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === "--") continue
    if (arg === "--package") {
      const value = args[index + 1]
      if (value === undefined) throw new Error("--package requires a value")
      packages.push(value)
      index += 1
      continue
    }
    if (arg === "--no-clean") {
      clean = false
      continue
    }
    if (arg === "--worker") {
      worker = true
      continue
    }
    if (arg === "--entry-start") {
      entryStart = parseNonNegativeInt(args[index + 1], "--entry-start")
      index += 1
      continue
    }
    if (arg === "--entry-count") {
      entryCount = parseNonNegativeInt(args[index + 1], "--entry-count")
      index += 1
      continue
    }
    throw new Error(`unknown build-sdk argument: ${String(arg)}`)
  }
  return { clean, worker, entryStart, entryCount, packages: [...new Set(packages)] }
}

function parseNonNegativeInt(value, flag) {
  if (value === undefined || !/^[0-9]+$/.test(value)) {
    throw new Error(`${flag} requires a non-negative integer`)
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`${flag} exceeds safe integer bounds`)
  }
  return parsed
}
