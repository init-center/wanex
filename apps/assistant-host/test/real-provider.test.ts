import { handleSessionTitleRequest } from "./support/session-title.js";
import { seedProvider } from "./support/provider.js"
import { createEmptyTeamFixture, saveTestAssistant } from "./support/team.js";
import { browserAssets } from "./support/browser-assets.js"
import { createServer, type Server } from "node:http"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  EnvSecretProvider,
  InMemoryResolvedSecret,
  SecretResolver,
  type SecretResolveContext,
  type SecretStorePort
} from "@wanex/runtime/secrets"
import type { AgentContextProfile } from "@wanex/runtime/context"
import {
  startAssistantWebApp,
  type AssistantWebApp
} from "../src/index.js"
import { containsSensitiveText } from "../src/sensitive-value.js"

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`
)
const secretRef = "env://WANEX_ASSISTANT_REAL_PROVIDER_KEY"
const secretValue = "assistant-local-real-provider-secret"
const modelId = "assistant-local-real-provider-model"
const userText = "hello from the Assistant Local real provider"
const assistantText = "real provider response through Assistant Local"

const apps: AssistantWebApp[] = []
const servers: Server[] = []
const tempDirs: string[] = []

afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.close()
  while (servers.length > 0) await closeServer(servers.pop())
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe("@wanex/assistant-host real provider", () => {
  it.each(["openai-chat-completions", "gemini-generate-content"] as const)("projects an exact Team pass through %s without creating a public reply", async (protocol) => {
    const provider = await listenTeamPassProvider(protocol)
    const storeDir = await createTempDir("wanex-local-team-pass-")
    const app = await startRealProviderApp({
      storeDir,
      baseUrl: provider.baseUrl,
      protocol,
      env: { WANEX_ASSISTANT_REAL_PROVIDER_KEY: secretValue }
    })

    await app.shell.submitConversationOperation({
      sessionId: "ses_local_team_pass_agent",
      text: "Initialize pass-capable Team agent"
    })
    await waitForConversationTerminal(app)

    const conversation = await createEmptyTeamFixture({assistants: app.shell.assistants, teamConversations: app.teamConversations}, {
      mode: "discussion",
      idempotencyKey: "team-local-pass-conversation"
    })
    const agent = await app.teamConversations.addParticipant({conversationId: conversation.conversationId,
idempotencyKey: "team-local-pass-agent",
...await saveTestAssistant(app.shell.assistants, {name: "Reviewer", instructions: "Review and pass when appropriate", access: "workspace"})})
    const routed = await app.teamConversations.submitRound({
      conversationId: conversation.conversationId,
      text: "Reply only when you have a useful contribution.",
      idempotencyKey: "team-local-pass-message",
    })
    const deliveryId = routed.deliveries[0]?.deliveryId
    if (deliveryId === undefined) throw new Error("Team pass delivery is missing")

    const page = await waitForTeamRound(app, conversation.conversationId)
    expect(page.messages).toHaveLength(1)
    expect(page.deliveries).toMatchObject([{
      deliveryId,
      status: "passed"
    }])
    expect(page.deliveries[0]).not.toHaveProperty("replyMessageId")
    expect(page.rounds).toMatchObject([{
      roundId: routed.round.roundId,
      status: "completed",
      expected: 1,
      replied: 0,
      passed: 1,
      failed: 0,
      cancelled: 0
    }])
    expect(provider.requests.some((request) =>
      protocol === "gemini-generate-content"
        ? geminiTeamPassDeliveryId(request.body) === deliveryId
        : requestHasTeamPassTool(request.body, deliveryId)
    )).toBe(true)
    if (protocol === "gemini-generate-content") {
      expect(provider.requests).toHaveLength(3)
      expect(provider.requests[2]?.body).toMatchObject({ contents: expect.arrayContaining([
        { role: "model", parts: [{ functionCall: { name: "team_pass", id: "call_local_team_pass",
          args: { deliveryId, reason: "No useful contribution" } }, thoughtSignature: "gemini-team-signature" }] },
        { role: "user", parts: [{ functionResponse: { name: "team_pass", id: "call_local_team_pass", response: { output: expect.any(Array) } } }] }
      ]) })
      expect(JSON.stringify(page)).not.toContain("gemini-team-signature")
    }
  })

  it("continues from first-run provider setup into the first real conversation", async () => {
    const provider = await listenOpenAICompatibleProvider()
    const storeDir = await createTempDir("wanex-assistant-local-first-run-")
    const credentialStore = new MemorySecretStore()
    const app = await startAssistantWebApp({
      browserAssets,
      storage: {
        kind: "store-dir",
        mode: "persistent",
        storeDir
      },
      serviceBin,
      credentialStore,
      web: {
        hostname: "127.0.0.1",
        port: 0
      }
    })
    apps.push(app)

    const initialHtml = await fetchText(`${app.url}/`)
    expect(initialHtml).toContain("data-app-root")
    expect((await app.readSnapshot()).web.view.providerRunGate).toMatchObject({
      state: "blocked",
      canSubmitConversation: false
    })

    const setupInput = {
      presetId: "openai-compatible",
      action: "connect",
      connectionId: "first-run",
      baseUrl: provider.baseUrl,
      credential: secretValue
    }
    const deniedSetup = await fetch(
      `${app.url}/wanex/assistant/providers`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(setupInput)
      }
    )
    expect(deniedSetup.status).toBe(403)
    expect(await deniedSetup.json()).toMatchObject({
      ok: false,
      error: { code: "host_session_required" }
    })
    expect(credentialStore.refs()).toEqual([])

    const hostSessionToken = await readHostSessionToken(app.url)
    const configured = await fetch(
      `${app.url}/wanex/assistant/providers`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-wanex-host-session": hostSessionToken
        },
        body: JSON.stringify(setupInput)
      }
    )
    expect(configured.status).toBe(200)
    const connectionBody = await configured.json() as { providers: import("../src/model.js").LocalConfiguredProviderListReadModel }
    const inventory = connectionBody.providers.providers[0]!.inventory!
    const model = inventory.models[0]!
    const enabled = await fetch(`${app.url}/wanex/assistant/providers`, { method: "POST", headers: { "content-type": "application/json", "x-wanex-host-session": hostSessionToken }, body: JSON.stringify({ action: "configure-model", connectionId: "first-run", endpointId: model.endpointId, expectedModelsDigest: inventory.modelsDigest, enabled: true }) })
    expect(enabled.status).toBe(200)
    const configuredBody = await enabled.json()
    expect(configuredBody).toMatchObject({
      ok: true,
      kind: "web.provider-management-response",
      result: {
        kind: "assistant-host.provider-connection-updated",
        connectionId: "first-run"
      },
      snapshot: {
        view: {
          providerRunGate: {
            state: "ready",
            canSubmitConversation: true
          }
        }
      }
    })
    expect(credentialStore.refs()).toHaveLength(1)
    const credentialRef = credentialStore.refs()[0]
    if (credentialRef === undefined) {
      throw new Error("first-run provider credential ref is missing")
    }

    const submitted = await postJson(
      `${app.url}/wanex/assistant/request`,
      {
        kind: "web.request",
        operation: "dispatchAction",
        requestId: "assistant_local_first_run_turn",
        action: {
          type: "submit-conversation",
          input: { text: userText }
        }
      }
    )
    expect(submitted).toMatchObject({
      kind: "web.response",
      ok: true,
      operation: "dispatchAction",
      actionResult: { ok: true }
    })

    const snapshot = await waitForConversationTerminal(app)
    const webSnapshot = app.controller.snapshot()
    expect(provider.requests).toHaveLength(1)
    expect(provider.requests[0]).toMatchObject({
      authorization: `Bearer ${secretValue}`,
      body: {
        model: modelId,
        messages: expect.arrayContaining([
          expect.objectContaining({ role: "user", content: userText })
        ])
      }
    })
    expect(snapshot.web.conversation).toMatchObject({
      state: "succeeded",
      operation: {
        result: { assistantText },
        capabilities: { terminal: true, regeneratable: true }
      }
    })
    expect(JSON.stringify(webSnapshot.conversation.historyRows)).toContain(assistantText)

    const rendererValues = [
      initialHtml,
      configuredBody,
      submitted,
      snapshot,
      webSnapshot
    ]
    const rendererSerialized = JSON.stringify(rendererValues)
    expect(rendererSerialized).not.toContain(secretValue)
    expect(rendererSerialized).not.toContain(credentialRef)
    expect(containsSensitiveText(rendererValues, storeDir)).toBe(false)
    expect(containsSensitiveText(rendererValues, serviceBin)).toBe(false)

    const stateDb = await readSqliteStoreBytes(storeDir)
    expect(stateDb.includes(secretValue)).toBe(false)
    expect(stateDb.includes(credentialRef)).toBe(true)
  })

  it("requires an explicit surviving Provider after active removal", async () => {
    const provider = await listenOpenAICompatibleProvider()
    const credentialStore = new MemorySecretStore()
    const storeDir = await createTempDir("wanex-provider-fallback-run-")
    const app = await startAssistantWebApp({
      browserAssets,
      storage: {
        kind: "store-dir",
        mode: "persistent",
        storeDir
      },
      serviceBin,
      credentialStore,
      web: { hostname: "127.0.0.1", port: 0 }
    })
    apps.push(app)

    const primary = await seedProvider(app, credentialStore, storeDir, {
      presetId: "openai-compatible",
      conversationModelId: "fallback-primary-model",
      baseUrl: `${provider.baseUrl}/primary`,
      credential: "fallback-primary-secret",
      makeConversationActive: true
    })
    const selected = await seedProvider(app, credentialStore, storeDir, {
      presetId: "openai-compatible",
      conversationModelId: "fallback-selected-model",
      baseUrl: `${provider.baseUrl}/selected`,
      credential: "fallback-selected-secret",
      makeConversationActive: false
    })
    const selectedEndpointId = selected.provider.endpoints[0]?.id
    if (selectedEndpointId === undefined) {
      throw new Error("selected Provider endpoint is missing")
    }
    await app.shell.modelEndpoints.setActiveModelEndpoint({
      endpointId: selectedEndpointId
    })

    const first = await app.shell.submitConversationOperation({
      text: "Run through the selected Provider"
    })
    if (first.kind !== "assistant.conversation-operation.found") {
      throw new Error("selected Provider conversation was not admitted")
    }
    await waitForConversationTerminal(app)
    expect(requestModel(provider.requests[0]?.body)).toBe(
      "fallback-selected-model"
    )

    const removed = await app.providers.removeProvider({
      connectionId: selected.provider.connectionId
    })
    expect(removed).toMatchObject({
      removedEndpointIds: [selectedEndpointId],
      readiness: {
        canRun: false,
        status: "missing_active_endpoint"
      }
    })

    await app.shell.submitConversationOperation({
      sessionId: first.operation.sessionId,
      modelEndpointId: primary.provider.endpoints[0]!.id,
      text: "Explicitly select the surviving Provider"
    })
    const fallback = await waitForConversationTerminal(app)

    expect(provider.requests).toHaveLength(2)
    expect(requestModel(provider.requests[1]?.body)).toBe(
      "fallback-primary-model"
    )
    expect(fallback.web.conversation).toMatchObject({
      state: "succeeded",
      operation: {
        result: { assistantText },
        capabilities: { terminal: true }
      }
    })
  })

  it("keeps a running turn bound while removing its Provider, then allows explicit selection", async () => {
    const provider = await listenControlledProviderRemovalProvider()
    const credentialStore = new MemorySecretStore()
    const storeDir = await createTempDir("wanex-provider-active-removal-")
    const app = await startAssistantWebApp({
      browserAssets,
      storage: {
        kind: "store-dir",
        mode: "persistent",
        storeDir
      },
      serviceBin,
      credentialStore,
      web: { hostname: "127.0.0.1", port: 0 }
    })
    apps.push(app)

    const primary = await seedProvider(app, credentialStore, storeDir, {
      presetId: "openai-compatible",
      conversationModelId: "active-removal-primary-model",
      baseUrl: `${provider.baseUrl}/primary`,
      credential: "active-removal-primary-secret",
      makeConversationActive: true
    })
    const selected = await seedProvider(app, credentialStore, storeDir, {
      presetId: "openai-compatible",
      conversationModelId: "active-removal-selected-model",
      baseUrl: `${provider.baseUrl}/selected`,
      credential: "active-removal-selected-secret",
      makeConversationActive: false
    })
    const selectedEndpointId = selected.provider.endpoints[0]?.id
    if (selectedEndpointId === undefined) {
      throw new Error("active-removal selected endpoint is missing")
    }
    await app.shell.modelEndpoints.setActiveModelEndpoint({
      endpointId: selectedEndpointId
    })

    let released = false
    try {
      const first = await app.shell.submitConversationOperation({
        text: "Keep this turn on its selected Provider binding"
      })
      if (first.kind !== "assistant.conversation-operation.found") {
        throw new Error("active-removal conversation was not admitted")
      }
      await waitForProviderRequestCount(provider.requests, 1)
      expect(requestModel(provider.requests[0]?.body)).toBe(
        "active-removal-selected-model"
      )

      const removed = await app.providers.removeProvider({
        connectionId: selected.provider.connectionId
      })
      expect(removed).toMatchObject({
        removedEndpointIds: [selectedEndpointId],
        readiness: {
          canRun: false,
          status: "missing_active_endpoint"
        },
        credentialCleanupPending: true
      })

      expect(provider.releaseSelected()).toBe(true)
      released = true
      const settled = await waitForConversationTerminal(app)
      expect(settled.web.conversation).toMatchObject({
        state: "succeeded",
        operation: {
          result: {
            assistantText: "selected response completed after Provider removal"
          },
          capabilities: { terminal: true }
        }
      })

      await app.shell.submitConversationOperation({
        sessionId: first.operation.sessionId,
        modelEndpointId: primary.provider.endpoints[0]!.id,
        text: "Explicitly select the surviving Provider for the next turn"
      })
      const fallback = await waitForConversationTerminal(app)
      expect(provider.requests).toHaveLength(2)
      expect(requestModel(provider.requests[1]?.body)).toBe(
        "active-removal-primary-model"
      )
      expect(fallback.web.conversation).toMatchObject({
        state: "succeeded",
        operation: {
          result: { assistantText },
          capabilities: { terminal: true }
        }
      })
    } finally {
      if (!released) provider.releaseSelected()
    }
  })

  it("completes a chat-first Web turn through an environment-backed provider", async () => {
    const provider = await listenOpenAICompatibleProvider()
    const storeDir = await createTempDir("wanex-assistant-local-real-provider-")
    const app = await startRealProviderApp({
      storeDir,
      baseUrl: provider.baseUrl,
      env: {
        WANEX_ASSISTANT_REAL_PROVIDER_KEY: secretValue
      }
    })

    const initialHtml = await fetchText(`${app.url}/`)
    const response = await postJson(`${app.url}/wanex/assistant/request`, {
      kind: "web.request",
      operation: "dispatchAction",
      requestId: "assistant_local_real_provider_turn",
      action: {
        type: "submit-conversation",
        input: {
          text: userText
        }
      }
    })
    const snapshot = await waitForConversationTerminal(app)
    const webSnapshot = app.controller.snapshot()

    expect(provider.requests).toHaveLength(1)
    expect(provider.requests[0]).toMatchObject({
      authorization: `Bearer ${secretValue}`,
      body: {
        model: modelId,
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: "user",
            content: userText
          })
        ])
      }
    })
    expect(response).toMatchObject({
      kind: "web.response",
      ok: true,
      operation: "dispatchAction",
      actionResult: {
        ok: true,
        snapshot: {
            conversation: {
              operation: {
                kind: "assistant.conversation-operation"
              }
            },
            view: {
              mode: "chat"
            }
          }
      }
    })
    expect(snapshot.web.conversation).toMatchObject({
      state: "succeeded",
      operation: {
        result: {
          assistantText
        },
        capabilities: {
          terminal: true,
          regeneratable: true
        }
      }
    })
    expect(JSON.stringify(webSnapshot.conversation.historyRows)).toContain(assistantText)

    const rendererValues = [
      initialHtml,
      response,
      snapshot,
      webSnapshot
    ]
    const rendererSerialized = JSON.stringify(rendererValues)
    expect(rendererSerialized).not.toContain(secretRef)
    expect(rendererSerialized).not.toContain(secretValue)
    expect(containsSensitiveText(rendererValues, storeDir)).toBe(false)
    expect(containsSensitiveText(rendererValues, serviceBin)).toBe(false)

    const stateDb = await readSqliteStoreBytes(storeDir)
    expect(stateDb.includes(secretRef)).toBe(true)
    expect(stateDb.includes(secretValue)).toBe(false)
  })

  it("completes a chat-first Web turn through the Anthropic Messages provider", async () => {
    const provider = await listenAnthropicProvider()
    const storeDir = await createTempDir("wanex-assistant-anthropic-provider-")
    const workspaceRoot = await createTempDir("wanex-assistant-anthropic-context-")
    await writeFile(
      join(workspaceRoot, "AGENTS.md"),
      "Use the configured Anthropic conversation provider."
    )
    const app = await startRealProviderApp({
      storeDir,
      baseUrl: provider.baseUrl,
      env: {
        WANEX_ASSISTANT_REAL_PROVIDER_KEY: secretValue
      },
      protocol: "anthropic-messages",
      providerId: "anthropic",
      modelId: "assistant-anthropic-real-provider-model",
      agentContextProfile: {
        instructions: {
          cwd: workspaceRoot,
          projectRoot: workspaceRoot,
          trustProject: true
        }
      }
    })

    const response = await postJson(`${app.url}/wanex/assistant/request`, {
      kind: "web.request",
      operation: "dispatchAction",
      requestId: "assistant_anthropic_real_provider_turn",
      action: {
        type: "submit-conversation",
        input: {
          text: userText
        }
      }
    })
    const snapshot = await waitForConversationTerminal(app)
    const webSnapshot = app.controller.snapshot()

    expect(provider.requests).toHaveLength(1)
    expect(provider.requests[0]).toMatchObject({
      apiKey: secretValue,
      anthropicVersion: "2023-06-01",
      body: {
        model: "assistant-anthropic-real-provider-model",
        system: expect.stringContaining(
          "Use the configured Anthropic conversation provider."
        ),
        messages: [{ role: "user", content: userText }],
        max_tokens: 32768,
        stream: true
      }
    })
    expect(response).toMatchObject({
      kind: "web.response",
      ok: true,
      operation: "dispatchAction",
      actionResult: { ok: true }
    })
    expect(snapshot.web.conversation).toMatchObject({
      state: "succeeded",
      operation: {
        result: {
          assistantText
        },
        capabilities: {
          terminal: true,
          regeneratable: true
        }
      }
    })
    expect(JSON.stringify(webSnapshot.conversation.historyRows)).toContain(assistantText)

    const rendererValues = [response, snapshot, webSnapshot]
    const rendererSerialized = JSON.stringify(rendererValues)
    expect(rendererSerialized).not.toContain(secretRef)
    expect(rendererSerialized).not.toContain(secretValue)
    expect(containsSensitiveText(rendererValues, storeDir)).toBe(false)
    expect(containsSensitiveText(rendererValues, serviceBin)).toBe(false)

    const stateDb = await readSqliteStoreBytes(storeDir)
    expect(stateDb.includes(secretRef)).toBe(true)
    expect(stateDb.includes(secretValue)).toBe(false)
  })

  it("keeps an exhausted Anthropic stream failure visible and continuable after five reconnects", async () => {
    const provider = await listenAnthropicProvider({ interrupted: true })
    const storeDir = await createTempDir("wanex-assistant-anthropic-interrupted-")
    const app = await startRealProviderApp({
      storeDir,
      baseUrl: provider.baseUrl,
      env: {
        WANEX_ASSISTANT_REAL_PROVIDER_KEY: secretValue
      },
      protocol: "anthropic-messages",
      providerId: "anthropic",
      modelId: "assistant-anthropic-interrupted-model"
    })

    const response = await postJson(`${app.url}/wanex/assistant/request`, {
      kind: "web.request",
      operation: "dispatchAction",
      requestId: "assistant_anthropic_interrupted_turn",
      action: {
        type: "submit-conversation",
        input: {
          text: "preserve this interrupted Anthropic question"
        }
      }
    })
    // Navigation reads no longer supply accidental latency for Provider backoff.
    // Observe the sixth fixture request within the unchanged 30s test deadline,
    // then retain the original terminal-state, no-extra-request and secret guards.
    await vi.waitFor(() => expect(provider.requests).toHaveLength(6), { timeout: 10_000 });
    const snapshot = await waitForConversationTerminal(app, {
      includeRecovery: true
    })
    const webSnapshot = app.controller.snapshot()

    expect(snapshot.web.conversation).toMatchObject({
      state: "failed",
      operation: {
        error: {
          code: "provider_connection_lost",
          category: "runtime"
        },
        capabilities: {
          terminal: true,
          continuable: true,
          cancellable: false,
          regeneratable: true,
          steerable: false
        }
      }
    })
    expect(JSON.stringify([
      response,
      snapshot.web.conversation,
      webSnapshot.conversation
    ])).toContain("preserve this interrupted Anthropic question")
    expect(provider.requests).toHaveLength(6)
    expect(provider.requests.every(request => JSON.stringify(request.body) === JSON.stringify(provider.requests[0]!.body))).toBe(true)
    expect(provider.requests[0]?.apiKey).toBe(secretValue)

    const stillRunning = await fetch(`${app.url}/`)
    expect(stillRunning.status).toBe(200)
    expect(await stillRunning.text()).toContain("data-app-root")

    const rendererValues = [response, snapshot, webSnapshot]
    const rendererSerialized = JSON.stringify(rendererValues)
    expect(rendererSerialized).not.toContain(secretRef)
    expect(rendererSerialized).not.toContain(secretValue)
    expect(containsSensitiveText(rendererValues, storeDir)).toBe(false)
    expect(containsSensitiveText(rendererValues, serviceBin)).toBe(false)
  })

  it("keeps the Assistant Local host alive when environment resolution fails", async () => {
    const storeDir = await createTempDir("wanex-assistant-local-missing-secret-")
    const app = await startRealProviderApp({
      storeDir,
      baseUrl: "http://127.0.0.1:9/v1",
      env: {}
    })

    const response = await postJson(`${app.url}/wanex/assistant/request`, {
      kind: "web.request",
      operation: "dispatchAction",
      requestId: "assistant_local_missing_secret_turn",
      action: {
        type: "submit-conversation",
        input: {
          text: "this turn should fail safely"
        }
      }
    })

    expect(response).toMatchObject({
      kind: "web.response",
      ok: true,
      operation: "dispatchAction",
      actionResult: {
        ok: true,
        snapshot: {
          conversation: {
            operation: {
              kind: "assistant.conversation-operation"
            }
          }
        }
      }
    })
    const failed = await waitForConversationTerminal(app)
    expect(failed.web.conversation).toMatchObject({
      state: "failed",
      operation: {
        error: {
          code: "conversation_operation_failed",
          category: "runtime"
        },
        capabilities: {
          terminal: true
        }
      }
    })
    const serialized = JSON.stringify(response)
    expect(serialized).not.toContain(secretRef)
    expect(serialized).toContain("environment secret not found: WANEX_ASSISTANT_REAL_PROVIDER_KEY")
    expect(containsSensitiveText(response, storeDir)).toBe(false)
    expect(containsSensitiveText(response, serviceBin)).toBe(false)

    const stillRunning = await fetch(`${app.url}/`)
    expect(stillRunning.status).toBe(200)
    expect(await stillRunning.text()).toContain(
      "data-app-root"
    )
  })
})

async function waitForConversationTerminal(
  app: AssistantWebApp,
  options: { readonly includeRecovery?: boolean } = {}
): Promise<Awaited<ReturnType<AssistantWebApp["readSnapshot"]>>> {
  let latest: Awaited<ReturnType<AssistantWebApp["readSnapshot"]>> | undefined
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const snapshot = await app.readSnapshot()
    latest = snapshot
    const operation = snapshot.web.conversation.operation
    if (
      operation?.capabilities.terminal ||
      (options.includeRecovery && operation?.state === "recovery_required")
    ) {
      return snapshot
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(
    `real-provider conversation did not finish: ${JSON.stringify(latest?.web.conversation)}`
  )
}

async function waitForTeamRound(
  app: AssistantWebApp,
  conversationId: string
) {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const result = await app.teamConversations.readConversation({
      conversationId
    })
    if (
      result.kind === "assistant.team-conversation.found" &&
      result.page.rounds.some((round) => round.status !== "running")
    ) {
      return result.page
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error("real-provider Team discussion round did not finish")
}

async function startRealProviderApp(options: {
  readonly storeDir: string
  readonly baseUrl: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly protocol?: "openai-chat-completions" | "anthropic-messages" | "gemini-generate-content"
  readonly providerId?: string
  readonly modelId?: string
  readonly agentContextProfile?: AgentContextProfile
}): Promise<AssistantWebApp> {
  const protocol = options.protocol ?? "openai-chat-completions"
  const app = await startAssistantWebApp({
    browserAssets,
    storage: {
      kind: "store-dir",
      mode: "persistent",
      storeDir: options.storeDir
    },
    serviceBin,
    ...(options.agentContextProfile === undefined
      ? {}
      : { agentContextProfile: options.agentContextProfile }),
    modelEndpoints: {
      endpoints: [
        {
          id: "assistant-local-real-provider",
          connection: {
            id: "assistant-local-real-provider",
            providerId: options.providerId ?? "openai-compatible",
            baseUrl: options.baseUrl,
            secretRef
          },
          protocol: {
            id: protocol,
            ...(protocol === "anthropic-messages"
              ? { version: "2023-06-01" }
              : {})
          },
          model: {
            id: options.modelId ?? modelId,
            operations: ["conversation"],
            inputModalities: ["text"],
            outputModalities: ["text"],
            features: ["tool_calling"],
            catalog: {
              source: "custom",
              catalogId: "assistant-host.real-provider-test",
              revision: "1"
            }
          }
        }
      ],
      activeEndpointId: "assistant-local-real-provider"
    },
    secretResolver: new SecretResolver([
      new EnvSecretProvider(options.env)
    ]),
    web: {
      hostname: "127.0.0.1",
      port: 0,
    }
  })
  apps.push(app)
  return app
}

async function listenOpenAICompatibleProvider(): Promise<{
  readonly baseUrl: string
  readonly requests: Array<{
    readonly authorization: string
    readonly body: unknown
  }>
}> {
  const requests: Array<{
    readonly authorization: string
    readonly body: unknown
  }> = []
  const server = createServer(async (request, response) => {
    if (request.method === "GET" && request.url?.endsWith("/models")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: modelId }] })); return;
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (handleSessionTitleRequest(body, response)) return;
    requests.push({
      authorization: request.headers.authorization ?? "",
      body
    })
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache"
    })
    response.end([
      `data: ${JSON.stringify({
        choices: [{ delta: { content: assistantText }, finish_reason: null }]
      })}\n\n`,
      `data: ${JSON.stringify({
        choices: [{ delta: {}, finish_reason: "stop" }]
      })}\n\n`,
      "data: [DONE]\n\n"
    ].join(""))
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  servers.push(server)
  const address = server.address()
  if (address === null || typeof address === "string") {
    throw new Error("provider fixture did not expose a TCP address")
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests
  }
}

async function listenControlledProviderRemovalProvider(): Promise<{
  readonly baseUrl: string
  readonly requests: Array<{
    readonly authorization: string
    readonly body: unknown
  }>
  releaseSelected(): boolean
}> {
  const requests: Array<{
    readonly authorization: string
    readonly body: unknown
  }> = []
  let heldResponse: import("node:http").ServerResponse | undefined
  let released = false
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown
    if (handleSessionTitleRequest(body, response)) return;
    requests.push({
      authorization: request.headers.authorization ?? "",
      body
    })
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache"
    })
    if (requestModel(body) === "active-removal-selected-model") {
      if (heldResponse !== undefined) {
        response.end(textStream("unexpected duplicate selected request"))
        return
      }
      heldResponse = response
      response.write(`data: ${JSON.stringify({
        choices: [{
          delta: { content: "selected response" },
          finish_reason: null
        }]
      })}\n\n`)
      return
    }
    response.end(textStream(assistantText))
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  servers.push(server)
  const address = server.address()
  if (address === null || typeof address === "string") {
    throw new Error("controlled Provider fixture did not expose a TCP address")
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    releaseSelected() {
      if (heldResponse === undefined || released) return false
      released = true
      heldResponse.end([
        `data: ${JSON.stringify({
          choices: [{
            delta: { content: " completed after Provider removal" },
            finish_reason: "stop"
          }]
        })}\n\n`,
        "data: [DONE]\n\n"
      ].join(""))
      return true
    }
  }
}

async function listenAnthropicProvider(options: {
  readonly interrupted?: boolean
} = {}): Promise<{
  readonly baseUrl: string
  readonly requests: Array<{
    readonly apiKey: string
    readonly anthropicVersion: string
    readonly body: unknown
  }>
}> {
  const requests: Array<{
    readonly apiKey: string
    readonly anthropicVersion: string
    readonly body: unknown
  }> = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (handleSessionTitleRequest(body, response)) return;
    requests.push({
      apiKey: headerValue(request.headers["x-api-key"]),
      anthropicVersion: headerValue(request.headers["anthropic-version"]),
      body
    })
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache"
    })
    const events = options.interrupted
      ? [
          { type: "message_start", message: { usage: { input_tokens: 8 } } },
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "partial Anthropic output" } }
        ]
      : [
          { type: "message_start", message: { usage: { input_tokens: 8 } } },
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: assistantText } },
          { type: "content_block_stop", index: 0 },
          { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 6 } },
          { type: "message_stop" }
        ]
    response.end(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""))
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  servers.push(server)
  const address = server.address()
  if (address === null || typeof address === "string") {
    throw new Error("Anthropic provider fixture did not expose a TCP address")
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests
  }
}

function headerValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? ""
}

async function listenTeamPassProvider(protocol: "openai-chat-completions" | "gemini-generate-content"): Promise<{
  readonly baseUrl: string
  readonly requests: Array<{
    readonly authorization: string
    readonly body: unknown
  }>
}> {
  const requests: Array<{
    readonly authorization: string
    readonly body: unknown
  }> = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown
    if (handleSessionTitleRequest(body, response)) return;
    requests.push({
      authorization: request.headers.authorization ?? "",
      body
    })
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache"
    })
    if (protocol === "gemini-generate-content") {
      const deliveryId = geminiTeamPassDeliveryId(body)
      const hasResult = isRecord(body) && Array.isArray(body.contents) && body.contents.some((content) =>
        isRecord(content) && Array.isArray(content.parts) && content.parts.some((part) => isRecord(part) && part.functionResponse !== undefined))
      const parts = deliveryId === undefined || hasResult
        ? [{ text: deliveryId === undefined ? "Team agent initialized." : "Pass recorded." }]
        : [{ functionCall: { name: "team_pass", id: "call_local_team_pass", args: { deliveryId, reason: "No useful contribution" } }, thoughtSignature: "gemini-team-signature" }]
      response.end(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }] })}\n\n`)
      return
    }
    const deliveryId = teamPassDeliveryId(body)
    if (deliveryId === undefined) {
      response.end(textStream("Team agent initialized."))
      return
    }
    if (!requestHasToolResult(body, "call_local_team_pass")) {
      response.end([
        `data: ${JSON.stringify({
          choices: [{
            delta: {
              tool_calls: [{
                index: 0,
                id: "call_local_team_pass",
                type: "function",
                function: {
                  name: "team_pass",
                  arguments: JSON.stringify({
                    deliveryId,
                    reason: "No useful contribution"
                  })
                }
              }]
            },
            finish_reason: null
          }]
        })}\n\n`,
        `data: ${JSON.stringify({
          choices: [{ delta: {}, finish_reason: "tool_calls" }]
        })}\n\n`,
        "data: [DONE]\n\n"
      ].join(""))
      return
    }
    response.end(textStream("Pass recorded."))
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  servers.push(server)
  const address = server.address()
  if (address === null || typeof address === "string") {
    throw new Error("Team pass provider fixture did not expose a TCP address")
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests
  }
}

