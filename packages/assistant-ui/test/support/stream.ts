import type { AssistantStream } from "../../src/application/conversation/stream.js";

export function stream(text: string, type: "text" | "reasoning" = "text", sequence = 1): AssistantStream {
  return {
    attemptId: "attempt_react", parts: [{ invocationId: "invocation_react", partId: "part_react", type, text }],
    completedInvocationIds: [], lastSequence: sequence, updatedAt: sequence, phase: type,
  };
}
