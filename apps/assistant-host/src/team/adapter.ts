import type { createDiscussionIntent } from "./discussion-intent.js";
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
import { provisionMember, prepareMember, teamRoster, MEMBER_LIMIT } from "./members.js";
import { assistantVersionEvidence, createStoredAssistantLibrary } from "../assistants/store.js";
import { createHash } from "node:crypto";
import type {
  AdmitTeamMessageRequest,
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
  normalizeTeamMentions,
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

type ComposerSkills = NonNullable<import("@wanex/assistant/skills").SkillLibraryPort["composer"]>;

const LOCAL_TEAM_PRINCIPAL = "assistant-host-team";
const LOCAL_USER_PRINCIPAL = "assistant-host-user";
const MAX_TEAM_PAGE_LIMIT = 50;
const MAX_TEAM_LIST_LIMIT = 100;
const TEAM_TITLES_CONFIG_KEY = "assistant.team.titles";

export interface LocalTeamConversationAdapter {
  readonly port: TeamConversationPort;
  notify(event: TeamPortInvalidation & { readonly deliveryId?: string }): void;
  dispose(): void;
}

export function createLocalTeamConversationAdapter(options: {
  readonly runtime: TeamConversationRuntime;
  readonly storage: CoreStore;
  readonly teamStorage: TeamStore;
  readonly composerSkills?: ComposerSkills;
  readonly classifyDiscussion?: ReturnType<typeof createDiscussionIntent>;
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
    options.composerSkills,
    options.classifyDiscussion,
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
  composerSkills?: ComposerSkills,
  classifyDiscussion?: ReturnType<typeof createDiscussionIntent>,
): TeamConversationPort {
  const pending = new Map<string, { payload: string; result: Promise<TeamRoundReceipt> }>();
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
      const [conversations, library, titles] = await Promise.all([
        listAssistantConversations(runtime, request),
        createStoredAssistantLibrary(storage).list(),
        readTeamTitles(storage),
      ]);
      const profiles = library.assistants;
      return {
        kind: "assistant.team-conversation-list",
        availability: this.readAvailability(),
        conversations: await Promise.all(
          conversations.map(
            async (conversation) =>
              await projectSummary(runtime, conversation, storage, profiles, titles),
          ),
        ),
      };
    },
    async readConversationSummary(conversationId) {
      const conversation = await getAssistantConversation(runtime, conversationId);
      if (conversation === null) return null;
      return await projectSummary(runtime, conversation, storage);
    },
    async readConversationPage(request) {
      const conversation = await getAssistantConversation(runtime, request.conversationId);
      if (conversation === null) return null;
      const cursor = decodeTeamPageCursor(request.cursor);
      const [page, storedParticipants, profilesResult, titles] = await Promise.all([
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
        createStoredAssistantLibrary(storage).list(),
        readTeamTitles(storage),
      ]);
      if (page === null) return null;
      const participants = teamRoster(conversation, storedParticipants);
      const projected = projectTeamConversationPage(
        { ...page, participants },
        page.nextCursor === undefined ? undefined : encodeTeamPageCursor(page.nextCursor),
      );
      const participantsById = new Map(participants.map((item) => [item.id, item]));
      const messageIds = new Set(page.messages.map((message) => message.id));
      const deliveriesByChildTurnId = new Map<string, (typeof page.deliveries)[number]>();
      const deliveriesByReplyMessageId = new Map<string, (typeof page.deliveries)[number]>();
      for (const delivery of page.deliveries) {
        if (delivery.childTurnId !== undefined) {
          deliveriesByChildTurnId.set(delivery.childTurnId, delivery);
        }
        if (delivery.replyMessageId !== undefined) {
          deliveriesByReplyMessageId.set(delivery.replyMessageId, delivery);
        }
      }
      const versionCache = new Map<string, ReturnType<typeof assistantVersionEvidence>>();
      const cachedVersionEvidence = (assistantId: string, revision: number) => {
        const key = `${assistantId}:${revision}`;
        let cached = versionCache.get(key);
        if (cached === undefined) {
          cached = assistantVersionEvidence(storage, assistantId, revision);
          versionCache.set(key, cached);
        }
        return cached;
      };
      const selectionCache = new Map<string, ReturnType<typeof readMemberSelection>>();
      const cachedMemberSelection = (member: TeamParticipantRecord, turnId: string) => {
        const key = `${member.id}:${turnId}`;
        let cached = selectionCache.get(key);
        if (cached === undefined) {
          cached = readMemberSelection(storage, member, turnId);
          selectionCache.set(key, cached);
        }
        return cached;
      };
      const turnCache = new Map<string, ReturnType<CoreStore["getSessionTurn"]>>();
      const cachedTurn = (turnId: string) => {
        let cached = turnCache.get(turnId);
        if (cached === undefined) {
          cached = storage.getSessionTurn(turnId);
          turnCache.set(turnId, cached);
        }
        return cached;
      };
      const memoryCache = new Map<string, ReturnType<typeof readUsedMemory>>();
      const cachedUsedMemory = (sessionId: string, turnId: string) => {
        const key = `${sessionId}:${turnId}`;
        let cached = memoryCache.get(key);
        if (cached === undefined) {
          cached = readUsedMemory(storage, teamStorage, { sessionId, turnId });
          memoryCache.set(key, cached);
        }
        return cached;
      };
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
                    turnCache.set(turn.id, Promise.resolve(turn));
                    const reference = await cachedMemberSelection(member, turn.id);
                    if (!messageIds.has(reference.sourceMessageId))
                      return undefined;
                    const delivery = deliveriesByChildTurnId.get(turn.id);
                    const [profile, memory, workView] = await Promise.all([
                      cachedVersionEvidence(
                        (member.metadata as Record<string, unknown>).assistantId as string,
                        reference.revision,
                      ),
                      cachedUsedMemory(member.agentSessionId, turn.id),
                      readWork(member.agentSessionId),
                    ]);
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
                      ...workView,
                    };
                  }),
              )
            ).filter((item): item is NonNullable<typeof item> => item !== undefined);
      const messages = await Promise.all(
        projected.messages.map(async (message) => {
          const delivery = deliveriesByReplyMessageId.get(message.messageId);
          const member = participantsById.get(message.authorParticipantId);
          if (!delivery?.childTurnId || !member?.agentSessionId) return message;
          const selection = await cachedMemberSelection(member, delivery.childTurnId);
          if (selection.sourceMessageId !== delivery.messageId)
            throw new Error("Historical reply source changed");
          const [profile, turn, memory] = await Promise.all([
            cachedVersionEvidence(
              (member.metadata as Record<string, unknown>).assistantId as string,
              selection.revision,
            ),
            cachedTurn(delivery.childTurnId),
            cachedUsedMemory(member.agentSessionId, delivery.childTurnId),
          ]);
          const reference = turn?.executionBinding.admissionConditions?.find(
            (item) => item.key === profile.condition.key,
          );
          if (
            turn?.sessionId !== member.agentSessionId ||
            reference?.expectedValueDigest !== profile.condition.expectedValueDigest ||
            reference.expectedRevision !== profile.condition.expectedRevision
          )
            throw new Error("Historical assistant evidence changed");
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
      const profiles = profilesResult.assistants;
      const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));
      const currentParticipants = participants.map((source) => {
        const member = projectMember(source);
        const current = member.assistant ? profilesById.get(member.assistant.id) : undefined;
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
      const renamedTitle = titles[projected.conversation.conversationId];
      return {
        ...projected,
        conversation: {
          ...projected.conversation,
          ...(renamedTitle === undefined ? {} : { title: renamedTitle }),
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
    async renameConversation(request) {
      const conversation = await requireOpenAssistantConversation(runtime, request.conversationId);
      const title = request.title.trim();
      if (title.length === 0 || title.length > 200 || /\p{Cc}/u.test(title)) {
        throw new Error("Group title must be 1..200 printable characters");
      }
      await writeTeamTitle(storage, conversation.id, title);
      events.notify({
        conversationId: conversation.id,
        cause: "conversation_changed",
        at: Date.now(),
      });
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
      const key = JSON.stringify([request.conversationId, request.continueDeliveryId === undefined ? "send" : "continue", request.continueDeliveryId ?? request.idempotencyKey]);
      const payload = JSON.stringify(request);
      const previous = pending.get(key);
      if (previous) {
        if (previous.payload !== payload) throw new Error("Group message submission changed");
        return await previous.result;
      }
      const result = submitRound(runtime, storage, teamStorage, request, composerSkills, classifyDiscussion);
      pending.set(key, { payload, result });
      const receipt = await result.finally(() => pending.delete(key));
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
  titles?: Readonly<Record<string, string>>,
) {
  const [participants, rounds, resolvedTitles] = await Promise.all([
    runtime.listParticipants(conversation.id),
    runtime.listDiscussionRounds({
      conversationId: conversation.id,
      state: "open",
      limit: 1,
    }),
    titles === undefined ? readTeamTitles(storage) : Promise.resolve(titles),
  ]);
  const library = profiles ?? (await createStoredAssistantLibrary(storage).list()).assistants;
  const summary = projectTeamConversationSummary({ conversation, participants, rounds });
  const renamedTitle = resolvedTitles[conversation.id];
  return {
    ...summary,
    ...(renamedTitle === undefined ? {} : { title: renamedTitle }),
    memberPreviews: previewMembers(teamRoster(conversation, participants), library),
  };
}

function parseTeamTitlesValue(raw: unknown): Record<string, string> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" && value.trim().length > 0 && value.length <= 200) {
      result[key] = value.trim();
    }
  }
  return result;
}

async function readTeamTitles(storage: CoreStore): Promise<Readonly<Record<string, string>>> {
  return parseTeamTitlesValue(await storage.getConfig(TEAM_TITLES_CONFIG_KEY));
}

async function writeTeamTitle(
  storage: CoreStore,
  conversationId: string,
  title: string,
): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const entry = await storage.getConfigEntry(TEAM_TITLES_CONFIG_KEY);
    const current = entry === null ? {} : parseTeamTitlesValue(entry.value);
    const result = await storage.compareAndApplyConfigMutations({
      conditions: [
        { key: TEAM_TITLES_CONFIG_KEY, expectedRevision: entry === null ? null : entry.revision },
      ],
      puts: [{ key: TEAM_TITLES_CONFIG_KEY, value: { ...current, [conversationId]: title } }],
      deletes: [],
    });
    if (result.kind === "applied") return;
  }
  throw new Error("Could not update team conversation title due to concurrent updates.");
}

