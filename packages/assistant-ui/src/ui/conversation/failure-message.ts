import type { TFunction } from "i18next";
import type { ConversationOperationError } from "@wanex/assistant";

/** UI copy follows semantic codes, never the server's language-dependent fallback. */
export function failureMessage(reason: string | undefined, t: TFunction<"conversation">): string | undefined {
  switch (reason) {
    case "provider_timeout": return t("providerFailures.timeout");
    case "provider_network": return t("providerFailures.network");
    case "provider_server": return t("providerFailures.server");
    case "provider_rate_limit": return t("providerFailures.rate_limit");
    case "provider_access_denied": return t("providerFailures.access_denied");
    case "provider_not_found": return t("providerFailures.not_found");
    case "provider_protocol": return t("providerFailures.protocol");
    case "provider_conflict": return t("providerFailures.conflict");

    case "provider_connection_lost": return t("connectionLost");
    case "provider_request_rejected": return t("providerRequestRejected");
    case "invalid_tool_call": return t("invalidToolCall");
    case "output_limit": return t("outputLimitReason");
    case "empty_response": return t("emptyAnswer");
    case "content_filter": return t("filteredAnswer");
    case "incomplete_response": return t("unknownFinish");
    case "conversation_context_capacity_exceeded": return t("contextCapacityExceeded");
    case "conversation_operation_recovery_required": return t("recoveryPending");
    default: return undefined;
  }
}

/** Surfaces exact token or attachment counts from structured context-capacity errors. */
export function formatCapacityDetail(
  error: ConversationOperationError | undefined,
  t: TFunction<"conversation">,
): string | undefined {
  if (error?.code !== "conversation_context_capacity_exceeded" || !error.capacity) return undefined;
  const parts: string[] = [];
  const { inputTokens, inputTokenCeiling, inputResources, maxInputResources, reasons } = error.capacity;
  if (reasons.includes("input_tokens_exceeded") && inputTokenCeiling !== undefined) {
    parts.push(
      t("contextCapacityTokens", {
        used: inputTokens.toLocaleString(),
        limit: inputTokenCeiling.toLocaleString(),
      }),
    );
  }
  if (reasons.includes("input_resources_exceeded") && maxInputResources !== undefined) {
    parts.push(
      t("contextCapacityResources", {
        used: inputResources.toLocaleString(),
        limit: maxInputResources.toLocaleString(),
      }),
    );
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}
