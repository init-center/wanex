#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { projectModelsDevCatalog, modelCatalogContentDigest } from "../apps/assistant-host/src/provider/catalog/validator.js"
import type { LocalModelCatalog } from "../apps/assistant-host/src/provider/catalog/types.js"
import { renderLocalModelCatalogSource } from "../apps/assistant-host/src/provider/catalog/generation.js"

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))
const defaultOutput = resolve(
  rootDir,
  "apps/assistant-host/src/provider/catalog/snapshot.generated.ts"
)
const options = parseArgs(process.argv.slice(2))
const payload = JSON.parse(await readFile(options.source, "utf8"))
let catalog = projectModelsDevCatalog(payload, "builtin")
if (options.retainExisting) {
  // A directory disappearance is not a capability retraction. Retain exact
  // prior descriptors for manual configurations; discovery owns availability
  // and continues excluding retired models. Present metadata always wins.
  const previousSource = await readFile(options.output, "utf8")
  const literal = /BUNDLED_LOCAL_MODEL_CATALOG = (.*) as const/u.exec(previousSource)?.[1]
  if (!literal) throw new Error("existing catalog source is not a generated JSON literal")
  const previous = JSON.parse(literal) as LocalModelCatalog
  const providers = Object.fromEntries(Object.entries(catalog.providers).map(([id, models]) => [id,
    Object.fromEntries(Object.entries({ ...previous.providers[id as keyof typeof previous.providers], ...models }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  ])) as LocalModelCatalog["providers"]
  catalog = { ...catalog, providers, revision: `sha256:${modelCatalogContentDigest(providers)}` }
}
const source = renderLocalModelCatalogSource(catalog)

if (options.check) {
  const current = await readFile(options.output, "utf8")
  if (current !== source) throw new Error("generated Assistant Host model catalog is stale")
} else {
  await writeFile(options.output, source, "utf8")
}

function parseArgs(args: readonly string[]): {
  readonly source: string
  readonly output: string
  readonly check: boolean
  readonly retainExisting: boolean
} {
  let source: string | undefined
  let output = defaultOutput
  let check = false
  let retainExisting = false
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === "--retain-existing") { retainExisting = true; continue }
    if (arg === "--check") {
      check = true
      continue
    }
    if (arg === "--source" || arg === "--output") {
      const value = args[index + 1]
      if (value === undefined) throw new Error(`${arg} requires a path`)
      if (arg === "--source") source = resolve(value)
      else output = resolve(value)
      index += 1
      continue
    }
    throw new Error(`unknown model catalog generation argument: ${arg}`)
  }
  if (source === undefined) throw new Error("--source is required")
  return { source, output, check, retainExisting }
}