function textStream(text: string): string {
  return [
    `data: ${JSON.stringify({
      choices: [{ delta: { content: text }, finish_reason: null }]
    })}\n\n`,
    `data: ${JSON.stringify({
      choices: [{ delta: {}, finish_reason: "stop" }]
    })}\n\n`,
    "data: [DONE]\n\n"
  ].join("")
}

function requestHasTeamPassTool(body: unknown, deliveryId: string): boolean {
  if (!isRecord(body) || !Array.isArray(body.tools)) return false
  return body.tools.some((tool) =>
    isRecord(tool) &&
    isRecord(tool.function) &&
    tool.function.name === "team_pass" &&
    isRecord(tool.function.parameters) &&
    isRecord(tool.function.parameters.properties) &&
    isRecord(tool.function.parameters.properties.deliveryId) &&
    tool.function.parameters.properties.deliveryId.const === deliveryId
  )
}

function geminiTeamPassDeliveryId(body: unknown): string | undefined {
  if (!isRecord(body) || !Array.isArray(body.tools)) return undefined
  for (const group of body.tools) {
    if (!isRecord(group) || !Array.isArray(group.functionDeclarations)) continue
    for (const tool of group.functionDeclarations) {
      if (!isRecord(tool) || tool.name !== "team_pass" || !isRecord(tool.parametersJsonSchema)) continue
      const properties = tool.parametersJsonSchema.properties
      if (isRecord(properties) && isRecord(properties.deliveryId) && typeof properties.deliveryId.const === "string") return properties.deliveryId.const
    }
  }
  return undefined
}

