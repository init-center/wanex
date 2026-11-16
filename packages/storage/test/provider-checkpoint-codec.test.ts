import { expect, it } from "vite-plus/test"
import type { JsonValue } from "@wanex/protocol"
import { digestCanonicalJson } from "../src/codec-canonical.js"
import { fromRpcFinishProviderInvocationReceipt } from "../src/codec-provider-invocations.js"

const response = {
  parts: [{ type: "text", id: "part", text: "private model text" }],
  providerState: [], finish: { type: "finish", reason: "stop" },
  usage: { inputTokens: 32, outputTokens: 8, metadata: { secret: "private provider metadata" } },
  metrics: { timeToFirstTokenMs: 22 },
  contextUsage: { systemPromptTokens: 3, toolDefinitionTokens: 4, conversationTokens: 5, inputTokens: 32 }
} satisfies JsonValue

function receipt(checkpoint: JsonValue, digest = digestCanonicalJson(checkpoint)): JsonValue {
  return { invocation: {
    id: "pinv_fixture", session_id: "session", turn_id: "turn", attempt_id: "attempt", input_id: "input", job_id: "job",
    step: 8, invocation_number: 1, execution_binding_digest: "1".repeat(64), request_digest: "2".repeat(64),
    input_resources: [], state: "succeeded", output_observed: true, started_at: 1, updated_at: 2,
    response_checkpoint: checkpoint, response_digest: digest
  } }
}

it("decodes a committed receipt without changing checkpoint evidence", () => {
  const value = fromRpcFinishProviderInvocationReceipt(receipt(response))
  expect(value.invocation.responseCheckpoint).toEqual(response)
  expect(value.invocation.responseDigest).toBe(digestCanonicalJson(response))
})

it("rejects an altered wire receipt and retains only bounded checksum diagnostics", () => {
  const expected = digestCanonicalJson(response)
  const wire = { ...response, parts: [{ type: "text", id: "part", text: "altered private text" }] }
  try { fromRpcFinishProviderInvocationReceipt(receipt(wire, expected)); expect.fail("must reject altered checkpoint") }
  catch (error) {
    expect(error).toBeInstanceOf(Error)
    const failure = error as Error
    expect(failure.name).toBe("ProviderInvocationCheckpointError")
    expect(failure.message).toContain(`"expected":"${expected}"`)
    expect(failure.message).toContain(`"wire":"${digestCanonicalJson(wire)}"`)
    expect(failure.message).not.toMatch(/private|metadata|secret/)
    expect(failure.message.length).toBeLessThan(512)
  }
})

it("distinguishes projection drift from a changed wire hash without accepting either", () => {
  const wire = { ...response, unrecognized: "private future field" }
  try { fromRpcFinishProviderInvocationReceipt(receipt(wire)); expect.fail("must reject projection drift") }
  catch (error) {
    const failure = error as Error
    expect(failure.name).toBe("ProviderInvocationCheckpointError")
    expect(failure.message).toContain(`"wire":"${digestCanonicalJson(wire)}"`)
    expect(failure.message).toContain(`"decoded":"${digestCanonicalJson(response)}"`)
    expect(failure.message).not.toContain("private future field")
  }
})

it.each(["missing-checkpoint", "missing-digest"])("keeps %s invalid and does not retain arbitrary identifiers or digest strings", kind => {
  const value = receipt(response) as { invocation: Record<string, JsonValue> }
  value.invocation.id = "private credential/invalid id"
  if (kind === "missing-checkpoint") value.invocation.response_checkpoint = null
  else value.invocation.response_digest = null
  expect(() => fromRpcFinishProviderInvocationReceipt(value)).toThrow(/checkpoint digest is invalid/)
  try { fromRpcFinishProviderInvocationReceipt(value) } catch(error) {
    expect((error as Error).message).not.toContain("private credential")
  }
})

it.each(["reasoning", "thinking"])("retains independent %s through a rejected checkpoint and exact digest", stateKind => {
  const state = { providerId: "fixture", modelId: "fixture", stateKind, replayPolicy: "required", payload: { reasoning_content: "Independent state" } }
  const checkpoint = { parts: [{ type: "reasoning", id: "thought", text: "Independent state", providerState: state }],
    providerState: [state], finish: { type: "finish", reason: "tool_calls" },
    rejectedToolCall: { index: 0, code: "invalid_json", inputBytes: 1, inputSha256: "a".repeat(64) } } satisfies JsonValue
  expect(fromRpcFinishProviderInvocationReceipt(receipt(checkpoint)).invocation.responseCheckpoint).toEqual(checkpoint)
})

it.each(["tool_replay", "response_id", "opaque"])("rejects %s state associated with a rejected batch", stateKind => {
  const state = { providerId: "fixture", modelId: "fixture", stateKind, replayPolicy: "required", payload: {} }
  const checkpoint = { parts: [], providerState: [state], finish: { type: "finish", reason: "tool_calls" },
    rejectedToolCall: { index: 0, code: "invalid_json", inputBytes: 1, inputSha256: "a".repeat(64) } } satisfies JsonValue
  expect(() => fromRpcFinishProviderInvocationReceipt(receipt(checkpoint))).toThrow(/rejected tool evidence/)
})

it("rejects orphaned part state even when message state is empty", () => {
  const state = { providerId: "fixture", modelId: "fixture", stateKind: "reasoning", replayPolicy: "required", payload: {} }
  const checkpoint = { parts: [{ type: "reasoning", id: "thought", text: "Thought", providerState: state }],
    providerState: [], finish: { type: "finish", reason: "tool_calls" },
    rejectedToolCall: { index: 0, code: "invalid_json", inputBytes: 1, inputSha256: "a".repeat(64) } } satisfies JsonValue
  expect(() => fromRpcFinishProviderInvocationReceipt(receipt(checkpoint))).toThrow(/rejected tool evidence/)
})
