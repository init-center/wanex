import {
  assistantAvatarId,
  summarizeAssistant,
  type AssistantProfile,
} from "@wanex/assistant/assistants";
import { readUsedMemory } from "../assistants/memory-use.js";
import type { TeamMemberWork } from "@wanex/assistant/team";
import { memberForSession, readMemberSelection } from "./context.js";
import { stopTeamRound } from "./stop.js";
import type { CoreStore } from "@wanex/storage";
import type { TeamStore } from "@wanex/storage/team";
import { provisionMember, prepareMember, MEMBER_LIMIT } from "./members.js";
import { assistantVersionEvidence, createStoredAssistantLibrary } from "../assistants/store.js";
import { createHash } from "node:crypto";
import type {
  TeamConversationRecord,
  TeamDeliveryRecord,
  TeamDiscussionRoundRecord,
  TeamMessageRecord,
  TeamParticipantRecord,
  TeamTarget,
} from "@wanex/protocol";
import type { TeamConversationRuntime } from "@wanex/team/conversation";
import {
  projectDelivery,
  projectMessage,
  projectParticipant,
  projectRound,
  projectTeamConversationPage,
  projectTeamConversationSummary,
  type AddTeamParticipantRequest,
  type CreateTeamConversationRequest,
  type SetTeamCoordinatorRequest,
  type SubmitTeamRoundRequest,
  type TeamConversationPort,
  type TeamRoundReceipt,
  type TeamPortInvalidation,
  type UpdateTeamParticipantRequest,
} from "@wanex/assistant/team";
import { createLocalTeamInvalidationHub, type LocalTeamInvalidationHub } from "./events.js";
import { decodeTeamPageCursor, encodeTeamPageCursor } from "./cursor.js";

const LOCAL_TEAM_PRINCIPAL = "assistant-host-team";
const LOCAL_USER_PRINCIPAL = "assistant-host-user";
const MAX_TEAM_PAGE_LIMIT = 50;
const MAX_TEAM_LIST_LIMIT = 100;

export interface LocalTeamConversationAdapter {
  readonly port: TeamConversationPort;
  notify(event: TeamPortInvalidation & { readonly deliveryId?: string }): void;
  dispose(): void;
}

export function createLocalTeamConversationAdapter(options: {
  readonly runtime: TeamConversationRuntime;
  readonly storage: CoreStore;
  readonly teamStorage: TeamStore;
  readonly readWork?: (
    sessionId: string,
  ) => Promise<
    Omit<
      TeamMemberWork,
      "participantId" | "sourceMessageId" | "replyMessageId" | "turnId" | "memoryCount"
    >
  >;
}): LocalTeamConversationAdapter {
  const events = createLocalTeamInvalidationHub();
  const port = createPort(
    options.runtime,
    events,
    options.storage,
    options.teamStorage,
    options.readWork,
  );
  return {
    port,
    notify: (event) => {
      events.notify(event);
      if (event.cause !== "round_changed" || !event.deliveryId || !event.conversationId) return;
      // Each member outcome may arrive separately; only the durable round settles the group.
      void (async () => {
        const context = await options.runtime.getDeliveryMaterializationContext(event.deliveryId!);
        if (
          !context ||
          context.conversation.id !== event.conversationId ||
          context.conversation.principalId !== LOCAL_TEAM_PRINCIPAL
        )
          return;
        const round = await options.runtime.getDiscussionRound(context.delivery.discussionRoundId);
        if (
          !round ||
          round.conversationId !== event.conversationId ||
          round.state === "open" ||
          round.outcome === "cancelled"
        )
          return;
        const state = round.outcome === "completed" ? "completed" : "failed";
        events.notify({
          ...event,
          attention: {
            id: `round:${round.id}:${state}`,
            state,
            at: round.closedAt ?? round.updatedAt,
          },
        });
      })().catch(() => {});
    },
    dispose: () => events.dispose(),
  };
}

