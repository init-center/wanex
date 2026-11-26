import type { ConversationAssistantPort } from "../assistants.js";

export function conversationAssistantMetadata(
  selected: Awaited<ReturnType<ConversationAssistantPort["prepare"]>> | undefined,
) {
  return selected === undefined
    ? {}
    : selected.assistant === null
      ? { assistantId: null, ...(selected.contextRef === undefined ? {} : { assistantContextRef: selected.contextRef }) }
      : {
          assistantId: selected.assistant.id,
          assistantRevision: selected.assistant.revision,
          ...(selected.contextRef === undefined
            ? {}
            : { assistantContextRef: selected.contextRef }),
          ...(selected.overrides?.modelEndpointId === undefined
            ? {}
            : { assistantModelEndpointId: selected.overrides.modelEndpointId }),
          ...(selected.overrides?.reasoningOptionId === undefined
            ? {}
            : { assistantReasoningOptionId: selected.overrides.reasoningOptionId }),
        };
}

export async function prepareConversationAssistant(
  port: ConversationAssistantPort | undefined,
  sessionId: string,
  text: string,
  turnId?: string,
) {
  const selected = await port?.prepare({
    sessionId,
    text,
    ...(turnId === undefined ? {} : { turnId }),
  });
  return {
    model: {
      ...(selected?.modelEndpointId === undefined
        ? {}
        : { modelEndpointId: selected.modelEndpointId }),
      ...(selected?.reasoningOptionId === undefined
        ? {}
        : { reasoningOptionId: selected.reasoningOptionId }),
    },
    metadata: { ...conversationAssistantMetadata(selected), ...(selected?.sourceSkill ? { selectedSkill: { ...selected.sourceSkill } } : {}) },
  };
}
