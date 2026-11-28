import { DIAGRAM_SCRIPT } from "@wanex/assistant-ui/generated/diagram-script"
import { TREE_QR_SCRIPT } from "@wanex/assistant-ui/generated/tree-qr-script"
import { fileURLToPath } from "node:url"
import { CLIENT_SCRIPT } from "@wanex/assistant-ui/generated/client-script"
import { STYLESHEET } from "@wanex/assistant-ui/generated/stylesheet"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import {
  parseLocalCliOptions
} from "./options.js"
import {
  formatLocalCliStartupSummary,
  formatLocalCliStartupSummaryJson
} from "./summary.js"
import {
  openLocalBrowser
} from "./open.js"
import {
  formatLocalCliProviderSetupResult,
  runLocalCliProviderSetup
} from "./provider-setup.js"
import {
  formatLocalCliSmokeResult,
  runLocalCliSmoke
} from "./smoke.js"
import { startAssistantWebApp } from "../index.js"
import {
  EnvSecretProvider,
  SecretResolver
} from "@wanex/runtime/secrets"

const workspaceRoot = resolve(
  fileURLToPath(new URL("../../../../", import.meta.url))
)

const options = parseLocalCliOptions({
  cwd: process.cwd(),
  artifactRoot: workspaceRoot,
  args: process.argv.slice(2),
  env: process.env
})
const app = await startAssistantWebApp({
  ...(process.env.WANEX_TAVILY_API_KEY ? { tavilyApiKey: process.env.WANEX_TAVILY_API_KEY } : {}),
  ...(process.env.WANEX_TRANSCRIPTION_MODEL ? { defaultTranscriptionModelId: process.env.WANEX_TRANSCRIPTION_MODEL } : {}),
  ...(process.env.WANEX_MEMORY_EMBEDDINGS_URL ? { memoryEmbedding: {
    url: process.env.WANEX_MEMORY_EMBEDDINGS_URL,
    model: process.env.WANEX_MEMORY_EMBEDDINGS_MODEL ?? "Qwen3-Embedding-0.6B",
    ...(process.env.WANEX_MEMORY_RERANK_URL ? { rerankUrl: process.env.WANEX_MEMORY_RERANK_URL } : {}),
  } } : {}),
  weatherProxyEnvironment: {
    HTTPS_PROXY: process.env.HTTPS_PROXY,
    https_proxy: process.env.https_proxy,
    NO_PROXY: process.env.NO_PROXY,
    no_proxy: process.env.no_proxy
  },
  browserAssets: { clientScript: CLIENT_SCRIPT, stylesheet: STYLESHEET, diagramScript: DIAGRAM_SCRIPT, treeQrScript: TREE_QR_SCRIPT },
  storage: options.storage,
  serviceBin: options.serviceBin,
  modelEndpoints: options.modelEndpoints,
  userSkillsDirectory: options.userSkillsDirectory ?? join(homedir(), ".agents", "skills"),
  ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
  secretResolver: new SecretResolver([new EnvSecretProvider(process.env)]),
  web: {
    hostname: options.hostname,
    ...(options.port === undefined ? {} : { port: options.port })
  }
})

let shuttingDown = false
const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) {
    return
  }
  shuttingDown = true
  writeOperationalMessage("")
  writeOperationalMessage(`[wanex] shutting down (${signal})`)
  await app.close()
  process.exit(0)
}

process.on("SIGINT", () => {
  void shutdown("SIGINT")
})
process.on("SIGTERM", () => {
  void shutdown("SIGTERM")
})

if (options.smoke) {
  const smoke = await runLocalCliSmoke({
    app,
    options
  })
  console.log(formatLocalCliSmokeResult(smoke))
  await app.close()
  process.exit(smoke.ok ? 0 : 1)
}

if (options.setupProvider) {
  const setup = await runLocalCliProviderSetup({
    app,
    options
  })
  console.log(formatLocalCliProviderSetupResult(setup))
  await app.close()
  process.exit(setup.ok ? 0 : 1)
}

const snapshot = await app.readSnapshot()
if (options.summaryFormat === "json") {
  console.log(formatLocalCliStartupSummaryJson({
    options,
    snapshot
  }))
} else {
  for (const line of formatLocalCliStartupSummary({
    options,
    snapshot
  })) {
    console.log(line)
  }
}

if (options.open) {
  const opened = openLocalBrowser({ url: app.url })
  if (opened.ok) {
    writeOperationalMessage(`Opened browser: ${opened.command.command}`)
  } else {
    writeOperationalMessage(`[wanex] failed to open browser: ${opened.error.message}`)
  }
}

await new Promise(() => {})

function writeOperationalMessage(message: string): void {
  const output = options.summaryFormat === "json" ? console.error : console.log
  output(message)
}
