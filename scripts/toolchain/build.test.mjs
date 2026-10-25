import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { afterEach, describe, expect, it } from "vite-plus/test"
import { buildNode } from "./node-build.mjs"
import { buildBrowser } from "./browser-build.mjs"

const roots = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "wanex-viteplus-build-"))
  roots.push(root)
  await writeFile(join(root, "package.json"), '{"type":"module"}')
  return root
}

describe("unified production builds", () => {
  it("reports parsed and retained modules separately and preserves exact external imports", async () => {
    const root = await fixture()
    await writeFile(join(root, "entry.ts"), 'import { value, unused } from "./values.js"; import { other } from "external-owner"; export const result = value() + other;')
    await writeFile(join(root, "values.ts"), 'export function value() { return Date.now(); } export { unused } from "./unused.js";')
    await writeFile(join(root, "unused.ts"), 'export const unused = "unused-value-sentinel";')
    const graph = await buildNode({ cwd: root, entry: ["entry.ts"], write: false, external: ["external-owner"] })
    expect(graph.modules).toContain("values.ts")
    expect(graph.renderedModules).toContain("values.ts")
    expect(graph.renderedModules).not.toContain("unused.ts")
    expect(graph.output[0].text).toContain('from "external-owner"')
    expect(graph.output[0].text).not.toContain("unused-value-sentinel")
    expect(graph.output[0].text).not.toContain(root)
  })

  it("emits executable CJS without introducing a package runtime loader", async () => {
    const root = await fixture()
    await writeFile(join(root, "main.ts"), 'import { basename } from "node:path"; export const value = basename("/x/ok");')
    const outDir = join(root, "dist")
    await buildNode({ cwd: root, entry: { main: "main.ts" }, outDir, format: "cjs", entryFileNames: "[name].cjs" })
    const { createRequire } = await import("node:module")
    expect(createRequire(import.meta.url)(join(outDir, "main.cjs")).value).toBe("ok")
  })

  it("builds production JSX even when invoked inside a test runner", async () => {
    const root = await fixture()
    await writeFile(join(root, "entry.tsx"), 'export const view = <div/>; export const mode = process.env.NODE_ENV;')
    const graph = await buildNode({ cwd: root, entry: ["entry.tsx"], write: false, external: ["react/jsx-runtime", "react/jsx-dev-runtime"] })
    const output = graph.output.find(file => file.fileName.endsWith(".js")).text
    expect(output).toContain("react/jsx-runtime")
    expect(output).toContain('"production"')
    expect(output).not.toContain("jsxDEV")
    expect(output).not.toContain(root)
  })

  it("extracts CSS Modules and produces standalone browser code deterministically", async () => {
    const root = await fixture()
    await mkdir(join(root, "src"))
    const entry = join(root, "src/entry.tsx")
    await writeFile(join(root, "tsconfig.json"), '{"compilerOptions":{"jsx":"react","jsxFactory":"h"}}')
    await writeFile(entry, 'import styles from "./card.module.css"; const h = (_tag, _props, text) => text; document.body.className = styles.card; document.body.textContent = <span>ready</span>;')
    await writeFile(join(root, "src/card.module.css"), ':root { --ink: light-dark(#111, #eee); } .card { color: var(--ink); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }')
    const options = { root, entry, outDir: join(root, "dist"), write: false, banner: "/*! required-license */" }
    const first = await buildBrowser(options)
    const second = await buildBrowser(options)
    expect(first.output).toEqual(second.output)
    const javascript = first.output.find(file => file.fileName === "app.js").text
    expect(javascript.startsWith("/*! required-license */")).toBe(true)
    expect(javascript).not.toContain(root)
    expect(javascript).not.toContain("__source")
    const stylesheet = first.output.find(file => file.fileName === "app.css").text
    const document = { body: {} }
    runInNewContext(javascript, { document })
    expect(document.body.textContent).toBe("ready")
    expect(stylesheet).toContain(document.body.className)
    expect(stylesheet).toContain("light-dark(")
    expect(stylesheet).toMatch(/(?<!-)backdrop-filter:blur\(12px\)/)
    expect(first.modules).toContain("src/card.module.css")
  })
})
