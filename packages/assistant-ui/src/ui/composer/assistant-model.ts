import type { ConversationAssistantSelection } from "@wanex/assistant/assistants";
import type { Snapshot } from "../../application/model.js";
import { projectSettings, projectAttachmentInput } from "../../application/view/settings.js";
import { projectProviderRunGate } from "../../application/providers/readiness.js";

export type AssistantDraft = ConversationAssistantSelection;

/** Composer-only projection. Settings and the Host's default model remain canonical. */
export function assistantComposerSnapshot(snapshot: Snapshot, draft: AssistantDraft): Snapshot {
  if (
    draft.assistant === null ||
    !snapshot.modelEndpoints.ok ||
    !snapshot.settings.ok ||
    !snapshot.home.ok
  )
    return snapshot;
  const endpointId =
    draft.overrides?.modelEndpointId ??
    draft.assistant?.modelEndpointId ??
    snapshot.modelEndpoints.value.activeEndpointId;
  if (endpointId === undefined) return snapshot;
  const choice =
    draft.overrides?.reasoningOptionId !== undefined
      ? draft.overrides.reasoningOptionId
      : draft.overrides?.modelEndpointId === undefined ||
          draft.overrides.modelEndpointId === draft.assistant.modelEndpointId
        ? draft.assistant.reasoningOptionId
        : undefined;
  const endpoints = {
    ...snapshot.modelEndpoints.value,
    activeEndpointId: endpointId,
    endpoints: snapshot.modelEndpoints.value.endpoints.map((endpoint) => {
      const { reasoningOptionId, ...base } = endpoint;
      const effective = endpoint.id === endpointId ? choice : undefined;
      return {
        ...base,
        active: endpoint.id === endpointId,
        ...(effective === null
          ? {}
          : (effective ?? reasoningOptionId) === undefined
            ? {}
            : { reasoningOptionId: effective ?? reasoningOptionId! }),
      };
    }),
  };
  const selected = endpoints.endpoints.find((endpoint) => endpoint.id === endpointId);
  const canRun =
    selected !== undefined && (selected.protocol.id === "fake" || selected.credentialConfigured);
  const providerReadiness = {
    activeEndpointId: endpointId,
    endpointCount: endpoints.endpoints.length,
    status:
      selected === undefined
        ? ("missing_active_endpoint" as const)
        : canRun
          ? ("ready" as const)
          : ("missing_required_credential" as const),
    reason:
      selected === undefined
        ? ("active_endpoint_missing" as const)
        : canRun
          ? ("active_endpoint_ready" as const)
          : ("active_endpoint_missing_credential" as const),
    canRun,
    attentionRequired: !canRun,
    requiresCredential: selected !== undefined && selected.protocol.id !== "fake",
    credentialConfigured: selected?.credentialConfigured ?? false,
    ...(selected === undefined ? {} : { activeEndpoint: selected }),
    ...(selected !== undefined &&
    !selected.model.inputModalities.includes("image") &&
    endpoints.imageUnderstandingEndpointId !== undefined
      ? { imagesDescribed: true as const }
      : {}),
    ...(snapshot.home.value.providerReadiness.documentsExtracted === true
      ? { documentsExtracted: true as const }
      : {}),
  };
  const projected = {
    ...snapshot,
    settings: {
      ...snapshot.settings,
      value: {
        ...snapshot.settings.value,
        profile: {
          ...snapshot.settings.value.profile,
          activeModelEndpointId: endpointId,
        },
      },
    },
    modelEndpoints: { ...snapshot.modelEndpoints, value: endpoints },
    home: { ...snapshot.home, value: { ...snapshot.home.value, providerReadiness } },
  };
  const settings = projectSettings(
    projected,
    snapshot.status.ok ? snapshot.status.value?.state : undefined,
  );
  const attachments = projectAttachmentInput(settings);
  const {
    conversationImagesDescribedBy: _priorDescription,
    conversationImagesDescribedByMessage: _priorDescriptionMessage,
    ...view
  } = snapshot.view;
  const uploadAvailable =
    snapshot.descriptor.ok &&
    snapshot.descriptor.value.commands.some(
      (command) => command.command === "prepareConversationAttachment",
    );
  return {
    ...projected,
    view: {
      ...view,
      settings,
      providerRunGate: projectProviderRunGate(settings.profile.readiness),
      conversationCanSubmit: canRun && snapshot.conversation.canSubmit,
      conversationCanQueueFollowUp: canRun && snapshot.conversation.canQueueFollowUp,
      conversationCanSteer: canRun && snapshot.conversation.canSteer,
      conversationAttachmentCanUpload:
        attachments.canUpload && snapshot.conversation.canSubmit && uploadAvailable,
      conversationAttachmentAccept: attachments.accept,
      conversationAttachmentMessage: attachments.message,
      conversationAttachmentMessageCode: attachments.messageCode,
      ...(attachments.imagesDescribedBy === undefined
        ? {}
        : { conversationImagesDescribedBy: attachments.imagesDescribedBy }),
      ...(attachments.imagesDescribedByMessage === undefined
        ? {}
        : { conversationImagesDescribedByMessage: attachments.imagesDescribedByMessage }),
    },
  };
}
