import { describe, expect, it } from "vite-plus/test"
import { WanexAppAgentContextRefreshMonitor } from "../src/context-monitor.js"
import { projectWanexAppSessionInputProvenanceReadModel } from "../src/read-model.js"

describe("Wave 1 app regressions", () => {
  it("handles transient context monitor refresh failures without unhandled rejections", async () => {
    let calls = 0
    const monitor = new WanexAppAgentContextRefreshMonitor({
      manager: {
        refresh: async () => {
          calls += 1
          if (calls === 1) throw new Error("transient fs error")
          return { changed: false, revision: 1, profile: {} } as never
        }
      } as never
    })
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on("unhandledRejection", onUnhandled)
    try {
      monitor.start({ intervalMs: 100 })
      await new Promise((resolve) => setTimeout(resolve, 260))
      await monitor.stop()
      expect(calls).toBeGreaterThanOrEqual(2)
      expect(unhandled).toEqual([])
      expect(monitor.status().refreshCount).toBeGreaterThanOrEqual(1)
    } finally {
      process.off("unhandledRejection", onUnhandled)
    }
  })

  it("does not report hasClientField when user text merely mentions the word client", () => {
    const model = projectWanexAppSessionInputProvenanceReadModel("sess_1", [
      {
        id: "in_1",
        sessionId: "sess_1",
        principalId: "user",
        idempotencyKey: "k_1",
        inputType: "user",
        content: [{ id: "part_1", type: "text", text: 'Please check the "client" config.' }],
        origin: { kind: "interactive", metadata: { conversationMode: "chat" } },
        status: "promoted",
        createdAt: 1,
        updatedAt: 1
      }
    ])
    expect(model.hasClientField).toBe(false)
  })
})
