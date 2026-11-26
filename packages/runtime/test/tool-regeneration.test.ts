import { describe, expect, it } from "vite-plus/test"
import { createToolRuntimeBinding, ToolRegistry, type ToolDefinition } from "../src/tools/index.js"

const authorization: ToolDefinition = {
  name: "authorize", description: "Authorize access", inputSchema: { type: "object" },
  risk: "mutating", effectScope: "authorization", idempotent: true,
  concurrency: "exclusive", resultMode: "immediate",
  runtimeBinding: createToolRuntimeBinding({ implementationId: "test.authorize", implementationRevision: "2", configuration: { root: "test" } }),
  async invoke(invocation) {
    return { outcome: "succeeded", toolCallId: invocation.toolCallId, content: [] }
  }
}

describe("tool effect contracts", () => {
  it.each([
    { risk: "read_only" }, { risk: "external" }, { idempotent: false },
    { concurrency: "parallel_safe" }, { resultMode: "deferred" }, { effectScope: "other" }
  ])("rejects an invalid trusted authorization contract %j", change => {
    expect(() => new ToolRegistry().register({ ...authorization, ...change } as ToolDefinition)).toThrow()
  })

  it("retains observation and metering in the admitted descriptor", () => {
    for (const userEffect of ["observation", "metered"] as const) {
      const registry = new ToolRegistry();
      const {effectScope, ...tool} = authorization;
      registry.register({...tool, risk:"external", userEffect});
      expect(registry.snapshot().tools[0]?.descriptor.userEffect).toBe(userEffect);
      expect(() => new ToolRegistry().register({...authorization, userEffect})).toThrow();
    }
  })
})
