import { createHash } from "node:crypto";
import type { AssistantLibraryPort } from "@wanex/assistant/assistants";
import type {
  TeamConversationCommands,
  TeamConversationPort,
  CreateTeamConversationRequest,
} from "@wanex/assistant/team";

/** Fixtures publish real assistant profiles; no inline definition path exists in production. */
export async function saveTestAssistant(
  library: AssistantLibraryPort,
  definition: {
    name: string;
    description?: string;
    instructions: string;
    modelEndpointId?: string;
    access: "read_only" | "workspace";
  },
) {
  const id =
    "asst_" + createHash("sha256").update(JSON.stringify(definition)).digest("hex").slice(0, 32);
  const result = await library.save({
    id,
    expectedRevision: null,
    archived: false,
    definition: {
      name: definition.name,
      description: definition.description ?? "",
      identity: definition.instructions,
      workingRules: "",
      access: definition.access,
      ...(definition.modelEndpointId === undefined
        ? {}
        : { modelEndpointId: definition.modelEndpointId }),
    },
  });
  if (result.kind !== "assistant.saved") throw new Error("Assistant fixture conflicted");
  return { assistantId: result.assistant.id, expectedRevision: result.assistant.revision };
}

/** Member-removal/round tests need an empty active roster after valid product creation. */
export async function createEmptyTeamFixture(
  scope: {
    assistants: AssistantLibraryPort;
    teamConversations: TeamConversationPort | TeamConversationCommands;
  },
  request: Omit<CreateTeamConversationRequest, "members">,
) {
  const members = await Promise.all(
    ["Fixture Alpha", "Fixture Beta"].map((name) =>
      saveTestAssistant(scope.assistants, {
        name,
        instructions: "Fixture member; leave before the tested round.",
        access: "read_only",
      }),
    ),
  );
  const conversation = await scope.teamConversations.createConversation({ ...request, members });
  const page =
    "readConversationPage" in scope.teamConversations
      ? await scope.teamConversations.readConversationPage({
          conversationId: conversation.conversationId,
          limit: 1,
        })
      : await scope.teamConversations
          .readConversation({ conversationId: conversation.conversationId })
          .then((result) =>
            result.kind === "assistant.team-conversation.found" ? result.page : null,
          );
  if (!page) throw new Error("Missing fixture group");
  if (conversation.coordinatorParticipantId)
    await scope.teamConversations.setCoordinator({
      conversationId: conversation.conversationId,
      expectedCoordinatorParticipantId: conversation.coordinatorParticipantId,
      coordinatorParticipantId: null,
    });
  for (const participant of page.participants.filter((member) => member.kind === "agent"))
    await scope.teamConversations.updateParticipant({
      conversationId: conversation.conversationId,
      participantId: participant.participantId,
      state: "left",
    });
  return conversation;
}
