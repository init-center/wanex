import { describe, expect, it } from "vite-plus/test"
import type { JsonValue, ToolExecutionRecord } from "@wanex/protocol"
import { createToolRuntimeBinding, ToolRegistry, toolExecutionBlocksRegeneration, type ToolDefinition } from "../src/tools/index.js"

const authorization: ToolDefinition = {
  name: "authorize", description: "Authorize access", inputSchema: { type: "object" },
  risk: "mutating", effectScope: "authorization", idempotent: true,
  concurrency: "exclusive", resultMode: "immediate",
  runtimeBinding: createToolRuntimeBinding({ implementationId: "test.authorize", implementationRevision: "2", configuration: { root: "test" } }),
  async invoke(invocation) {
    return { outcome: "succeeded", toolCallId: invocation.toolCallId, content: [] }
  }
}

function fixture() {
  const registry = new ToolRegistry()
  registry.register(authorization)
  const snapshot = registry.snapshot()
  const entry = snapshot.tools[0]!
  return {
    execution: {
      attemptCount: 1, state: "succeeded", toolName: "authorize",
      descriptor: JSON.parse(JSON.stringify({ ...entry.descriptor, runtimeBinding: entry.runtimeBinding })) as Record<string, JsonValue>
    } satisfies Pick<ToolExecutionRecord, "attemptCount" | "state" | "toolName" | "descriptor">,
    binding: { toolSnapshot: JSON.parse(JSON.stringify(snapshot)) as JsonValue }
  }
}

describe("new turn eligibility after tool execution", () => {
  it("preserves optional authorization semantics through registry and frozen evidence", () => {
    const { execution, binding } = fixture()
    expect(execution.descriptor).toMatchObject({ risk: "mutating", effectScope: "authorization" })
    expect(toolExecutionBlocksRegeneration(execution, binding)).toBe(false)
    // JSON property order is not identity.
    execution.descriptor = Object.fromEntries(Object.entries(execution.descriptor).reverse())
    expect(toolExecutionBlocksRegeneration(execution, binding)).toBe(false)
  })

  it.each([
    { risk: "read_only" }, { risk: "external" }, { idempotent: false },
    { concurrency: "parallel_safe" }, { resultMode: "deferred" }, { effectScope: "other" }
  ])("rejects an invalid trusted authorization contract %j", change => {
    expect(() => new ToolRegistry().register({ ...authorization, ...change } as ToolDefinition)).toThrow()
  })

  it.each([
    { effectScope: null }, { effectScope: "other" }, { risk: "external" }, { risk: null },
    { idempotent: false }, { concurrency: "parallel_safe" }, { resultMode: "deferred" },
    { name: "other" }, { runtimeBinding: null },
    { runtimeBinding: { implementationId: " ", implementationRevision: "2" } },
    { runtimeBinding: { ...authorization.runtimeBinding, implementationRevision: "3" } },
    { runtimeBinding: { ...authorization.runtimeBinding, configurationDigest: "0".repeat(64) } },
    { effectScope: null, annotations: { readOnlyHint: true, idempotentHint: true } }
  ])("blocks missing, conflicting or merely hinted evidence %j", change => {
    const { execution, binding } = fixture()
    execution.descriptor = { ...execution.descriptor, ...change } as Record<string, JsonValue>
    expect(toolExecutionBlocksRegeneration(execution, binding)).toBe(true)
  })

  it.each([undefined, null, {}, { tools: [] }, { tools: [null, "authorize"] }])("blocks missing frozen declaration %j", toolSnapshot => {
    const { execution } = fixture()
    expect(toolExecutionBlocksRegeneration(execution, toolSnapshot === undefined ? {} : { toolSnapshot })).toBe(true)
  })

  it.each(["running", "failed", "cancelled", "recovery_required"] as const)("blocks authorization state %s", state => {
    const { execution, binding } = fixture()
    expect(toolExecutionBlocksRegeneration({ ...execution, state }, binding)).toBe(true)
  })

  it("keeps readonly and unattempted behavior without making idempotence a blanket exemption", () => {
    const { execution } = fixture()
    expect(toolExecutionBlocksRegeneration({ ...execution, descriptor: { risk: "read_only" }, state: "failed" }, {})).toBe(false)
    expect(toolExecutionBlocksRegeneration({ ...execution, descriptor: null, attemptCount: 0 }, {})).toBe(false)
    expect(toolExecutionBlocksRegeneration({ ...execution, descriptor: { risk: "mutating", idempotent: true } }, {})).toBe(true)
    expect(toolExecutionBlocksRegeneration({ ...execution, descriptor: null }, {})).toBe(true)
  })
})

it("admits isolated mutation contracts without granting regeneration or replay exemptions", () => {
  const registry = new ToolRegistry();
  registry.register({ ...authorization, effectScope: "isolated", idempotent: false });
  const { execution } = fixture();
  expect(toolExecutionBlocksRegeneration({ ...execution, descriptor: { ...execution.descriptor, effectScope: "isolated" } }, { toolSnapshot: registry.snapshot() as unknown as JsonValue })).toBe(true);
  expect(() => new ToolRegistry().register({ ...authorization, effectScope: "isolated", risk: "read_only" })).toThrow();
});
