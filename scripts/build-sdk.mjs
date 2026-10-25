#!/usr/bin/env node
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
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
if (options.clean) {
  await rm(stagingRoot, { recursive: true, force: true })
}
await mkdir(stagingRoot, { recursive: true })

for (const packageInfo of selected) {
  await buildPackage({ packageInfo, policy, stagingRoot })
}

console.log(`SDK staging built: ${selected.length} packages`)

async function buildPackage(request) {
  const stagingDir = join(
    request.stagingRoot,
    encodedPackageName(request.packageInfo.name)
  )
  await rm(stagingDir, { recursive: true, force: true })
  await mkdir(join(stagingDir, "dist"), { recursive: true })
  for (const entry of request.packageInfo.entries) {
    await buildNode({
      cwd: workspaceRoot,
      entry: { [entry.artifactPath]: resolve(request.packageInfo.packageDir, entry.sourceTarget) },
      outDir: join(stagingDir, "dist"),
      platform: request.packageInfo.platform,
      target: request.packageInfo.platform === "node" ? "node24" : "es2022",
      external: (id) => artifactBareImportIsExternal(id, request.policy),
      tsconfig: join(request.packageInfo.packageDir, "tsconfig.json"),
      deps: { neverBundle: true, alwaysBundle: ["@wanex/protocol"], dts: { alwaysBundle: ["@wanex/protocol"] } },
      dts: { generator: "tsc", compilerOptions: { rootDir: workspaceRoot, noEmit: false, stripInternal: true, skipLibCheck: true, paths: { "@wanex/protocol": [join(workspaceRoot, "packages/protocol/src/index.ts")] } } },
    })
  }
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
  console.log(`${request.packageInfo.name}: ${request.packageInfo.entries.length} entries`)
}

async function assertNoInternalProtocol(stagingDir) {
  const files = await import("node:fs/promises").then(({ readdir }) =>
    readdir(join(stagingDir, "dist"), { recursive: true, withFileTypes: true })
  )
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
    throw new Error(`unknown build-sdk argument: ${String(arg)}`)
  }
  return { clean, packages: [...new Set(packages)] }
}