function createPort(
  runtime: TeamConversationRuntime,
  events: LocalTeamInvalidationHub,
  storage: CoreStore,
  teamStorage: TeamStore,
  readWork?: (
    sessionId: string,
  ) => Promise<
    Omit<
      TeamMemberWork,
      "participantId" | "sourceMessageId" | "replyMessageId" | "turnId" | "memoryCount"
    >
  >,
): TeamConversationPort {
  return {
    readAvailability() {
      return {
        kind: "assistant.team-availability",
        state: "ready",
        reason: "configured",
        capabilities: {
          canList: true,
          canCreateDiscussion: true,
          canCreateCoordinated: true,
          canManageParticipants: true,
          canAssignCoordinator: true,
          canSubmitRound: true,
        },
      };
    },
    async listConversations(request) {
      const conversations = await listAssistantConversations(runtime, request);
      const profiles = (await createStoredAssistantLibrary(storage).list()).assistants;
      return {
        kind: "assistant.team-conversation-list",
        availability: this.readAvailability(),
        conversations: await Promise.all(
          conversations.map(
            async (conversation) => await projectSummary(runtime, conversation, storage, profiles),
          ),
        ),
      };
    },
    async readConversationPage(request) {
      const conversation = await getAssistantConversation(runtime, request.conversationId);
      if (conversation === null) return null;
      const cursor = decodeTeamPageCursor(request.cursor);
      const [page, participants] = await Promise.all([
        runtime.readConversationPage({
          conversationId: request.conversationId,
          ...(cursor === undefined
            ? {}
            : {
                beforeCreatedAt: cursor.createdAt,
                beforeMessageId: cursor.messageId,
              }),
          limit: Math.min(request.limit, MAX_TEAM_PAGE_LIMIT),
        }),
        runtime.listParticipants(request.conversationId),
      ]);
      if (page === null) return null;
      const projected = projectTeamConversationPage(
        { ...page, participants },
        page.nextCursor === undefined ? undefined : encodeTeamPageCursor(page.nextCursor),
      );
      const work =
        readWork === undefined
          ? []
          : (
              await Promise.all(
                participants
                  .filter((member) => member.kind === "agent" && member.state !== "left")
                  .map(async (member) => {
                    if (
                      member.agentSessionId === undefined ||
                      (await memberForSession(storage, teamStorage, member.agentSessionId))?.member
                        .id !== member.id
                    )
                      throw new Error("member execution does not belong to this team");
                    const turn = (
                      await storage.listSessionTurns({ sessionId: member.agentSessionId, limit: 1 })
                    )[0];
                    if (!turn) return undefined;
                    const reference = await readMemberSelection(storage, member, turn.id);
                    if (!page.messages.some((message) => message.id === reference.sourceMessageId))
                      return undefined;
                    const delivery = page.deliveries.find(
                      (delivery) => delivery.childTurnId === turn.id,
                    );
                    const profile = await assistantVersionEvidence(
                      storage,
                      (member.metadata as Record<string, unknown>).assistantId as string,
                      reference.revision,
                    );
                    const memory = await readUsedMemory(storage, teamStorage, {
                      sessionId: member.agentSessionId,
                      turnId: turn.id,
                    });
                    return {
                      avatarId: assistantAvatarId(profile.assistant.id, profile.assistant.avatarId),
                      displayName: profile.assistant.name,
                      ...(memory.available ? { memoryCount: memory.records.length } : {}),
                      participantId: member.id,
                      sourceMessageId: reference.sourceMessageId,
                      turnId: turn.id,
                      ...(delivery?.replyMessageId === undefined
                        ? {}
                        : { replyMessageId: delivery.replyMessageId }),
                      ...(await readWork(member.agentSessionId)),
                    };
                  }),
              )
            ).filter((item): item is NonNullable<typeof item> => item !== undefined);
      const messages = await Promise.all(
        projected.messages.map(async (message) => {
          const delivery = page.deliveries.find(
            (item) => item.replyMessageId === message.messageId,
          );
          const member = participants.find((item) => item.id === message.authorParticipantId);
          if (!delivery?.childTurnId || !member?.agentSessionId) return message;
          const selection = await readMemberSelection(storage, member, delivery.childTurnId);
          if (selection.sourceMessageId !== delivery.messageId)
            throw new Error("Historical reply source changed");
          const profile = await assistantVersionEvidence(
            storage,
            (member.metadata as Record<string, unknown>).assistantId as string,
            selection.revision,
          );
          const turn = await storage.getSessionTurn(delivery.childTurnId);
          const reference = turn?.executionBinding.admissionConditions?.find(
            (item) => item.key === profile.condition.key,
          );
          if (
            turn?.sessionId !== member.agentSessionId ||
            reference?.expectedValueDigest !== profile.condition.expectedValueDigest ||
            reference.expectedRevision !== profile.condition.expectedRevision
          )
            throw new Error("Historical assistant evidence changed");
          const memory = await readUsedMemory(storage, teamStorage, {
            sessionId: member.agentSessionId,
            turnId: delivery.childTurnId,
          });
          return {
            ...message,
            authorSnapshot: {
              avatarId: assistantAvatarId(profile.assistant.id, profile.assistant.avatarId),
              name: profile.assistant.name,
              assistantId: profile.assistant.id,
              revision: profile.assistant.revision,
              sessionId: member.agentSessionId,
              turnId: delivery.childTurnId,
              memoryCount: memory.available ? memory.records.length : 0,
            },
          };
        }),
      );
      const profiles = (await createStoredAssistantLibrary(storage).list()).assistants;
      const currentParticipants = participants.map((source) => {
        const member = projectMember(source);
        const current = profiles.find((profile) => profile.id === member.assistant?.id);
        if (!current) return member;
        const { role: _role, ...value } = member;
        return {
          ...value,
          assistant: { id: current.id, revision: current.revision },
          avatarId: assistantAvatarId(current.id, current.avatarId),
          displayName: current.name,
          ...(current.description ? { role: current.description } : {}),
        };
      });
      return {
        ...projected,
        conversation: {
          ...projected.conversation,
          memberPreviews: previewMembers(participants, profiles),
        },
        participants: currentParticipants,
        messages,
        assistants: profiles.map((profile) => ({
          ...summarizeAssistant(profile),
          avatarId: assistantAvatarId(profile.id, profile.avatarId),
        })),
        work,
      };
    },
    async createConversation(request) {
      if (
        !Array.isArray(request.members) ||
        request.members.length < 2 ||
        request.members.length > MEMBER_LIMIT ||
        new Set(request.members.map((member) => member.assistantId)).size !== request.members.length
      )
        throw new Error("Choose between two and eight distinct assistants");
      const digest = stableDigest(request.idempotencyKey);
      const conversationId = `team_assistant_${digest.slice(0, 32)}`;
      const existing = await teamStorage.getTeamConversation(conversationId);
      const prepared = await Promise.all(
        request.members.map((member) =>
          prepareMember(
            storage,
            {
              conversationId,
              assistantId: member.assistantId,
              expectedRevision: member.expectedRevision,
              idempotencyKey: `initial:${member.assistantId}`,
            },
            existing !== null,
          ),
        ),
      );
      const lead = request.mode === "coordinated" ? prepared[0]!.participant.id : undefined;
      const conversation = await teamStorage.provisionTeamConversation({
        conversation: {
          id: conversationId,
          principalId: LOCAL_TEAM_PRINCIPAL,
          mode: request.mode === "discussion" ? "peer" : "orchestrated",
          ...(request.title === undefined ? {} : { title: request.title }),
          metadata: {
            initialMembers: request.members.map((member) => ({ ...member })),
            initialLead: lead ?? null,
          },
          idempotencyKey: `assistant-team-create:${digest}`,
        },
        participants: [
          {
            id: localUserParticipantId(conversationId),
            conversationId,
            principalId: LOCAL_USER_PRINCIPAL,
            kind: "user",
            displayName: "You",
            role: "requester",
            idempotencyKey: `assistant-team-user:${stableDigest(conversationId)}`,
          },
          ...prepared.map((member) => member.participant),
        ],
        admissionConditions: prepared.map((member) => ({
          key: `assistant.library.profile.${member.assistant.id}`,
          expectedRevision: member.assistant.revision,
        })),
        ...(lead === undefined ? {} : { leadParticipantId: lead }),
      });
      events.notify({ conversationId, cause: "conversation_changed", at: conversation.updatedAt });
      return await projectSummary(runtime, conversation, storage);
    },
    async closeConversation(request) {
      await requireOpenAssistantConversation(runtime, request.conversationId);
      const openRounds = await runtime.listDiscussionRounds({
        conversationId: request.conversationId,
        state: "open",
        limit: 1,
      });
      if (openRounds.length > 0) {
        throw new Error("Team conversation has an active round");
      }
      const conversation = await runtime.updateConversationState(request.conversationId, "closed");
      events.notify({
        conversationId: conversation.id,
        cause: "conversation_changed",
        at: conversation.updatedAt,
      });
      return await projectSummary(runtime, conversation, storage);
    },
    async addParticipant(request) {
      const conversation = await requireOpenAssistantConversation(runtime, request.conversationId);
      const participant = await provisionMember(storage, teamStorage, request);
      events.notify({
        conversationId: conversation.id,
        cause: "participants_changed",
        at: participant.updatedAt,
      });
      return projectMember(participant);
    },
    async updateParticipant(request) {
      const participant = await requireAgentParticipant(runtime, request);
      if (request.state !== "active" && participant.agentSessionId !== undefined) {
        const turns = await storage.listSessionTurns({
          sessionId: participant.agentSessionId,
          limit: 100,
        });
        if (
          turns.some((turn) =>
            ["queued", "running", "waiting", "cancel_requested", "recovery_required"].includes(
              turn.state,
            ),
          )
        )
          throw new Error("Stop or resolve this member's work before removing or muting it");
      }
      const updated = await runtime.updateParticipantState(participant.id, request.state);
      events.notify({
        conversationId: request.conversationId,
        cause: "participants_changed",
        at: updated.updatedAt,
      });
      return projectMember(updated);
    },
    async setCoordinator(request) {
      const conversation = await setCoordinator(runtime, request);
      events.notify({
        conversationId: request.conversationId,
        cause: "conversation_changed",
        at: conversation.updatedAt,
      });
      return await projectSummary(runtime, conversation, storage);
    },
    async stopRound(request) {
      const conversation = await requireOpenAssistantConversation(runtime, request.conversationId);
      await stopTeamRound(storage, runtime, request);
      events.notify({ conversationId: conversation.id, cause: "round_changed", at: Date.now() });
      return await projectSummary(runtime, conversation, storage);
    },
    async submitRound(request) {
      const receipt = await submitRound(runtime, request);
      events.notify({
        conversationId: request.conversationId,
        cause: "message_changed",
        at: receipt.message.updatedAt,
      });
      events.notify({
        conversationId: request.conversationId,
        cause: "round_changed",
        at: receipt.round.updatedAt,
      });
      return receipt;
    },
    subscribeInvalidations(listener) {
      return events.subscribe(listener);
    },
  };
}

