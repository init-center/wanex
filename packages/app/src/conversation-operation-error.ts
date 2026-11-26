import { conversationTermination } from "./conversation-termination.js"
import {
  SESSION_TURN_CONTEXT_CAPACITY_ERROR_KIND,
  type JsonValue,
  type SessionTurnContextCapacityReason,
  type SessionTurnRecord
} from "@wanex/protocol"
import type {
  WanexAppConversationOperationCapacityEvidence,
  WanexAppConversationOperationError,
  WanexAppConversationOperationRuntimeError
} from "./types-conversation-operation.js"

const MAX_REASON_COUNT = 2
const MAX_MESSAGE_CHARS = 512
const MAX_COMPACTION_REASON_CHARS = 1_024
const CAPACITY_REASONS = new Set<SessionTurnContextCapacityReason>([
  "input_tokens_exceeded",
  "input_resources_exceeded"
])

export function projectWanexAppConversationOperationError(
  turn: SessionTurnRecord
): WanexAppConversationOperationError {
  const termination = conversationTermination(turn)
  if (termination !== undefined) return {
    code: termination, category: "runtime", message: {
      provider_connection_lost: "The model connection was interrupted and automatic retries were exhausted. Completed work is preserved; continue to try again.",
      invalid_tool_call: "The model repeatedly returned invalid tool arguments. Completed work is preserved; continue to finish the task.",
      output_limit: "The response reached its output limit. Completed work is preserved; continue to finish the task.",
      content_filter: "The provider stopped this response because of content filtering.",
      empty_response: "The provider ended this response without an answer.",
      incomplete_response: "The provider ended this response without a recognized completion reason."
    }[termination]
  }
  const capacity = decodeCapacityEvidence(turn.error)
  if (capacity === undefined) {
    if (isRecord(turn.error) && turn.error.name === "ProviderStreamError" && isRecord(turn.error.provider) && turn.error.provider.category === "invalid_request") {
      return { code: "provider_request_rejected", category: "runtime",
        message: "The model service rejected the request. Your message and completed work are preserved." }
    }
    return {
      code: providerFailureCode(turn.error),
      category: "runtime",
      message: providerFailureMessage(turn.error) ?? originalErrorMessage(turn.error) ??
        "The response could not be completed. Your message is saved. Please try again."
    }
  }
  return {
    code: "conversation_context_capacity_exceeded",
    category: "capacity",
    message: capacityMessage(capacity.reasons),
    modelEndpointId: turn.executionBinding.modelEndpoint.endpointId,
    capacity
  }
}

function providerFailureCode(value: JsonValue | undefined): WanexAppConversationOperationRuntimeError["code"] {
  if (!isRecord(value) || value.name !== "ProviderStreamError" || !isRecord(value.provider)) return "conversation_operation_failed"
  switch (value.provider.category) {
    case "timeout": return "provider_timeout"
    case "network": return "provider_network"
    case "server": return "provider_server"
    case "rate_limit": return "provider_rate_limit"
    case "authentication":
    case "authorization": return "provider_access_denied"
    case "not_found": return "provider_not_found"
    case "protocol": return "provider_protocol"
    case "conflict": return "provider_conflict"
    default: return "conversation_operation_failed"
  }
}

function providerFailureMessage(value: JsonValue | undefined): string | undefined {
  if (!isRecord(value) || value.name !== "ProviderStreamError" || !isRecord(value.provider)) {
    return undefined
  }
  // Never project the provider's raw message/body, endpoint or credentials.
  switch (value.provider.category) {
    case "timeout": return "The model service did not respond in time. Your message is saved. You can retry or select another model."
    case "network": return "The connection to the model service failed. Your message is saved. Check your connection and try again."
    case "server": return "The model service returned an error. Your message is saved. Please try again later."
    case "rate_limit": return "The model service is rate limiting requests. Your message is saved. Please try again later."
    case "authentication":
    case "authorization": return "The model service rejected access. Check the provider credentials in Settings. Your message is saved."
    case "not_found": return "The configured model or endpoint was not found. Check the provider settings. Your message is saved."
    case "protocol": return "The model service returned an incomplete or invalid response. Your message is saved. You can try again."
    case "conflict": return "The model service could not process this request right now. Your message is saved. Please try again later."
    case "unknown": return undefined
    default: return undefined
  }
}

