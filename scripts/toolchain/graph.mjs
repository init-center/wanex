import { realpathSync } from "node:fs"
import { isAbsolute, relative } from "node:path"

// Build evidence uses Rolldown's actual module graph and emitted chunks.
export function createBuildGraph(root) {
  root = realpathSync(root)
  const graph = { modules: [], renderedModules: [], output: [] }
  const normalize = (id) => isAbsolute(id) ? relative(root, id).replaceAll("\\", "/") : id
  const plugin = {
    name: "wanex-build-evidence",
    generateBundle(_options, bundle) {
      graph.modules = [...this.getModuleIds()].filter(id => !this.getModuleInfo(id)?.isExternal).map(normalize).sort()
      graph.renderedModules = [...new Set(Object.values(bundle).filter(item => item.type === "chunk")
        .flatMap(chunk => Object.entries(chunk.modules)
          .filter(([, info]) => info.renderedLength > 0).map(([id]) => normalize(id))))].sort()
      graph.output = Object.values(bundle).map(item => ({
        fileName: item.fileName,
        text: item.type === "chunk" ? item.code : typeof item.source === "string" ? item.source : new TextDecoder().decode(item.source),
      }))
    }
  }
  return { graph, plugin }
}