async function listAssistantConversations(
  runtime: TeamConversationRuntime,
  request: Parameters<TeamConversationPort["listConversations"]>[0],
): Promise<readonly TeamConversationRecord[]> {
  const limit = request.limit ?? MAX_TEAM_LIST_LIMIT;
  const query = {
    principalId: LOCAL_TEAM_PRINCIPAL,
    state: request.state ?? "open",
    limit,
  } as const;
  const [discussion, coordinated] = await Promise.all([
    runtime.listConversations({ ...query, mode: "peer" }),
    runtime.listConversations({ ...query, mode: "orchestrated" }),
  ]);
  return [...discussion, ...coordinated]
    .sort((left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id))
    .slice(0, limit);
}

async function projectSummary(
  runtime: TeamConversationRuntime,
  conversation: TeamConversationRecord,
  storage: CoreStore,
  profiles?: readonly AssistantProfile[],
) {
  const [participants, rounds] = await Promise.all([
    runtime.listParticipants(conversation.id),
    runtime.listDiscussionRounds({
      conversationId: conversation.id,
      state: "open",
      limit: 1,
    }),
  ]);
  const library = profiles ?? (await createStoredAssistantLibrary(storage).list()).assistants;
  return {
    ...projectTeamConversationSummary({ conversation, participants, rounds }),
    memberPreviews: previewMembers(participants, library),
  };
}

