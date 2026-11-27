#!/usr/bin/env node
import { readFile, stat } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import { repositoryRelativePath } from "./audit/repository-path.mjs"
import { findWorkspacePackageJsons } from "./audit/workspace-manifests.mjs"
import { findManifestDependencyViolations } from "./audit/public-contracts/manifest-dependency-policy.mjs"
import {
  facadeApiContract,
  findFacadeApiViolations
} from "./audit/public-contracts/facade-api-policy.mjs"
import {
  findPackageRoleCoverageViolations,
  findPackageRoleDependencyViolations
} from "./audit/public-contracts/package-role-policy.mjs"
import { findProtocolExportGraphViolations } from "./audit/public-contracts/protocol-export-graph.mjs"
import { findProtocolSourcePolicyViolations } from "./audit/public-contracts/protocol-source-policy.mjs"
import { findForbiddenSourceImports } from "./audit/public-contracts/source-import-policy.mjs"

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))
const docsPath = join(rootDir, "docs/architecture/public-contracts.md")
const protocolSourceDir = join(rootDir, "packages/protocol/src")
const packageRolesPath = join(rootDir, "docs/architecture/package-roles.json")
const json = process.argv.includes("--json")

const packageJsonPaths = await findWorkspacePackageJsons(rootDir, { roots: ["apps", "packages"] })
const packageRoles = JSON.parse(await readFile(packageRolesPath, "utf8"))
const docs = await readFile(docsPath, "utf8")
const packages = []
const failures = []
const sourceImportViolations = []

for (const packageJsonPath of packageJsonPaths) {
  const packageDir = dirname(packageJsonPath)
  const manifest = JSON.parse(await readFile(packageJsonPath, "utf8"))
  const relDir = repositoryRelativePath(rootDir, packageDir)
  const sourceIndex = join(packageDir, "src/index.ts")
  const packageInfo = {
    name: manifest.name,
    path: relDir,
    exportKeys: exportKeys(manifest.exports)
  }
  packages.push(packageInfo)

  if (typeof manifest.name !== "string" || !manifest.name.startsWith("@wanex/")) {
    failures.push({
      code: "invalid-package-name",
      package: manifest.name ?? relDir,
      message: "workspace package name must be a @wanex package"
    })
  }
  if (!packageInfo.exportKeys.includes(".")) {
    failures.push({
      code: "missing-root-export",
      package: manifest.name,
      message: "package.json exports must expose the root entrypoint"
    })
  }
  if (!(await exists(sourceIndex))) {
    failures.push({
      code: "missing-src-index",
      package: manifest.name,
      message: "root export must point at a src/index.ts contract"
    })
  }
  if (!docs.includes(manifest.name)) {
    failures.push({
      code: "missing-public-contract-doc",
      package: manifest.name,
      message: "public-contracts.md must classify every workspace package"
    })
  }
  if (await exists(sourceIndex)) {
    const rootSource = await readFile(sourceIndex, "utf8")
    const facadeContract = facadeApiContract(manifest.name)
    if (facadeContract !== undefined) {
      const typePath = join(packageDir, "src", facadeContract.typeFile)
      if (!(await exists(typePath))) {
        failures.push({
          code: "missing-facade-public-types",
          package: manifest.name,
          message: `${manifest.name} must provide src/${facadeContract.typeFile}`
        })
      } else {
        failures.push(...findFacadeApiViolations({
          packageName: manifest.name,
          rootSource,
          typeSource: await readFile(typePath, "utf8")
        }))
      }
    }
  }
  failures.push(...findManifestDependencyViolations(manifest))
  if (typeof manifest.name === "string" && manifest.name.startsWith("@wanex/")) {
    sourceImportViolations.push(
      ...(await findForbiddenSourceImports({
        rootDir,
        packageName: manifest.name,
        packageDir,
        relDir
      }))
    )
  }
  failures.push(...findPackageRoleDependencyViolations(manifest, packageRoles))
}

failures.push(
  ...findPackageRoleCoverageViolations(
    packages.map((packageInfo) => ({ name: packageInfo.name })),
    packageRoles
  )
)

failures.push(
  ...(await findProtocolSourcePolicyViolations({
    rootDir,
    protocolSourceDir
  }))
)
failures.push(
  ...(await findProtocolExportGraphViolations({
    rootDir,
    protocolSourceDir
  }))
)

const report = {
  generatedAt: new Date().toISOString(),
  packageCount: packages.length,
  packages: packages.sort((left, right) => left.name.localeCompare(right.name)),
  failures: failures.concat(sourceImportViolations).sort((left, right) =>
    left.package.localeCompare(right.package) || left.code.localeCompare(right.code)
  )
}

if (json) {
  console.log(JSON.stringify(report, null, 2))
} else {
  printTextReport(report)
}

if (report.failures.length > 0) {
  process.exitCode = 1
}

async function exists(path) {
  try {
    const value = await stat(path)
    return value.isFile()
  } catch {
    return false
  }
}

function exportKeys(exportsValue) {
  if (typeof exportsValue === "string") {
    return ["."]
  }
  if (exportsValue !== null && typeof exportsValue === "object" && !Array.isArray(exportsValue)) {
    return Object.keys(exportsValue)
  }
  return []
}

function printTextReport(report) {
  console.log("Wanex Public Contract Audit")
  console.log("")
  console.log(`Packages: ${report.packageCount}`)
  console.log(`Failures: ${report.failures.length}`)
  console.log("")
  if (report.failures.length === 0) {
    console.log("Failures:")
    console.log("- none")
    return
  }
  console.log("Failures:")
  for (const failure of report.failures) {
    console.log(`- [${failure.code}] ${failure.package}: ${failure.message}`)
  }
}
