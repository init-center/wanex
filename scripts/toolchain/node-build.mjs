import { build } from "vite-plus/pack"
import { createBuildGraph } from "./graph.mjs"

// Node distributions and consumer audits share the same tsdown/Rolldown policy.
export async function buildNode({ cwd = process.cwd(), entry, outDir, format = "esm", target = "node24",
  platform = "node", external = [], plugins = [], write = true, minify = false,
  entryFileNames = "[name].js", splitting = false, banner, deps = { alwaysBundle: [/.*/] }, dts = false,
  alias, tsconfig, outputOptions = {}, environment = "production" }) {
  const { graph, plugin } = createBuildGraph(cwd)
  await build({
    config: false, cwd, entry, outDir, format, platform, target,
    clean: false, write, minify, dts, deps, alias, tsconfig,
    env: { NODE_ENV: environment },
    sourcemap: false, report: false, logLevel: "warn",
    inputOptions: { external, transform: { jsx: { development: false } }, experimental: { attachDebugInfo: "none" }, plugins: [...plugins, plugin] },
    outputOptions: { entryFileNames, chunkFileNames: "chunks/[name]-[hash].js", codeSplitting: splitting,
      comments: dts ? { legal: false, annotation: false, jsdoc: true } : false, ...(banner === undefined ? {} : { banner }), ...outputOptions },
  })
  return graph
}
