import { DIAGRAM_SCRIPT } from "@wanex/assistant-ui/generated/diagram-script"
import { TREE_QR_SCRIPT } from "@wanex/assistant-ui/generated/tree-qr-script"
import { rm } from "node:fs/promises"
import { CLIENT_SCRIPT } from "@wanex/assistant-ui/generated/client-script"
import { STYLESHEET } from "@wanex/assistant-ui/generated/stylesheet"
import type {
  Shell
} from "@wanex/assistant"
import type {
  WebNodeHostServer
} from "../web-host/types.js"
import {
  startAssistantWebApp,
  type AssistantWebApp
} from "../index.js"
import {
  ensureLocalDemoStoreDir,
  type LocalDemoOptions
} from "./options.js"

export interface AssistantDemoHost {
  readonly app: Shell
  readonly host: WebNodeHostServer
  readonly url: string
  readonly storeDir: string
  readonly serviceBin: string
  readonly seed: boolean
  readonly sessionId?: string
  close(): Promise<void>
}

export async function startAssistantDemoHost(
  options: LocalDemoOptions
): Promise<AssistantDemoHost> {
  const storeDir = await ensureLocalDemoStoreDir(options.storeDir)
  const cleanupDir = options.storeDir === undefined ? storeDir : undefined
  const assistantApp = await startAssistantWebApp({
    browserAssets: { clientScript: CLIENT_SCRIPT, stylesheet: STYLESHEET, diagramScript: DIAGRAM_SCRIPT, treeQrScript: TREE_QR_SCRIPT },
    storage: {
      kind: "store-dir",
      storeDir
    },
    serviceBin: options.serviceBin,
    modelEndpoints: {
      endpoints: [
        {
          id: "web-demo",
          connection: {
            id: "web-demo",
            providerId: "fake"
          },
          protocol: { id: "fake" },
          model: {
            id: "web-demo-model",
            operations: ["conversation"],
            inputModalities: ["text"],
            outputModalities: ["text"],
            features: [],
            catalog: {
              source: "builtin",
              catalogId: "wanex.web-demo",
              revision: "1"
            }
          }
        }
      ]
    },
    web: {
      hostname: options.hostname,
      ...(options.port === undefined ? {} : { port: options.port })
    }
  })

  try {
    if (options.seed) {
      const submitted = await assistantApp.shell.submitConversationOperation({
        text: options.seedText,
        sessionId: options.sessionId
      })
      if (submitted.kind !== "assistant.conversation-operation.found") {
        throw new Error(
          `seeded Assistant Host demo failed to submit conversation: ${submitted.message}`
        )
      }
      await waitForSeedConversation(assistantApp.shell, options.sessionId)

      const opened = await assistantApp.controller.dispatchAction({
          type: "open-workbench",
          input: {
            sessionId: options.sessionId
          }
        })
      if (!opened.ok) {
        throw new Error("seeded Assistant Host demo failed to open workbench")
      }
    }

    return demoHostHandle({
      assistantApp,
      storeDir,
      cleanupDir,
      options
    })
  } catch (error) {
    await assistantApp.close()
    throw error
  }
}

async function waitForSeedConversation(
  app: Shell,
  sessionId: string
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await app.readTrackedConversationOperation({ sessionId })
    if (
      result.kind === "assistant.conversation-operation.found" &&
      result.operation.capabilities.terminal
    ) {
      if (result.operation.state !== "succeeded") {
        throw new Error(
          `seeded Assistant Host demo conversation ended as ${result.operation.state}`
        )
      }
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error("seeded Assistant Host demo conversation did not finish")
}

function demoHostHandle(request: {
  readonly assistantApp: AssistantWebApp
  readonly storeDir: string
  readonly cleanupDir: string | undefined
  readonly options: LocalDemoOptions
}): AssistantDemoHost {
  return {
    app: request.assistantApp.shell,
    host: request.assistantApp.host,
    url: request.assistantApp.url,
    storeDir: request.storeDir,
    serviceBin: request.options.serviceBin,
    seed: request.options.seed,
    ...(request.options.seed ? { sessionId: request.options.sessionId } : {}),
    async close() {
      await request.assistantApp.close()
      if (request.cleanupDir !== undefined) {
        await rm(request.cleanupDir, { recursive: true, force: true })
      }
    }
  }
}
