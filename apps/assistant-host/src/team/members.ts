import { readModelEndpoint, assertConversationModelSupported } from "@wanex/runtime/provider";
import { createHash } from "node:crypto";
import type { CoreStore } from "@wanex/storage";
import type { TeamStore } from "@wanex/storage/team";
import type { AddTeamParticipantRequest } from "@wanex/assistant/team";
import type { AssistantProfile } from "@wanex/assistant/assistants";
import type { PutTeamParticipantRequest, TeamConversationRecord, TeamParticipantRecord } from "@wanex/protocol";
import { readStoredAssistant, readStoredAssistantVersion } from "../assistants/store.js";

export const MEMBER_LIMIT = 8;
export function teamDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
/** Initial participants share a timestamp. Later joins retain their storage order. */
export function teamRoster(conversation: TeamConversationRecord, participants: readonly TeamParticipantRecord[]) {
  const initial = (conversation.metadata as { initialMembers?: unknown } | undefined)?.initialMembers;
  if (!Array.isArray(initial)) return participants;
  const positions = new Map<string, number>();
  for (const [index, entry] of initial.entries()) {
    if (typeof entry?.assistantId === "string") {
      positions.set(memberIdentity(conversation.id, `initial:${entry.assistantId}`).id, index);
    }
  }
  const rank = (member: TeamParticipantRecord) => member.kind === "user" ? -1
    : positions.get(member.id) ?? initial.length;
  return [...participants].sort((a, b) => rank(a) - rank(b));
}

function memberIdentity(conversationId: string, key: string) {
  const digest = teamDigest([conversationId, key]);
  return { digest, id: `tpart_member_${digest}` };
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
  const { digest, id } = memberIdentity(request.conversationId, request.idempotencyKey);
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
  const { id } = memberIdentity(request.conversationId, request.idempotencyKey);
  const replay = participants.some((member) => member.id === id);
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