function previewMembers(
  participants: readonly TeamParticipantRecord[],
  profiles: readonly AssistantProfile[],
) {
  return [...participants]
    .filter((member) => member.kind === "agent" && member.state === "active")
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .flatMap((source) => {
      const member = projectMember(source);
      const profile = profiles.find((item) => item.id === member.assistant?.id);
      return profile
        ? [{ assistantId: profile.id, avatarId: assistantAvatarId(profile.id, profile.avatarId) }]
        : [];
    })
    .slice(0, 2);
}

async function requireAgentParticipant(
  runtime: TeamConversationRuntime,
  request: UpdateTeamParticipantRequest,
): Promise<TeamParticipantRecord> {
  await requireOpenAssistantConversation(runtime, request.conversationId);
  const participants = await runtime.listParticipants(request.conversationId);
  const participant = participants.find((candidate) => candidate.id === request.participantId);
  if (participant === undefined) {
    throw new Error("Team participant does not belong to the conversation");
  }
  if (participant.kind !== "agent") {
    throw new Error("Only Team agent participants can be managed");
  }
  return participant;
}

async function setCoordinator(
  runtime: TeamConversationRuntime,
  request: SetTeamCoordinatorRequest,
): Promise<TeamConversationRecord> {
  const conversation = await requireOpenAssistantConversation(runtime, request.conversationId);
  if (conversation.mode !== "orchestrated") {
    throw new Error("Only coordinated Team conversations have a coordinator");
  }
  return await runtime.setConversationLead({
    conversationId: conversation.id,
    ...(request.expectedCoordinatorParticipantId === null
      ? {}
      : { expectedLeadParticipantId: request.expectedCoordinatorParticipantId }),
    ...(request.coordinatorParticipantId === null
      ? {}
      : { leadParticipantId: request.coordinatorParticipantId }),
  });
}

