import type { SurfaceEvent } from "@wanex/assistant/surface";
import type { ClientEvent } from "./contracts.js";

export function projectSurfaceEvent(
  event: SurfaceEvent,
  streamId?: string,
): ClientEvent | undefined {
  const position = streamId === undefined ? {} : { position: { streamId, sequence: event.sequence } };
  if (event.type === "assistant.surface.conversation.assistant-part-delta") {
    const conversation = event.conversation;
    if (
      conversation?.kind !== "assistant.conversation.assistant-part-delta"
    ) {
      return { kind: "snapshot-invalidated" };
    }
    return {
      kind: "assistant-part-delta",
      ...position,
      operationId: conversation.operationId,
      sessionId: conversation.sessionId,
      attemptId: conversation.attemptId,
      invocationId: conversation.invocationId,
      partId: conversation.partId,
      partType: conversation.partType,
      ...(conversation.outputPhase === undefined ? {} : { outputPhase: conversation.outputPhase }),
      text: conversation.text,
      at: conversation.at,
      sequence: event.sequence,
    };
  }
  if (event.type === "assistant.surface.conversation.operation-invalidated") {
    const conversation = event.conversation;
    return {
      kind: "snapshot-invalidated",
      ...position,
      ...(conversation?.kind !== "assistant.conversation.operation-invalidated"
        ? {}
        : {
            ...(conversation.conversationId === undefined ? {} : { conversationId: conversation.conversationId }),
            ...(conversation.attention === undefined ? {} : { attention: conversation.attention }),
            cause: conversation.cause,
            operationId: conversation.operationId,
            sessionId: conversation.sessionId,
            ...(conversation.completedInvocationId === undefined ? {} : { completedInvocationId: conversation.completedInvocationId }),
            ...(conversation.reconnect === undefined ? {} : { reconnect: { ...conversation.reconnect, sequence: event.sequence, at: conversation.at } }),
          }),
    };
  }
  if (event.type === "assistant.surface.team.invalidated" && event.team?.attention && event.team.conversationId) {
    return { kind: "snapshot-invalidated", ...position, conversationId: event.team.conversationId, attention: event.team.attention };
  }
  return invalidatesSnapshot(event.type)
    ? { kind: "snapshot-invalidated", ...position }
    : undefined;
}

function invalidatesSnapshot(type: SurfaceEvent["type"]): boolean {
  return type === "assistant.surface.state_changed" ||
    type === "assistant.surface.command-catalog.invalidated" ||
    type === "assistant.surface.command-execution.invalidated" ||
    type === "assistant.surface.side-query.invalidated" ||
    type === "assistant.surface.plan.invalidated" ||
    type === "assistant.surface.goal.invalidated" ||
    type === "assistant.surface.team.invalidated" ||
    type === "assistant.surface.plugin-management.invalidated" ||
    type === "assistant.surface.schedule.invalidated";
}