function previewMembers(
  participants: readonly TeamParticipantRecord[],
  profiles: readonly AssistantProfile[],
) {
  return participants
    .filter((member) => member.kind === "agent" && member.state === "active")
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
  storage: CoreStore,
  teamStorage: TeamStore,
  request: SubmitTeamRoundRequest,
  composerSkills?: ComposerSkills,
  classifyDiscussion?: ReturnType<typeof createDiscussionIntent>,
): Promise<TeamRoundReceipt> {
  const conversation = await requireOpenAssistantConversation(runtime, request.conversationId);
  const digest = stableDigest(request.continueDeliveryId === undefined
    ? request.idempotencyKey
    : JSON.stringify(["continue-group-delivery", conversation.id, request.continueDeliveryId]));
  const messageId = `tmsg_assistant_${digest.slice(0, 32)}`;
  const existingMessage = await runtime.getMessage(messageId);
  const participants = teamRoster(conversation, await runtime.listParticipants(conversation.id));
  const mentions = request.mentions === undefined ? undefined : normalizeTeamMentions(request.text, request.mentions);
  if (mentions !== undefined) {
    const ids = [...new Set(mentions.map(mention => mention.participantId))];
    if (JSON.stringify(ids) !== JSON.stringify(request.targetParticipantIds ?? []))
      throw new Error("Group mentions do not match their recipients");
    if (existingMessage === null && mentions.some(mention => !participants.some(member =>
      member.id === mention.participantId && member.kind === "agent" && member.state === "active" && member.displayName === mention.displayName)))
      throw new Error("Mentioned group member changed; choose the member again");
  }
  const skill = request.skill;
  if (skill && !(request.targetParticipantIds ?? [conversation.leadParticipantId]).includes(skill.participantId))
    throw new Error("The selected skill must belong to a recipient");
  if (skill && existingMessage === null) {
    const recipient = participants.find(p => p.id === skill.participantId && p.kind === "agent" && p.state === "active");
    const assistantId = (recipient?.metadata as { assistantId?: string } | undefined)?.assistantId;
    const catalog = assistantId && recipient?.agentSessionId ? await composerSkills?.({ assistantId, sessionId: recipient.agentSessionId }) : undefined;
    if (!catalog?.skills.some(s => s.id === skill.id && s.hash === skill.hash))
      throw new Error("Selected skill changed or is unavailable for this member");
  }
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

  if (existingMessage === null || (request.continueDeliveryId !== undefined && existingMessage.state === "admitted")) {
    const openRounds = await runtime.listDiscussionRounds({
      conversationId: conversation.id,
      state: "open",
      limit: 1,
    });
    if (openRounds.some(round => request.continueDeliveryId === undefined || round.sourceMessageId !== messageId)) {
      throw new Error("Team conversation already has an active round");
    }
  }
  const resourceParts =
    request.continueDeliveryId === undefined &&
    request.attachmentResourceIds !== undefined &&
    request.attachmentResourceIds.length > 0
      ? await resolveTeamAttachmentParts(storage, request.attachmentResourceIds, digest)
      : [];
  const message: Omit<AdmitTeamMessageRequest, "idempotencyKey"> = {
    id: messageId,
    conversationId: conversation.id,
    authorParticipantId: user.id,
    ...(request.continueDeliveryId === undefined
      ? {
          ...(mentions === undefined && !request.skill ? {} : { metadata: {
            ...(mentions === undefined ? {} : { assistantMentions: { version: 1, items: mentions.map(mention => ({ ...mention })) } }),
            ...(request.skill ? { selectedSkill: { ...request.skill } } : {}),
          } }),
          // Exact retries retain the admitted targets, including a named coordinator's delegating route.
          targets: conversation.mode !== "peer" && existingMessage !== null && mentions !== undefined
            ? existingMessage.targets
            : mentionedTargets(conversation, request.targetParticipantIds),
          content: [
            ...(request.text.trim().length > 0 || resourceParts.length === 0
              ? [{ type: "text" as const, id: `part_assistant_${digest.slice(0, 32)}`, text: request.text }]
              : []),
            ...resourceParts,
          ],
        }
      : await continuationMessage(runtime, storage, {
          conversationId: conversation.id,
          deliveryId: request.continueDeliveryId,
          userId: user.id,
          partId: `part_assistant_${digest.slice(0, 32)}`,
          existingMessage,
        })),
  };
  const routed =
    conversation.mode === "peer"
      ? await submitDiscussionRound(runtime, {
          digest,
          message,
          existingMessage,
          participants,
          actorPrincipalId: user.principalId,
          requestedStyle:
            request.continueDeliveryId === undefined ? request.discussionStyle : undefined,
          classify: request.continueDeliveryId === undefined ? classifyDiscussion : undefined,
        })
      : await runtime.submitOrchestratedMessage({
          idempotencyKey: `assistant-team-submit:${digest}`,
          message,
          ...(message.targets.length === 0 && mentions?.length === 1
            ? { expectedLeadParticipantId: mentions[0]!.participantId }
            : {}),
        });
  if (routed.round === undefined) {
    throw new Error("Finite peer delivery did not create a discussion round");
  }
  const titles = await readTeamTitles(storage);
  const summary = projectTeamConversationSummary({
    conversation,
    participants,
    rounds: [routed.round],
  });
  const renamedTitle = titles[conversation.id];
  return {
    kind: "assistant.team-round.submitted",
    conversation: {
      ...summary,
      ...(renamedTitle === undefined ? {} : { title: renamedTitle }),
    },
    message: projectMessage(routed.message),
    round: projectRound(routed.round),
    deliveries: routed.deliveries.map(projectDelivery),
  };
}

