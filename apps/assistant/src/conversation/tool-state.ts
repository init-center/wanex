import type { ToolExecutionState } from "@wanex/protocol";
import type { ConversationToolState } from "./model.js";

/** Shared by transcript projection and trusted Host presentation validation. */
export function projectConversationToolExecutionState(
  executionState: ToolExecutionState | undefined,
  turnState?: string,
): ConversationToolState {
  const terminal = turnState === "cancelled" || turnState === "failed" ||
    turnState === "interrupted" || turnState === "succeeded" || turnState === "rejected";
  switch (executionState) {
    case undefined:
    case "waiting":
    case "retry_ready":
    case "approved":
    case "approval_required":
      if (terminal) return turnState === "cancelled" ? "cancelled" : "not_continued";
      return executionState === "approved" || executionState === "approval_required" ? executionState : "waiting";
    case "running":
      // A terminal owner cannot substantiate continued activity. Preserve
      // uncertainty about effects instead of inferring a successful stop.
      return terminal ? "needs_attention" : "running";
    case "succeeded":
      return "succeeded";
    case "failed":
    case "denied":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "recovery_required":
      return "needs_attention";
  }
}