async function submitRound(
  runtime: TeamConversationRuntime,
  request: SubmitTeamRoundRequest,
): Promise<TeamRoundReceipt> {
  const conversation = await requireOpenAssistantConversation(runtime, request.conversationId);
  const digest = stableDigest(request.idempotencyKey);
  const messageId = `tmsg_assistant_${digest.slice(0, 32)}`;
  const existingMessage = await runtime.getMessage(messageId);
  const participants = await runtime.listParticipants(conversation.id);
  const localUsers = participants.filter(
    (participant) =>
      participant.id === localUserParticipantId(conversation.id) &&
      participant.principalId === LOCAL_USER_PRINCIPAL &&
      participant.kind === "user" &&
      participant.state === "active",
  );
  if (localUsers.length !== 1) {
    throw new Error("Team conversation has no active local user participant");
  }
  const user = localUsers[0];
  if (user === undefined) {
    throw new Error("Team conversation has no active local user participant");
  }

  if (existingMessage === null) {
    const openRounds = await runtime.listDiscussionRounds({
      conversationId: conversation.id,
      state: "open",
      limit: 1,
    });
    if (openRounds.length > 0) {
      throw new Error("Team conversation already has an active round");
    }
  }
  const message = {
    id: messageId,
    conversationId: conversation.id,
    authorParticipantId: user.id,
    targets:
      request.targetParticipantId === undefined
        ? []
        : ([
            { kind: "participant", participantId: request.targetParticipantId },
          ] as readonly TeamTarget[]),
    content: [
      {
        type: "text" as const,
        id: `part_assistant_${digest.slice(0, 32)}`,
        text: request.text,
      },
    ],
  };
  const routed =
    conversation.mode === "peer"
      ? await submitDiscussionRound(runtime, {
          digest,
          message,
          existingMessage,
          participants,
          actorPrincipalId: user.principalId,
        })
      : await runtime.submitOrchestratedMessage({
          idempotencyKey: `assistant-team-submit:${digest}`,
          message,
        });
  if (routed.round === undefined) {
    throw new Error("Finite peer delivery did not create a discussion round");
  }
  return {
    kind: "assistant.team-round.submitted",
    conversation: projectTeamConversationSummary({
      conversation,
      participants,
      rounds: [routed.round],
    }),
    message: projectMessage(routed.message),
    round: projectRound(routed.round),
    deliveries: routed.deliveries.map(projectDelivery),
  };
}

