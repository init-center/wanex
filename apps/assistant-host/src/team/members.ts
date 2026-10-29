import { readModelEndpoint, assertConversationModelSupported } from "@wanex/runtime/provider";
import { createHash } from "node:crypto";
import type { CoreStore } from "@wanex/storage";
import type { TeamStore } from "@wanex/storage/team";
import type { AddTeamParticipantRequest } from "@wanex/assistant/team";
import type { AssistantProfile } from "@wanex/assistant/assistants";
import type { PutTeamParticipantRequest, TeamParticipantRecord } from "@wanex/protocol";
import { readStoredAssistant, readStoredAssistantVersion } from "../assistants/store.js";

export const MEMBER_LIMIT = 8;
export function teamDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export async function prepareMember(
  storage: CoreStore,
  request: AddTeamParticipantRequest,
  replay = false,
): Promise<{ participant: PutTeamParticipantRequest; assistant: AssistantProfile }> {
  const assistant = await readStoredAssistantVersion(
    storage,
    request.assistantId,
    request.expectedRevision,
  );
  if (assistant === null) throw new Error("Assistant version is unavailable");
  if (!replay) {
    const current = await readStoredAssistant(storage, request.assistantId);
    if (current === null || current.archived || current.revision !== request.expectedRevision)
      throw new Error("Assistant changed; select the member again");
  }
  if (assistant.modelEndpointId !== undefined && !replay) {
    const endpoint = await readModelEndpoint(storage, assistant.modelEndpointId);
    if (endpoint === null) throw new Error("Assistant model is unavailable");
    assertConversationModelSupported(endpoint.protocol.id, endpoint.model);
  }
  const digest = teamDigest([request.conversationId, request.idempotencyKey]);
  const id = `tpart_member_${digest}`;
  return {
    assistant,
    participant: {
      id,
      conversationId: request.conversationId,
      principalId: `principal_assistant_${assistant.id}`,
      kind: "agent",
      displayName: assistant.name,
      ...(assistant.description ? { role: assistant.description } : {}),
      agentSessionId: `ses_team_${digest}`,
      metadata: {
        assistantId: assistant.id,
        assistantRevision: assistant.revision,
      },
      idempotencyKey: `assistant-team-member:${digest}`,
    },
  };
}

export async function provisionMember(
  storage: CoreStore,
  teams: TeamStore,
  request: AddTeamParticipantRequest,
): Promise<TeamParticipantRecord> {
  const participants = await teams.listTeamParticipants({ conversationId: request.conversationId });
  const digest = teamDigest([request.conversationId, request.idempotencyKey]);
  const replay = participants.some((member) => member.id === `tpart_member_${digest}`);
  const prepared = await prepareMember(storage, request, replay);
  if (
    !replay &&
    participants.some(
      (member) =>
        member.state !== "left" &&
        member.metadata !== null &&
        typeof member.metadata === "object" &&
        !Array.isArray(member.metadata) &&
        (member.metadata as Record<string, unknown>).assistantId === request.assistantId,
    )
  )
    throw new Error("Assistant is already a member of this group");
  return teams.provisionTeamParticipant(prepared.participant);
}