function teamPassDeliveryId(body: unknown): string | undefined {
  if (!isRecord(body) || !Array.isArray(body.tools)) return undefined
  for (const tool of body.tools) {
    if (
      isRecord(tool) &&
      isRecord(tool.function) &&
      tool.function.name === "team_pass" &&
      isRecord(tool.function.parameters) &&
      isRecord(tool.function.parameters.properties) &&
      isRecord(tool.function.parameters.properties.deliveryId) &&
      typeof tool.function.parameters.properties.deliveryId.const === "string"
    ) {
      return tool.function.parameters.properties.deliveryId.const
    }
  }
  return undefined
}

function requestHasToolResult(body: unknown, toolCallId: string): boolean {
  if (!isRecord(body) || !Array.isArray(body.messages)) return false
  return body.messages.some((message) =>
    isRecord(message) &&
    message.role === "tool" &&
    message.tool_call_id === toolCallId
  )
}

function requestModel(body: unknown): string | undefined {
  return isRecord(body) && typeof body.model === "string"
    ? body.model
    : undefined
}

async function waitForProviderRequestCount(
  requests: readonly unknown[],
  count: number
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (requests.length >= count) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`Provider fixture did not receive ${count} requests`)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

async function readSqliteStoreBytes(storeDir: string): Promise<Buffer> {
  const main = await readFile(join(storeDir, "state.db"))
  const wal = await readFile(join(storeDir, "state.db-wal")).catch(() => Buffer.alloc(0))
  return Buffer.concat([main, wal])
}

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url)
  expect(response.status).toBe(200)
  return await response.text()
}

