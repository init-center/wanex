import { readdir } from "node:fs/promises"
import { join } from "node:path"

export async function findWorkspacePackageJsons(rootDir, { roots } = {}) {
  const searchRoots = roots ? roots.map((name) => join(rootDir, name)) : [rootDir]
  const rootManifest = join(rootDir, "package.json")
  const results = await Promise.all(searchRoots.map((dir) => walkPackageJsons(dir, rootManifest)))
  return results.flat()
}

async function walkPackageJsons(dir, rootManifest) {
  const entries = await readdir(dir, { withFileTypes: true })
  const paths = []
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "target") {
      continue
    }
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      paths.push(...(await walkPackageJsons(fullPath, rootManifest)))
      continue
    }
    if (entry.isFile() && entry.name === "package.json" && fullPath !== rootManifest) {
      paths.push(fullPath)
    }
  }
  return paths
}

export function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(2)} MiB`
  }
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GiB`
}
