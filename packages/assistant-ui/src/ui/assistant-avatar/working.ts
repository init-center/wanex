import type { ConversationViewModel } from "../../application/model.js";

/** The exact response owns presence; approval/recovery/waits override old stream parts. */
export function assistantIsWorking(conversation: ConversationViewModel): boolean {
  const operation = conversation.operation;
  if (
    conversation.state !== "running" ||
    operation?.state !== "running" ||
    operation.capabilities.terminal ||
    (operation.approvals?.items.length ?? 0) > 0 ||
    (operation.recovery?.items.length ?? 0) > 0
  )
    return false;
  const waiting = (part: { readonly type: string; readonly state?: string }): boolean =>
    part.type === "tool" && ["approval_required", "approved", "waiting"].includes(part.state ?? "");
  return (
    !operation.transcript.rows.some((row) => row.parts.some(waiting)) &&
    !conversation.transientAssistant?.parts.some(waiting)
  );
}