async function resolveTeamAttachmentParts(
  storage: CoreStore,
  resourceIds: readonly string[],
  digest: string,
): Promise<
  readonly Extract<AdmitTeamMessageRequest["content"][number], { readonly type: "resource" }>[]
> {
  return await Promise.all(
    resourceIds.map(async (resourceId, index) => {
      const resource = await storage.getResource({ resourceId });
      if (resource === null) {
        throw new Error(`Attachment resource was not found: ${resourceId}`);
      }
      if (resource.state !== "available") {
        throw new Error(`Attachment resource is not available (${resource.state})`);
      }
      if (!Number.isSafeInteger(resource.sizeBytes) || resource.sizeBytes <= 0) {
        throw new Error("Attachment resource has an invalid size");
      }
      if (!/^[a-f0-9]{64}$/.test(resource.sha256)) {
        throw new Error("Attachment resource has an invalid digest");
      }
      return {
        type: "resource" as const,
        id: `part_assistant_res_${digest.slice(0, 24)}_${index}`,
        resourceId: resource.id,
        sha256: resource.sha256,
        sizeBytes: resource.sizeBytes,
        kind: resource.kind,
        ...(resource.mediaType === undefined ? {} : { mediaType: resource.mediaType }),
      };
    }),
  );
}

function continuationMetadata(source: TeamMessageRecord, deliveryId: string) {
  const prior = source.metadata as { selectedSkill?: import("@wanex/protocol").JsonValue } | undefined;
  return { continuesDeliveryId: deliveryId, ...(prior?.selectedSkill ? { selectedSkill: prior.selectedSkill } : {}) };
}

