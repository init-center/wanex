#!/usr/bin/env node
import { createPackage, listPackage } from "@electron/asar"
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { join } from "node:path"
import {
  buildDesktop,
  normalizeAsarEntry,
  stagingDir,
  workspaceRoot
} from "./build.mjs"

if (import.meta.main) {
  console.log(JSON.stringify(await preflightDesktopBundle(), null, 2))
}

export async function preflightDesktopBundle(options = {}) {
  const staging = await buildDesktop(options)
  const targetRoot = join(workspaceRoot, "target")
  await mkdir(targetRoot, { recursive: true })
  const root = await mkdtemp(join(targetRoot, "desktop-asar-preflight-"))
  try {
    const path = join(root, "app.asar")
    await createPackage(stagingDir, path)
    const bytes = (await stat(path)).size
    const entries = listPackage(path, { isPack: false }).map(normalizeAsarEntry).sort()
    const budget = JSON.parse(await readFile(join(workspaceRoot,
      "docs/architecture/host-distribution-budget.json"), "utf8"))
    const targets = assertDesktopBundleShape({ bytes, entries }, budget)
    return { kind: "wanex.desktop.bundle-preflight", staging, asar: { bytes, entries }, targets }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const REQUIRED_ASAR_ENTRIES = ["/main.cjs", "/package.json", "/preload.cjs"]

export function assertDesktopBundleShape(asar, budget) {
  if (!Number.isSafeInteger(asar.bytes) || asar.bytes <= 0) throw new Error("invalid ASAR size")
  if (
    !Array.isArray(asar.entries) ||
    REQUIRED_ASAR_ENTRIES.some((entry) => !asar.entries.includes(entry)) ||
    asar.entries.some((entry) =>
      entry.includes("node_modules") ||
      entry.endsWith(".ts") ||
      entry.endsWith(".tsx") ||
      entry.endsWith(".map")
    )
  ) {
    throw new Error("unexpected ASAR entries")
  }
  if (budget?.kind !== "wanex.host-distribution-budget" || !budget.targets || typeof budget.targets !== "object") {
    throw new Error("invalid host distribution budget")
  }
  const targets = Object.entries(budget.targets).filter(([, value]) => value?.desktop !== undefined)
  if (targets.length === 0) throw new Error("Desktop budget targets are missing")
  return targets.map(([target]) => target)
}
