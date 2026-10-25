import { expect, it } from "vite-plus/test"
import { appTestModelEndpoint } from "./model-endpoint-fixture.js"
import { reconcileModelReasoning } from "../src/model-reasoning-state.js"

it("preserves a chosen wire value and reports a changed wire value even when the option name remains", () => {
  const previous = { ...appTestModelEndpoint({ protocolId: "openai-chat-completions" }), reasoningOptionId: "high", model: { ...appTestModelEndpoint().model, reasoning: { kind: "openai-effort" as const, options: [{ id: "high", value: "high" }] } } }
  const state = { modelId: previous.model.id, protocolId: previous.protocol.id }
  const { reasoningOptionId: _old, ...base } = previous
  expect(reconcileModelReasoning(previous, base, state).endpoint.reasoningOptionId).toBe("high")
  const changed = { ...base, model: { ...base.model, reasoning: { kind: "openai-effort" as const, options: [{ id: "high", value: "max" }] } } }
  const result = reconcileModelReasoning(previous, changed, state)
  expect(result.endpoint.reasoningOptionId).toBeUndefined()
  expect(result.state.notice).toEqual({ previousOptionId: "high", reason: "value_changed" })
  expect(reconcileModelReasoning(previous, { ...changed, model: { ...changed.model, id: "other-model" } }, state).state.notice).toBeUndefined()
})
