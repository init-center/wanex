import { expect, it } from "vite-plus/test"
import { createStorageTestStore } from "@wanex/storage/testing"
import { createWanexApp } from "../src/internal-index.js"
import { createStoreDir, serviceBin } from "./helpers.js"
import { appTestModelEndpoint } from "./model-endpoint-fixture.js"
import { submitTestTurn } from "./durable-turn-test-fixture.js"
import { modelEndpointConfigKey, modelEndpointExecutionBinding } from "@wanex/runtime/provider"

it("remembers a model-specific choice through restart, fences stale controls and freezes admitted work in native storage", async () => {
  const storeDir = await createStoreDir()
  const options = { storage: { kind: "local-system-service" as const, storeDir }, artifacts: { explicitPath: serviceBin } }
  let app = await createWanexApp(options)
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir, serviceBin })
  try {
    const endpoint = { ...appTestModelEndpoint({ endpointId: "reasoning", protocolId: "openai-chat-completions" }), model: { ...appTestModelEndpoint().model, features: ["reasoning" as const], reasoning: { kind: "openai-effort" as const, options: [{ id: "low", value: "low" }, { id: "high", value: "high" }] } } }
    const initial = await app.commands.upsertModelEndpoint({ modelEndpoint: endpoint, makeActive: true })
    const selected = await app.commands.setActiveModelEndpoint({ endpointId: endpoint.id, reasoning: { optionId: "high", expectedDigest: initial.endpointDigest! } })
    expect(selected.reasoningOptionId).toBe("high")
    await storage.createSession({ id: "reasoning-session", kind: "agent" })
    const admitted = await submitTestTurn(storage, { id: "input-reasoning", turnId: "turn-reasoning", sessionId: "reasoning-session", principalId: "test", idempotencyKey: "reasoning", jobId: "job-reasoning", content: [{ type: "text", id: "part-reasoning", text: "hello" }], maxSteps: 4, modelEndpoint: { ...endpoint, reasoningOptionId: "high" } })
    expect(admitted.turn.executionBinding?.modelEndpoint.reasoningOptionId).toBe("high")
    await expect(app.commands.setActiveModelEndpoint({ endpointId: endpoint.id, reasoning: { optionId: "low", expectedDigest: initial.endpointDigest! } })).rejects.toThrow(/changed/)
    await expect(app.commands.setActiveModelEndpoint({ endpointId: endpoint.id, reasoning: { optionId: "max", expectedDigest: selected.endpointDigest! } })).rejects.toThrow(/not supported/)
    await app.dispose(); app = await createWanexApp(options)
    expect((await app.commands.readActiveModelEndpoint())?.reasoningOptionId).toBe("high")
    const low = await app.commands.setActiveModelEndpoint({ endpointId: endpoint.id, reasoning: { optionId: "low", expectedDigest: selected.endpointDigest! } })
    const [old] = await storage.listSessionTurns({ sessionId: admitted.turn.sessionId, turnIds: [admitted.turn.id] })
    expect(old?.executionBinding?.modelEndpoint.reasoningOptionId).toBe("high")
    await app.commands.setActiveModelEndpoint({ endpointId: endpoint.id, reasoning: { optionId: null, expectedDigest: low.endpointDigest! } })
    expect((await app.commands.readActiveModelEndpoint())?.reasoningOptionId).toBeUndefined()
    // Native validation independently rejects an undeclared option, even with a valid recomputed outer digest.
    const binding = modelEndpointExecutionBinding({ ...endpoint, reasoningOptionId: "high" })
    expect(binding.reasoningOptionId).toBe("high")
    expect((await storage.getConfig(modelEndpointConfigKey(endpoint.id))) as object).not.toHaveProperty("reasoningOptionId")
  } finally { await app.dispose(); await storage.dispose() }
})
