import { describe, expect, it } from "vite-plus/test"
import { createStorageTestStore } from "@wanex/storage/testing"
import { modelEndpointExecutionBinding, modelEndpointFromExecutionBinding } from "@wanex/runtime/provider"
import { createWanexApp } from "../src/internal-index.js"
import { resolveWanexAppModelPurpose, setWanexAppModelPurpose } from "../src/model-purposes.js"
import { createStoreDir, serviceBin } from "./helpers.js"
import { appTestModelEndpoint } from "./model-endpoint-fixture.js"

describe("global model purposes", () => {
  it("shares the existing default/vision/image owners and retains choices across restart without rewriting frozen turns", async () => {
    const storeDir = await createStoreDir()
    const app = await createWanexApp({ storage: { kind: "local-system-service", storeDir }, artifacts: { explicitPath: serviceBin }, mediaGeneration: { supports: endpoint => endpoint.protocol.id === "openai-images", createWorkers: () => [] } })
    const original = appTestModelEndpoint({ endpointId: "main" })
    const vision = appTestModelEndpoint({ endpointId: "vision", inputModalities: ["text", "image"] })
    const image = { ...appTestModelEndpoint({ endpointId: "image", protocolId: "openai-images" }), model: { ...original.model, id: "image-wire", operations: ["image.generate" as const], features: [], outputModalities: ["image" as const] } }
    const frozen = modelEndpointExecutionBinding(original)
    try {
      for (const modelEndpoint of [original, vision, image]) await app.commands.upsertModelEndpoint({ modelEndpoint })
      await app.commands.setModelPurpose({ purpose: "default", endpointId: vision.id, expectedEndpointId: original.id })
      await app.commands.setModelPurpose({ purpose: "vision", endpointId: vision.id, expectedEndpointId: null })
      await app.commands.setModelPurpose({ purpose: "image-generation", endpointId: image.id, expectedEndpointId: null })
      await app.commands.setModelPurpose({ purpose: "lightweight", endpointId: original.id, expectedEndpointId: null })
      expect(await app.commands.readModelPurposes()).toEqual({ default: "vision", vision: "vision", "image-generation": "image", lightweight: "main" })
      expect((await app.commands.readActiveModelEndpoint())?.id).toBe("vision")
      expect((await app.commands.listModelEndpoints()).imageUnderstandingEndpointId).toBe("vision")
      expect((await app.commands.listModelCapabilityRoutes()).routes).toMatchObject([{ operation: "image.generate", modelEndpointId: "image" }])
      expect(modelEndpointFromExecutionBinding(frozen)).toEqual(original)
      await app.dispose()
      const next = await createWanexApp({ storage: { kind: "local-system-service", storeDir }, artifacts: { explicitPath: serviceBin } })
      try { expect(await next.commands.readModelPurposes()).toEqual({ default: "vision", vision: "vision", "image-generation": "image", lightweight: "main" }) } finally { await next.dispose() }
    } finally { await app.dispose() }
  })

  it("rejects unavailable, ineligible and stale selections without disturbing the accepted graph", async () => {
    const storeDir = await createStoreDir()
    const app = await createWanexApp({ storage: { kind: "local-system-service", storeDir }, artifacts: { explicitPath: serviceBin } })
    try {
      await app.commands.upsertModelEndpoint({ modelEndpoint: appTestModelEndpoint({ endpointId: "text" }) })
      await expect(app.commands.setModelPurpose({ purpose: "vision", endpointId: "text", expectedEndpointId: null })).rejects.toThrow("read images")
      await expect(app.commands.setModelPurpose({ purpose: "image-generation", endpointId: "text", expectedEndpointId: null })).rejects.toThrow("generate images")
      await expect(app.commands.setModelPurpose({ purpose: "default", endpointId: null, expectedEndpointId: "other" })).rejects.toThrow("changed")
      await expect(app.commands.setModelPurpose({ purpose: "lightweight", endpointId: "missing", expectedEndpointId: null })).rejects.toThrow("unavailable")
      expect(await app.commands.readModelPurposes()).toEqual({ default: "text" })
    } finally { await app.dispose() }
  })

  it("guards the selected endpoint revision at commit, and never silently switches to another provider after disconnect", async () => {
    const storeDir = await createStoreDir()
    const app = await createWanexApp({ storage: { kind: "local-system-service", storeDir }, artifacts: { explicitPath: serviceBin } })
    const storage = createStorageTestStore({ kind: "local-system-service", storeDir, mode: "oneshot", serviceBin })
    try {
      const a = appTestModelEndpoint({ endpointId: "a" }), b = appTestModelEndpoint({ endpointId: "b" })
      await app.commands.upsertModelEndpoint({ modelEndpoint: a })
      await app.commands.upsertModelEndpoint({ modelEndpoint: b })
      const guarded = Object.create(storage) as typeof storage
      guarded.compareAndApplyConfigMutations = async request => {
        await storage.applyConfigMutations({ puts: [{ key: "model.endpoint.b", value: (await storage.getConfig("model.endpoint.b"))! }], deletes: [] })
        return storage.compareAndApplyConfigMutations(request)
      }
      await expect(setWanexAppModelPurpose({ storage: guarded, purpose: "lightweight", endpointId: "b", expectedEndpointId: null })).rejects.toThrow("during selection")
      await app.commands.setModelPurpose({ purpose: "lightweight", endpointId: "a", expectedEndpointId: null })
      await app.commands.removeModelEndpointConnection({ connectionId: a.connection.id })
      expect(await app.commands.readActiveModelEndpoint()).toBeNull()
      await expect(resolveWanexAppModelPurpose({ storage, purpose: "lightweight" })).rejects.toThrow("unavailable")
      await app.commands.setModelPurpose({ purpose: "lightweight", endpointId: null, expectedEndpointId: "a" })
      expect(await resolveWanexAppModelPurpose({ storage, purpose: "lightweight" })).toBeUndefined()
    } finally { await storage.dispose(); await app.dispose() }
  })
})
