import { readdir, readFile, writeFile, rm, realpath } from "node:fs/promises"
import { join } from "node:path"

const declarationPath = path => path.replace(/\.css$/, ".d.css.ts")
export function cssModuleDeclaration(exports) {
  const keys = Object.keys(exports).sort()
  return `/* Generated from Vite CSS Modules exports. Do not edit. */\ndeclare const styles: {\n${keys.map(key => `  readonly ${JSON.stringify(key)}: string;`).join("\n")}\n};\nexport default styles;\n`
}

// Vite owns class discovery and name generation. No independent CSS parser or registry.
export function createCssModuleTypes({ check = false } = {}) {
  const declarations = new Map()
  return {
    getJSON(path, exports) { declarations.set(declarationPath(path), cssModuleDeclaration(exports)) },
    async finish(root) {
      root = await realpath(root)
      const files = await readdir(root, { recursive: true })
      for (const relative of files.filter(file => file.endsWith(".module.d.css.ts"))) {
        const path = join(root, relative)
        if (!declarations.has(path)) {
          if (check) throw new Error(`Orphan CSS declaration: ${relative}`)
          await rm(path)
        }
      }
      for (const [path, source] of declarations) {
        const previous = await readFile(path, "utf8").catch(error => { if (error.code !== "ENOENT") throw error })
        if (previous === source) continue
        if (check) throw new Error(`CSS Module declarations are stale: ${path}; run pnpm --filter @wanex/assistant-ui build:browser`)
        await writeFile(path, source)
      }
    },
  }
}

export function developmentCssModuleTypes() {
  return { async getJSON(path, exports) {
    const target = declarationPath(path), source = cssModuleDeclaration(exports)
    if (await readFile(target, "utf8").catch(error => { if (error.code !== "ENOENT") throw error }) !== source) await writeFile(target, source)
  } }
}