/** Only project the recorded message, never the error object or provider body. */
function originalErrorMessage(value: JsonValue | undefined): string | undefined {
  if (!isRecord(value) || value.kind === SESSION_TURN_CONTEXT_CAPACITY_ERROR_KIND || typeof value.message !== "string" || !value.message.trim()) return undefined
  const text = value.message.trim()
    .replace(/(\bauthorization\s*[:=]\s*)(?:(?:bearer|basic)\s+)?[^\s,;]+/gi, "$1[redacted]")
    .replace(/(\b(?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*)([^\s,;]+)/gi, "$1[redacted]")
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
  return text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}…` : text
}

function decodeCapacityEvidence(
  value: JsonValue | undefined
): WanexAppConversationOperationCapacityEvidence | undefined {
  if (
    !isRecord(value) ||
    value.kind !== SESSION_TURN_CONTEXT_CAPACITY_ERROR_KIND ||
    typeof value.message !== "string" ||
    value.message.length === 0 ||
    value.message.length > MAX_MESSAGE_CHARS
  ) {
    return undefined
  }
  const capacity = value.capacity
  if (!isRecord(capacity)) return undefined
  const reasons = decodeReasons(capacity.reasons)
  const inputTokens = nonNegativeSafeInteger(capacity.inputTokens)
  const inputResources = nonNegativeSafeInteger(capacity.inputResources)
  const requestedOutputTokens = positiveSafeInteger(
    capacity.requestedOutputTokens
  )
  const inputTokenCeiling = optionalPositiveSafeInteger(
    capacity.inputTokenCeiling
  )
  const maxInputResources = optionalPositiveSafeInteger(
    capacity.maxInputResources
  )
  const compactionReason = optionalBoundedString(
    capacity.compactionReason,
    MAX_COMPACTION_REASON_CHARS
  )
  if (
    reasons === undefined ||
    inputTokens === undefined ||
    inputResources === undefined ||
    requestedOutputTokens === undefined ||
    inputTokenCeiling === null ||
    maxInputResources === null ||
    typeof capacity.compactionAttempted !== "boolean" ||
    compactionReason === null
  ) {
    return undefined
  }
  if (
    reasons.includes("input_tokens_exceeded") &&
    (inputTokenCeiling === undefined || inputTokens <= inputTokenCeiling)
  ) {
    return undefined
  }
  if (
    reasons.includes("input_resources_exceeded") &&
    (maxInputResources === undefined || inputResources <= maxInputResources)
  ) {
    return undefined
  }
  return {
    reasons,
    inputTokens,
    ...(inputTokenCeiling === undefined ? {} : { inputTokenCeiling }),
    inputResources,
    ...(maxInputResources === undefined ? {} : { maxInputResources }),
    requestedOutputTokens,
    compactionAttempted: capacity.compactionAttempted,
    ...(compactionReason === undefined ? {} : { compactionReason })
  }
}

function decodeReasons(
  value: JsonValue | undefined
): readonly SessionTurnContextCapacityReason[] | undefined {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_REASON_COUNT ||
    !value.every(
      (reason): reason is SessionTurnContextCapacityReason =>
        typeof reason === "string" &&
        CAPACITY_REASONS.has(reason as SessionTurnContextCapacityReason)
    )
  ) {
    return undefined
  }
  const reasons = [...new Set(value)]
  return reasons.length === value.length ? reasons : undefined
}

function capacityMessage(
  reasons: readonly SessionTurnContextCapacityReason[]
): string {
  const tokens = reasons.includes("input_tokens_exceeded")
  const resources = reasons.includes("input_resources_exceeded")
  if (tokens && resources) {
    return "This request exceeds the selected model's context and resource capacity."
  }
  if (resources) {
    return "This request contains more resources than the selected model accepts."
  }
  return "This request is larger than the selected model's context capacity."
}

function nonNegativeSafeInteger(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && Number(value) >= 0
    ? Number(value)
    : undefined
}

function positiveSafeInteger(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && Number(value) > 0
    ? Number(value)
    : undefined
}

function optionalPositiveSafeInteger(
  value: unknown
): number | undefined | null {
  return value === undefined ? undefined : positiveSafeInteger(value) ?? null
}

function optionalBoundedString(
  value: unknown,
  maxChars: number
): string | undefined | null {
  return value === undefined
    ? undefined
    : typeof value === "string" && value.length <= maxChars
      ? value
      : null
}

function isRecord(
  value: unknown
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