async function postJson(url: string, body: unknown): Promise<unknown> {
  const hostSessionToken = await readHostSessionToken(url)
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-wanex-host-session": hostSessionToken
    },
    body: JSON.stringify(body)
  })
  expect(response.status).toBe(200)
  return await response.json()
}

async function readHostSessionToken(url: string): Promise<string> {
  const root = new URL("/", url)
  const response = await fetch(root)
  expect(response.status).toBe(200)
  const html = await response.text()
  const match = /data-host-session-token="([^"]+)"/.exec(html)
  if (match?.[1] === undefined) {
    throw new Error("assistant host document did not include a session token")
  }
  return match[1]
}

async function closeServer(server: Server | undefined): Promise<void> {
  if (server === undefined || !server.listening) return
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) resolve()
      else reject(error)
    })
  })
}

class MemorySecretStore implements SecretStorePort {
  readonly scheme = "test-secret"
  private readonly values = new Map<string, string>()

  async put(request: {
    readonly ref: string
    readonly value: string
  }): Promise<void> {
    this.values.set(request.ref, request.value)
  }

  async delete(ref: string): Promise<void> {
    this.values.delete(ref)
  }

  async resolve(
    ref: string,
    _context?: SecretResolveContext
  ): Promise<InMemoryResolvedSecret> {
    const value = this.values.get(ref)
    if (value === undefined) {
      throw new Error("test credential is not configured")
    }
    return new InMemoryResolvedSecret({
      ref,
      provider: this.scheme,
      value
    })
  }

  refs(): string[] {
    return [...this.values.keys()].sort()
  }
}