async function submitDiscussionRound(
  runtime: TeamConversationRuntime,
  options: {
    readonly digest: string;
    readonly message: {
      readonly id: string;
      readonly conversationId: string;
      readonly authorParticipantId: string;
      readonly targets: readonly TeamTarget[];
      readonly content: readonly {
        readonly type: "text";
        readonly id: string;
        readonly text: string;
      }[];
    };
    readonly existingMessage: TeamMessageRecord | null;
    readonly participants: readonly TeamParticipantRecord[];
    readonly actorPrincipalId: string;
  },
) {
  const targetIds =
    options.existingMessage === null && options.message.targets.length > 0
      ? requireUniqueTargetIds(
          options.message.targets.map((target) => {
            if (
              target.kind !== "participant" ||
              !options.participants.some(
                (member) =>
                  member.id === target.participantId &&
                  member.kind === "agent" &&
                  member.state === "active",
              )
            )
              throw new Error("target member is not active");
            return target.participantId;
          }),
        )
      : targetParticipantIds({
          message: options.existingMessage,
          participants: options.participants,
        });
  const targets: TeamTarget[] = targetIds.map((participantId) => ({
    kind: "participant",
    participantId,
  }));
  return await runtime.submitRoutedMessage({
    idempotencyKey: `assistant-team-submit:${options.digest}`,
    message: { ...options.message, targets },
    route: {
      mode: "peer",
      outcome: "deliver",
      actorPrincipalId: options.actorPrincipalId,
      reason: "Finite discussion round",
      deliveries: targetIds.map((targetParticipantId) => ({
        id: `tdel_assistant_${stableDigest(`${options.message.id}\u0000${targetParticipantId}`).slice(0, 32)}`,
        targetParticipantId,
        role: "speaker",
        trigger: "round",
      })),
    },
  });
}

function targetParticipantIds(options: {
  readonly message: TeamMessageRecord | null;
  readonly participants: readonly TeamParticipantRecord[];
}): readonly string[] {
  if (options.message !== null) {
    return requireUniqueTargetIds(
      options.message.targets.map((target) => {
        if (target.kind !== "participant") {
          throw new Error("Recoverable peer message has a non-participant target");
        }
        return target.participantId;
      }),
    );
  }
  return requireUniqueTargetIds(
    options.participants
      .filter(
        (participant) =>
          participant.kind === "agent" &&
          participant.state === "active" &&
          participant.agentSessionId !== undefined,
      )
      .map((participant) => participant.id),
  );
}

function requireUniqueTargetIds(values: readonly string[]): readonly string[] {
  const unique = [...new Set(values)];
  if (unique.length === 0) {
    throw new Error("Team conversation requires at least one active agent");
  }
  if (unique.length !== values.length) {
    throw new Error("Team conversation has duplicate agent delivery targets");
  }
  return unique;
}

async function requireOpenAssistantConversation(
  runtime: TeamConversationRuntime,
  conversationId: string,
): Promise<TeamConversationRecord> {
  const conversation = await getAssistantConversation(runtime, conversationId);
  if (conversation === null) {
    throw new Error(`Team conversation is not available: ${conversationId}`);
  }
  if (conversation.state !== "open") {
    throw new Error("Team conversation is not open");
  }
  return conversation;
}

async function getAssistantConversation(
  runtime: TeamConversationRuntime,
  conversationId: string,
): Promise<TeamConversationRecord | null> {
  const conversation = await runtime.getConversation(conversationId);
  if (
    conversation === null ||
    conversation.principalId !== LOCAL_TEAM_PRINCIPAL ||
    (conversation.mode !== "peer" && conversation.mode !== "orchestrated")
  ) {
    return null;
  }
  return conversation;
}

function localUserParticipantId(conversationId: string): string {
  return `tpart_assistant_user_${stableDigest(conversationId).slice(0, 32)}`;
}

/** Host detail reads expose isolated execution handles; generic Team projection does not. */
function projectMember(participant: TeamParticipantRecord) {
  return {
    ...projectParticipant(participant),
    ...(participant.agentSessionId === undefined ? {} : { sessionId: participant.agentSessionId }),
  };
}

function stableDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
