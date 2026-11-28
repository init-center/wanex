import { build } from "vite-plus"
import { createBuildGraph } from "./graph.mjs"

export function browserConfig({ root, entry, outDir, fileName = "app.js", format = "iife", codeSplitting = false, minify = true,
  plugins = [], define = {}, banner, write = true, cssModules }) {
  const split = codeSplitting && format === "es"
  return {
    configFile: false, root, publicDir: false, plugins, define: { "process.env.NODE_ENV": JSON.stringify("production"), __WANEX_BROWSER_BUNDLE__: "true", ...define },
    css: { modules: cssModules },
    oxc: { jsx: { development: false } },
    logLevel: "warn",
    build: {
      target: "es2022",
      // Theme tokens use native light-dark(), resolved in the shell's color-scheme.
      // Lowering inherited tokens to root-scoped flags changes their meaning.
      cssTarget: ["chrome123", "firefox120", "safari17.5"],
      outDir, emptyOutDir: false, write, sourcemap: false,
      minify, cssMinify: minify, cssCodeSplit: false, copyPublicDir: false,
      ...(split
        ? {}
        : { lib: { entry, name: "WanexClient", formats: [format], fileName: () => fileName, cssFileName: fileName.replace(/\.js$/, "") } }),
      rolldownOptions: {
        ...(split ? { input: entry } : {}),
        plugins: banner === undefined ? [] : [{
          name: "wanex-browser-license-banner",
          generateBundle(_options, bundle) {
            for (const chunk of Object.values(bundle)) if (chunk.type === "chunk" && chunk.isEntry) chunk.code = `${banner}\n${chunk.code}`;
          },
        }],
        experimental: { attachDebugInfo: "none" },
        onwarn(warning, warn) {
          // These are browser-only bundles; React server-component directives have no role here.
          if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning)
        },
        output: split
          ? {
              format: "es",
              codeSplitting: true,
              entryFileNames: fileName,
              chunkFileNames: "chunks/[name]-[hash].js",
              assetFileNames: (assetInfo) =>
                assetInfo.names?.some((name) => name.endsWith(".css"))
                  ? fileName.replace(/\.js$/, ".css")
                  : "assets/[name]-[hash][extname]",
              minify,
            }
          : { codeSplitting: false, minify },
      },
    }
  }
}

export async function buildBrowser(options) {
  const { graph, plugin } = createBuildGraph(options.root)
  const config = browserConfig(options)
  config.build.rolldownOptions.plugins.push(plugin)
  await build(config)
  return graph
}
