import type { ProviderResponseCheckpoint } from "@wanex/protocol"
import type { AgentRunnerExecutionContext } from "./runner-context.js"
import type { ActiveTurnAttempt, ExecuteTurnResult } from "./types.js"

export function incompleteResponseCode(response: ProviderResponseCheckpoint): "output_limit" | "content_filter" | "incomplete_response" | "empty_response" | "invalid_tool_call" | undefined {
  if (response.rejectedToolCall !== undefined) return "invalid_tool_call"
  if (response.finish.reason === "length") return "output_limit"
  if (response.finish.reason === "content_filter") return "content_filter"
  if (response.finish.reason === "other") return "incomplete_response"
  if (response.finish.reason === "stop" && !response.parts.some(part =>
    part.type === "resource" || (part.type === "text" && part.text.trim().length > 0))) return "empty_response"
  return undefined
}

export const TOOL_CORRECTION_INSTRUCTION = "Your preceding tool-call batch contained invalid arguments. None of that batch was executed. Submit the needed calls again with each input a valid JSON object matching its tool schema. Preserve all earlier completed tool results and effects; do not restart the task or repeat earlier work."

export const OUTPUT_CONTINUATION_INSTRUCTION = "The preceding response reached its output limit. Continue the unfinished task from the current conversation and recorded tool results. Do not restart the task, repeat completed effects, or recap prior output. Check current state before any uncertain modification. Complete pending work in smaller steps and provide the remaining answer."

export async function handleIncompleteResponse(
  context: AgentRunnerExecutionContext,
  execution: ActiveTurnAttempt,
  step: number,
  completion: { readonly invocationId: string; readonly response: ProviderResponseCheckpoint }
): Promise<{ readonly status: "continue" } | { readonly status: "settled"; readonly result: ExecuteTurnResult }> {
  const response = completion.response
  const code = incompleteResponseCode(response)!
  const receipt = await context.session.finishProviderInvocation({
    ...execution, invocationId: completion.invocationId, outcome: "succeeded",
    assistantMessage: response.parts, providerState: response.providerState
  })
  if (receipt === null) throw new Error("turn lost its lease while preserving incomplete output")
  context.observeStage("provider_response_published", execution, { step, invocationId: completion.invocationId })
  const invocations = await context.session.listProviderInvocations({ turnId: execution.turnId })
  const rejected = invocations.filter(invocation => invocation.responseCheckpoint?.rejectedToolCall !== undefined)
  if (code === "invalid_tool_call" && rejected.length <= 2 && step < execution.maxSteps) return { status: "continue" }
  const limited = invocations.filter(invocation => invocation.responseCheckpoint?.finish.reason === "length")
  const last = limited.at(-2)?.responseCheckpoint
  const noProgress = last !== undefined && responseText(last) === responseText(response)
  if (code === "output_limit" && execution.maxOutputTokens === undefined &&
      limited.length <= 2 && !noProgress && step < execution.maxSteps) return { status: "continue" }
  const messages = {
    invalid_tool_call: "The model repeatedly returned invalid tool arguments. Completed operations have been preserved.",
    output_limit: "The response reached its output limit before the task finished.",
    content_filter: "The provider stopped this response because of content filtering.",
    incomplete_response: "The provider ended this response without a recognized completion reason.",
    empty_response: "The provider ended this response without an answer."
  }
  const settlement = await context.settleTurn({
    ...execution, outcome: "failed",
    error: { code, message: messages[code], finishReason: response.finish.reason },
    result: { steps: step, finishReason: response.finish.reason }, reason: messages[code]
  })
  return { status: "settled", result: { outcome: settlement.turn.state as "failed", steps: step, settlement, error: new Error(messages[code]) } }
}

function responseText(response: ProviderResponseCheckpoint): string {
  return response.parts.flatMap(part => part.type === "text" || part.type === "reasoning" ? [part.text] : []).join("")
}