async function continuationMessage(
  runtime: TeamConversationRuntime,
  storage: CoreStore,
  options: {
    readonly conversationId: string;
    readonly deliveryId: string;
    readonly userId: string;
    readonly partId: string;
    readonly existingMessage: TeamMessageRecord | null;
  },
): Promise<Pick<AdmitTeamMessageRequest, "targets" | "content" | "metadata" | "parentMessageId">> {
  const { existingMessage } = options;
  if (existingMessage !== null && existingMessage.state !== "admitted") {
    if (
      existingMessage.conversationId !== options.conversationId ||
      existingMessage.authorParticipantId !== options.userId ||
      projectMessage(existingMessage).continuesDeliveryId !== options.deliveryId ||
      existingMessage.parentMessageId === undefined
    ) throw new Error("Group continuation does not match the admitted message");
    return {
      parentMessageId: existingMessage.parentMessageId,
      metadata: continuationMetadata(existingMessage, options.deliveryId),
      targets: existingMessage.targets,
      content: existingMessage.content,
    };
  }
  const source = await runtime.getDeliveryMaterializationContext(options.deliveryId);
  if (
    source === null ||
    source.conversation.id !== options.conversationId ||
    source.message.authorParticipantId !== options.userId ||
    source.message.state === "blocked" || source.message.state === "superseded" ||
    source.delivery.state !== "failed" ||
    source.delivery.replyMessageId !== undefined ||
    source.delivery.childTurnId === undefined ||
    source.participant.state !== "active" ||
    source.participant.agentSessionId !== source.delivery.targetSessionId
  ) throw new Error("This group reply is no longer available to continue");

  const [turn, round] = await Promise.all([
    storage.getSessionTurn(source.delivery.childTurnId),
    runtime.getDiscussionRound(source.delivery.discussionRoundId),
  ]);
  if (
    !turn || turn.sessionId !== source.delivery.targetSessionId ||
    (turn.state !== "failed" && turn.state !== "interrupted") ||
    round?.state !== "closed"
  ) throw new Error("This group reply needs to settle before continuing");

  const content = projectMessage(source.message).continuesDeliveryId === undefined
    ? [{
        type: "text" as const,
        id: options.partId,
        text: "Continue this interrupted task. Use the work already recorded and check current state before taking any action that may already have been done. The original request follows.",
      }, ...source.message.content]
    : source.message.content;
  return {
    parentMessageId: source.message.id,
    metadata: continuationMetadata(source.message, source.delivery.id),
    targets: [{ kind: "participant", participantId: source.participant.id }],
    content,
  };
}

