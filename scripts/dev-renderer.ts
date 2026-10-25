import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { startAssistantDemoHost } from "../apps/assistant-host/src/dev/host.js"
import { parseLocalDemoOptions } from "../apps/assistant-host/src/dev/options.js"
import { runProcessStep } from "./process-step.mjs"
import { startRendererDevelopment } from "./toolchain/renderer-dev.mjs"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
await runProcessStep({ name: "System service binary", command: "cargo", args: ["build", "-p", "wanex-system-service"] }, { cwd: root })
const backend = await startAssistantDemoHost(parseLocalDemoOptions(root, ["--no-seed"], {
  WANEX_SYSTEM_SERVICE_BIN: process.env.WANEX_SYSTEM_SERVICE_BIN,
}))
try {
  const vite = await startRendererDevelopment({ root: resolve(root, "packages/assistant-ui"), backendUrl: backend.url,
    port: process.env.WANEX_RENDERER_DEV_PORT ? Number(process.env.WANEX_RENDERER_DEV_PORT) : 5173 })
  let closing = false
  const close = async () => {
    if (closing) return
    closing = true
    await vite.close()
    await backend.close()
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { void close().then(() => process.exit(0)) })
  console.log(`Wanex renderer development: ${vite.url}`)
} catch (error) { await backend.close(); throw error }
