import type { ToolExecutionState } from "@wanex/protocol";
import type { ConversationToolState } from "./model.js";

/** Shared by transcript projection and trusted Host presentation validation. */
export function projectConversationToolExecutionState(
  executionState: ToolExecutionState,
  turnState?: string,
): ConversationToolState {
  // Approval is durable, but waiting only describes a turn that can still run.
  // Keep this projection separate from the stored Tool outcome and its effects.
  const pending = executionState === "approved" || executionState === "approval_required" || executionState === "retry_ready" || executionState === "waiting";
  if (pending && turnState === "cancelled") return "cancelled";
  if (pending && ["failed", "interrupted", "succeeded"].includes(turnState ?? "")) return "not_continued";
  switch (executionState) {
    case "running":
      return "running";
    case "waiting":
    case "retry_ready":
      return "waiting";
    case "approved":
      return "approved";
    case "approval_required":
      return "approval_required";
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