async function submitDiscussionRound(
  runtime: TeamConversationRuntime,
  options: {
    readonly digest: string;
    readonly message: Omit<AdmitTeamMessageRequest, "idempotencyKey">;
    readonly existingMessage: TeamMessageRecord | null;
    readonly participants: readonly TeamParticipantRecord[];
    readonly actorPrincipalId: string;
    readonly requestedStyle: "auto" | "sequential" | "independent" | undefined;
    readonly classify: ReturnType<typeof createDiscussionIntent> | undefined;
  },
) {
  let targetIds =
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
  const recorded = options.existingMessage?.metadata as { requestedDiscussion?: string; discussionStyle?: string } | undefined;
  const requested = stableDigest(
    JSON.stringify([options.message.targets, options.requestedStyle ?? "auto"]),
  );
  if (recorded?.requestedDiscussion !== undefined && recorded.requestedDiscussion !== requested)
    throw new Error("Group discussion request changed");
  let style = recorded?.discussionStyle;
  if (options.existingMessage === null && targetIds.length > 1) {
    if (options.requestedStyle === "sequential" || options.requestedStyle === "independent") {
      style = options.requestedStyle;
    } else {
      const members = targetIds.map(id => options.participants.find(member => member.id === id)!);
      const text = options.message.content.find((part) => part.type === "text");
      const plan = text?.type === "text"
        ? await options.classify?.(text.text, members, options.message.id!)
        : undefined;
      const admittedPlan = plan?.style === "ordered" && options.message.targets.length > 0 &&
        plan.participantIds.length !== targetIds.length ? undefined : plan;
      style = admittedPlan?.style === "roster" ? "sequential" : admittedPlan?.style ?? "sequential";
      if (admittedPlan?.style === "ordered") targetIds = [...admittedPlan.participantIds];
      if (style === "sequential" && admittedPlan?.style !== "roster" && options.message.targets.length === 0) {
        const [previousRound] = await runtime.listDiscussionRounds({ conversationId: options.message.conversationId, limit: 1 });
        const previous = previousRound ? await runtime.getMessage(previousRound.sourceMessageId) : null;
        const first = previous?.targets[0];
        const start = first?.kind === "participant" ? targetIds.indexOf(first.participantId) + 1 : 0;
        targetIds = [...targetIds.slice(start), ...targetIds.slice(0, start)];
      }
    }
  }
  const targets: TeamTarget[] = targetIds.map((participantId) => ({
    kind: "participant",
    participantId,
  }));
  return await runtime.submitRoutedMessage({
    idempotencyKey: `assistant-team-submit:${options.digest}`,
    message: {
      ...options.message,
      targets,
      ...(style === undefined ? {} : { metadata: {
        ...(options.message.metadata as Record<string, import("@wanex/protocol").JsonValue> | undefined),
        requestedDiscussion: requested,
        discussionStyle: style,
      } }),
    },
    route: {
      mode: "peer",
      outcome: "deliver",
      actorPrincipalId: options.actorPrincipalId,
      reason: "Finite discussion round",
      ...(style === "sequential" || style === "ordered" ? { metadata: { discussionStyle: style } } : {}),
      deliveries: targetIds.map((targetParticipantId) => ({
        id: `tdel_assistant_${stableDigest(`${options.message.id}\u0000${targetParticipantId}`).slice(0, 32)}`,
        targetParticipantId,
        role: "speaker",
        trigger: "round",
      })),
    },
  });
}

/**
 * Mentioned members become typed participant targets. In coordinated mode a
 * message that mentions only the coordinator keeps the ordinary lead route, so
 * the coordinator can still delegate.
 */
function mentionedTargets(
  conversation: TeamConversationRecord,
  ids: readonly string[] | undefined,
): readonly TeamTarget[] {
  if (ids === undefined) return [];
  if (
    conversation.mode === "orchestrated" &&
    ids.length === 1 &&
    ids[0] === conversation.leadParticipantId
  ) {
    return [];
  }
  return ids.map((participantId) => ({ kind: "participant", participantId }));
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
