import { readdir, readFile, stat } from "node:fs/promises"
import { join } from "node:path"
import { parseSync } from "vite-plus"
import { walkEstree } from "../estree.mjs"
import { repositoryRelativePath } from "../repository-path.mjs"
import { forbiddenGeneratedDirs, skippedDirs } from "./policy-constants.mjs"

const sourceExtensionPattern = /\.(?:cjs|js|mjs|ts|tsx)$/
const argvEntryPattern = /\bprocess\.argv\s*\[\s*1\s*\]/
const equalityOperators = new Set(["==", "===", "!=", "!=="])

export async function findExecutableEntryFailures(rootDir) {
  const sourceFiles = []
  for (const sourceRoot of ["apps", "packages", "scripts"]) {
    sourceFiles.push(
      ...(await findSourceFiles(join(rootDir, sourceRoot)))
    )
  }

  const failures = []
  for (const sourceFile of sourceFiles) {
    const source = await readFile(sourceFile, "utf8")
    if (!containsManualMainModuleComparison(sourceFile, source)) {
      continue
    }
    failures.push({
      code: "forbidden-manual-main-module-detection",
      path: repositoryRelativePath(rootDir, sourceFile),
      bytes: (await stat(sourceFile)).size,
      message: "Node 26 ESM entries must use import.meta.main instead of comparing an argv entry path with file URLs"
    })
  }
  return failures
}

function containsManualMainModuleComparison(path, source) {
  if (!source.includes("import.meta.url") || !argvEntryPattern.test(source)) {
    return false
  }
  const { program } = parseSync(path, source)
  let found = false
  walkEstree(program, (node) => {
    if (found) return
    if (node.type === "BinaryExpression" && equalityOperators.has(node.operator)) {
      const markers = { importMetaUrl: false, processArgvEntry: false }
      inspect(node.left, markers)
      inspect(node.right, markers)
      if (markers.importMetaUrl && markers.processArgvEntry) {
        found = true
      }
    }
  })
  return found
}

function inspect(node, markers) {
  walkEstree(node, (current) => {
    if (markers.importMetaUrl && markers.processArgvEntry) return
    if (isImportMetaUrl(current)) markers.importMetaUrl = true
    if (isProcessArgvEntry(current)) markers.processArgvEntry = true
  })
}

function isImportMetaUrl(node) {
  return node.type === "MemberExpression" &&
    !node.computed &&
    node.property?.type === "Identifier" &&
    node.property.name === "url" &&
    node.object?.type === "MetaProperty" &&
    node.object.meta?.name === "import" &&
    node.object.property?.name === "meta"
}

function isProcessArgvEntry(node) {
  return node.type === "MemberExpression" &&
    node.computed &&
    node.property?.type === "Literal" &&
    node.property.value === 1 &&
    node.object?.type === "MemberExpression" &&
    !node.object.computed &&
    node.object.property?.type === "Identifier" &&
    node.object.property.name === "argv" &&
    node.object.object?.type === "Identifier" &&
    node.object.object.name === "process"
}

async function findSourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const paths = []
  for (const entry of entries) {
    if (skippedDirs.has(entry.name)) {
      continue
    }
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (forbiddenGeneratedDirs.has(entry.name)) {
        continue
      }
      paths.push(...(await findSourceFiles(fullPath)))
      continue
    }
    if (entry.isFile() && sourceExtensionPattern.test(entry.name)) {
      paths.push(fullPath)
    }
  }
  return paths
}
