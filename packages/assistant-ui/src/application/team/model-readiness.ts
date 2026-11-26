import type { Snapshot } from "../model.js";
import { conversationModelEndpoints } from "../conversation/endpoints.js";

export interface TeamModelIssue {
  readonly kind: "missingDefault" | "missingModel" | "missingCredential";
  readonly names: string;
}

/**
 * Display preflight for the actual recipients: the mentioned members, or the
 * conversation's default recipients when nobody is mentioned. Host admission
 * remains authoritative.
 */
export function teamModelIssue(
  snapshot: Snapshot,
  mentioned: readonly string[] = [],
): TeamModelIssue | undefined {
  const page = snapshot.team.page;
  if (!page) return undefined;
  const endpoints = conversationModelEndpoints(snapshot, false);
  const recipients = page.participants.filter(
    (member) =>
      member.kind === "agent" &&
      member.state === "active" &&
      (mentioned.length > 0
        ? mentioned.includes(member.participantId)
        : page.conversation.mode === "coordinated"
          ? member.participantId === page.conversation.coordinatorParticipantId
          : true),
  );
  for (const member of recipients) {
    const assistant = page.assistants.find((item) => item.id === member.assistant?.id);
    if (!assistant) return { kind: "missingModel", names: member.displayName };
    const id = assistant.modelEndpointId ?? snapshot.view.settings.profile.activeModelEndpointId;
    const endpoint = endpoints.find((item) => item.id === id);
    if (!endpoint)
      return {
        kind: assistant.modelEndpointId ? "missingModel" : "missingDefault",
        names: member.displayName,
      };
    if (endpoint.protocol.id !== "fake" && !endpoint.credentialConfigured)
      return { kind: "missingCredential", names: member.displayName };
  }
  return undefined;
}
