import type { JsonValue, SessionTurnExecutionBinding, ToolExecutionRecord } from "@wanex/protocol"
import { canonicalizeToolEvidence } from "./evidence.js"

/** New user-requested execution eligibility, never an attempt-replay decision. */
export function toolExecutionBlocksRegeneration(
  execution: Pick<ToolExecutionRecord, "attemptCount" | "descriptor" | "state" | "toolName">,
  binding: Pick<SessionTurnExecutionBinding, "toolSnapshot">
): boolean {
  if (execution.attemptCount === 0) return false
  const descriptor = object(execution.descriptor)
  if (descriptor?.risk === "read_only") return false
  if (execution.state !== "succeeded" || descriptor?.risk !== "mutating" ||
    descriptor.effectScope !== "authorization" || descriptor.idempotent !== true ||
    descriptor.concurrency !== "exclusive" || descriptor.resultMode !== "immediate" ||
    descriptor.name !== execution.toolName) return true
  const runtimeBinding = object(descriptor.runtimeBinding)
  if (typeof runtimeBinding?.implementationId !== "string" || !runtimeBinding.implementationId.trim() ||
    typeof runtimeBinding.implementationRevision !== "string" || !runtimeBinding.implementationRevision.trim()) return true
  const tools = object(binding.toolSnapshot)?.tools
  if (!Array.isArray(tools)) return true
  const { runtimeBinding: _, ...declared } = descriptor
  const expected = JSON.stringify(canonicalizeToolEvidence({ descriptor: declared, runtimeBinding }, "regeneration evidence"))
  return !tools.some(tool => JSON.stringify(canonicalizeToolEvidence(tool, "frozen tool evidence")) === expected)
}

function object(value: JsonValue | undefined): Readonly<Record<string, JsonValue>> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Readonly<Record<string, JsonValue>>
    : undefined
}
