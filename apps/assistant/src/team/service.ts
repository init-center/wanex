import { parseComposerSkill } from "../skills.js";
import { parseAssistantId } from "../assistants.js";
import { normalizeTeamMentions } from "./mentions.js";
import type { StateCoordinator } from "../state/assistant.js";
import { copyState } from "../state/assistant.js";
import type {
  ReadTeamConversationResult,
  TeamAvailability,
  TeamConversationListReadModel,
  TeamEvents,
  TeamInvalidatedEvent,
} from "./model.js";
import type {
  AddTeamParticipantRequest,
  CloseTeamConversationRequest,
  CreateTeamConversationRequest,
  ListTeamConversationsRequest,
  SetTeamCoordinatorRequest,
  SubmitTeamRoundRequest,
  TeamConversationCommands,
  TeamConversationPort,
  UpdateTeamParticipantRequest,
} from "./port.js";

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 100;
const MAX_TEAM_TITLE_LENGTH = 200;
const MAX_TEAM_MESSAGE_LENGTH = 32_000;
const MAX_TEAM_IDEMPOTENCY_KEY_BYTES = 256;
/** Matches the System Service bound on typed Team message targets. */
const MAX_TEAM_TARGETS = 64;
const MAX_TEAM_ATTACHMENTS = 16;

export interface TeamConversationService {
  readonly commands: TeamConversationCommands;
  readonly events: TeamEvents;
  dispose(): void;
}

export function createTeamConversationService(options: {
  readonly port?: TeamConversationPort;
  readonly state: StateCoordinator;
}): TeamConversationService {
  const listeners = new Set<Parameters<TeamEvents["subscribeTeamEvents"]>[0]>();
  let sequence = 0;
  let disposed = false;
  const unsubscribe = options.port?.subscribeInvalidations((event) => {
    if (disposed) return;
    sequence += 1;
    const projected: TeamInvalidatedEvent = {
      kind: "assistant.team.invalidated",
      ...(event.attention === undefined ? {} : { attention: event.attention }),
      sequence,
      cause: event.cause,
      at: event.at,
      ...(event.conversationId === undefined ? {} : { conversationId: event.conversationId }),
    };
    for (const listener of listeners) {
      try {
        listener(projected);
      } catch {
        // Presentation listeners cannot affect durable Team execution.
      }
    }
  });

  const commands: TeamConversationCommands = {
    readAvailability() {
      return options.port?.readAvailability() ?? unavailableTeam();
    },
    async listConversations(request = {}) {
      if (options.port === undefined) {
        return {
          kind: "assistant.team-conversation-list",
          availability: unavailableTeam(),
          conversations: [],
        };
      }
      return await options.port.listConversations({
        ...request,
        ...(request.limit === undefined ? {} : { limit: boundedLimit(request.limit) }),
      });
    },
    async readConversation(request = {}) {
      if (options.port === undefined) {
        return {
          kind: "assistant.team-conversation.unavailable",
          availability: unavailableTeam(),
        };
      }
      const conversationId =
        request.conversationId ?? selectedTeamId(options.state.state.selection);
      if (conversationId === undefined) {
        return { kind: "assistant.team-conversation.no-selection" };
      }
      const page = await options.port.readConversationPage({
        conversationId,
        ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
        limit: boundedLimit(request.limit ?? DEFAULT_PAGE_LIMIT),
      });
      return page === null
        ? { kind: "assistant.team-conversation.missing", conversationId }
        : { kind: "assistant.team-conversation.found", page };
    },
    async selectConversation(request) {
      const conversationId = requiredId(request.conversationId, "conversationId");
      if (options.port === undefined) {
        throw new Error("Team conversations are not configured");
      }
      const conversation =
        options.port.readConversationSummary !== undefined
          ? await options.port.readConversationSummary(conversationId)
          : (await options.port.readConversationPage({ conversationId, limit: 1 }))?.conversation ??
            null;
      if (conversation === null) {
        throw new Error(`Team conversation does not exist: ${conversationId}`);
      }
      await selectTeam(options.state, conversationId);
      return conversation;
    },
    async createConversation(request) {
      const port = requiredPort(options.port);
      const normalized = normalizeCreateRequest(request);
      const conversation = await port.createConversation(normalized);
      await selectTeam(options.state, conversation.conversationId);
      return conversation;
    },
    async renameConversation(request) {
      const port = requiredPort(options.port);
      if (port.renameConversation === undefined) {
        throw new Error("Renaming group conversations is not supported");
      }
      const conversationId = requiredId(request.conversationId, "conversationId");
      const title = optionalBoundedText(request.title, "title", MAX_TEAM_TITLE_LENGTH);
      if (title === undefined || /\p{Cc}/u.test(title)) {
        throw new Error("title must be a valid non-empty string");
      }
      return await port.renameConversation({ conversationId, title });
    },
    async closeConversation(request) {
      const port = requiredPort(options.port);
      const conversationId = requiredId(request.conversationId, "conversationId");
      const conversation = await port.closeConversation({ conversationId });
      await options.state.mutate(async (current) => {
        const isSelected =
          current.selection?.kind === "team" &&
          current.selection.conversationId === conversationId;
        const pinnedGroups = current.preferences.pinnedGroups;
        const isPinned = pinnedGroups?.includes(conversationId) === true;
        const draftKey = `team:${conversationId}`;
        const hasDrafts = current.conversationAttachmentDrafts[draftKey] !== undefined;
        if (!isSelected && !isPinned && !hasDrafts) return { value: undefined };
        const next = copyState(current);
        if (isSelected) {
          delete next.selection;
          delete next.selectedPlanProposalId;
          next.mode = "chat";
        }
        if (isPinned && pinnedGroups !== undefined) {
          next.preferences = {
            ...next.preferences,
            pinnedGroups: pinnedGroups.filter((id) => id !== conversationId),
          };
        }
        if (hasDrafts) {
          delete next.conversationAttachmentDrafts[draftKey];
        }
        return { value: undefined, next };
      });
      return conversation;
    },
    async addParticipant(request) {
      const port = requiredPort(options.port);
      return await port.addParticipant(normalizeParticipantRequest(request));
    },
    async updateParticipant(request) {
      const port = requiredPort(options.port);
      return await port.updateParticipant(normalizeParticipantUpdate(request));
    },
    async setCoordinator(request) {
      const port = requiredPort(options.port);
      return await port.setCoordinator(normalizeCoordinatorRequest(request));
    },
    async stopRound(request) {
      return await requiredPort(options.port).stopRound({
        conversationId: requiredId(request.conversationId, "conversationId"),
        roundId: requiredId(request.roundId, "roundId"),
        ...(request.participantId === undefined
          ? {}
          : { participantId: requiredId(request.participantId, "participantId") }),
      });
    },
    async submitRound(request) {
      const port = requiredPort(options.port);
      if (request.continueDeliveryId !== undefined) {
        return await port.submitRound(normalizeRoundRequest(request));
      }
      const conversationId = requiredId(request.conversationId, "conversationId");
      const draftKey = `team:${conversationId}`;
      const stagedIds = (options.state.state.conversationAttachmentDrafts[draftKey] ?? []).map(
        (item) => item.resourceId,
      );
      const attachmentResourceIds =
        request.attachmentResourceIds !== undefined
          ? request.attachmentResourceIds
          : stagedIds.length > 0
            ? stagedIds
            : undefined;
      const normalized = normalizeRoundRequest({
        ...request,
        conversationId,
        ...(attachmentResourceIds === undefined ? {} : { attachmentResourceIds }),
      });
      const receipt = await port.submitRound(normalized);
      if (attachmentResourceIds && attachmentResourceIds.length > 0) {
        const consumed = new Set(attachmentResourceIds);
        await options.state.mutate(async (current) => {
          const existing = current.conversationAttachmentDrafts[draftKey];
          if (existing === undefined) return { value: undefined };
          const remaining = existing.filter((item) => !consumed.has(item.resourceId));
          if (remaining.length === existing.length) return { value: undefined };
          const next = copyState(current);
          if (remaining.length === 0) delete next.conversationAttachmentDrafts[draftKey];
          else next.conversationAttachmentDrafts[draftKey] = remaining;
          return { value: undefined, next };
        });
      }
      return receipt;
    },
  };

  return {
    commands,
    events: {
      subscribeTeamEvents(listener) {
        if (disposed) return () => {};
        listeners.add(listener);
        let subscribed = true;
        return () => {
          if (!subscribed) return;
          subscribed = false;
          listeners.delete(listener);
        };
      },
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe?.();
      listeners.clear();
    },
  };
}

export function unavailableTeam(): TeamAvailability {
  return {
    kind: "assistant.team-availability",
    state: "unavailable",
    reason: "not_configured",
    capabilities: {
      canList: false,
      canCreateDiscussion: false,
      canCreateCoordinated: false,
      canManageParticipants: false,
      canAssignCoordinator: false,
      canSubmitRound: false,
    },
  };
}

function selectedTeamId(
  selection: import("../model.js").ConversationSelection | undefined,
): string | undefined {
  return selection?.kind === "team" ? selection.conversationId : undefined;
}

function boundedLimit(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("Team conversation limit must be a positive safe integer");
  }
  return Math.min(value, MAX_PAGE_LIMIT);
}

function requiredId(value: string, field: string): string {
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new Error(`${field} must be a non-empty string`);
  }
  return normalized;
}

function requiredPort(port: TeamConversationPort | undefined): TeamConversationPort {
  if (port === undefined) {
    throw new Error("Team conversations are not configured");
  }
  return port;
}

async function selectTeam(state: StateCoordinator, conversationId: string): Promise<void> {
  await state.mutate(async (current) => {
    const next = copyState(current);
    next.selection = { kind: "team", conversationId };
    delete next.selectedPlanProposalId;
    next.mode = "chat";
    return { value: undefined, next };
  });
}

function normalizeCreateRequest(
  request: CreateTeamConversationRequest,
): CreateTeamConversationRequest {
  if (!(request.mode === "discussion" || request.mode === "coordinated")) {
    throw new Error(`unsupported Team conversation mode: ${String(request.mode)}`);
  }
  const idempotencyKey = boundedIdempotencyKey(request.idempotencyKey);
  const title = optionalBoundedText(request.title, "title", MAX_TEAM_TITLE_LENGTH);
  return {
    members: normalizeMembers(request.members),
    mode: request.mode,
    idempotencyKey,
    ...(title === undefined ? {} : { title }),
  };
}

function normalizeParticipantRequest(
  request: AddTeamParticipantRequest,
): AddTeamParticipantRequest {
  return {
    conversationId: requiredId(request.conversationId, "conversationId"),
    ...normalizeMember({
      assistantId: request.assistantId,
      expectedRevision: request.expectedRevision,
    }),
    idempotencyKey: boundedIdempotencyKey(request.idempotencyKey),
  };
}

function normalizeParticipantUpdate(
  request: UpdateTeamParticipantRequest,
): UpdateTeamParticipantRequest {
  if (!(["active", "muted", "left"] as const).includes(request.state)) {
    throw new Error(`unsupported Team participant state: ${request.state}`);
  }
  return {
    conversationId: requiredId(request.conversationId, "conversationId"),
    participantId: requiredId(request.participantId, "participantId"),
    state: request.state,
  };
}

function normalizeCoordinatorRequest(
  request: SetTeamCoordinatorRequest,
): SetTeamCoordinatorRequest {
  return {
    conversationId: requiredId(request.conversationId, "conversationId"),
    expectedCoordinatorParticipantId: optionalNullableId(
      request.expectedCoordinatorParticipantId,
      "expectedCoordinatorParticipantId",
    ),
    coordinatorParticipantId: optionalNullableId(
      request.coordinatorParticipantId,
      "coordinatorParticipantId",
    ),
  };
}

function normalizeRoundRequest(request: SubmitTeamRoundRequest): SubmitTeamRoundRequest {
  if (request.continueDeliveryId !== undefined) {
    return {
      conversationId: requiredId(request.conversationId, "conversationId"),
      continueDeliveryId: requiredId(request.continueDeliveryId, "continueDeliveryId"),
    };
  }
  const attachmentResourceIds =
    request.attachmentResourceIds === undefined
      ? undefined
      : normalizeAttachmentResourceIds(request.attachmentResourceIds);
  const discussionStyle =
    request.discussionStyle === undefined
      ? undefined
      : normalizeDiscussionStyle(request.discussionStyle);
  const text = request.text;
  if (typeof text !== "string") {
    throw new Error("text must be a string");
  }
  if (text.trim().length === 0 && (attachmentResourceIds === undefined || attachmentResourceIds.length === 0)) {
    throw new Error("text must be a non-empty string");
  }
  if (text.length > MAX_TEAM_MESSAGE_LENGTH) {
    throw new Error(`text must contain at most ${MAX_TEAM_MESSAGE_LENGTH} characters`);
  }
  return {
    ...(request.skill ? { skill: { ...parseComposerSkill(request.skill), participantId: requiredId(request.skill.participantId, "skill.participantId") } } : {}),
    ...(request.mentions === undefined ? {} : { mentions: normalizeTeamMentions(text, request.mentions) }),
    ...(request.targetParticipantIds === undefined
      ? {}
      : { targetParticipantIds: normalizeTargetIds(request.targetParticipantIds) }),
    ...(attachmentResourceIds === undefined ? {} : { attachmentResourceIds }),
    ...(discussionStyle === undefined ? {} : { discussionStyle }),
    conversationId: requiredId(request.conversationId, "conversationId"),
    text,
    idempotencyKey: boundedIdempotencyKey(request.idempotencyKey),
  };
}

function normalizeAttachmentResourceIds(values: readonly string[]): readonly string[] {
  if (!Array.isArray(values) || values.length === 0 || values.length > MAX_TEAM_ATTACHMENTS) {
    throw new Error(`attachmentResourceIds must contain 1 to ${MAX_TEAM_ATTACHMENTS} items`);
  }
  const ids = values.map((value) => requiredId(value, "attachmentResourceIds"));
  if (new Set(ids).size !== ids.length) {
    throw new Error("attachmentResourceIds must not repeat a resource");
  }
  return ids;
}

function normalizeDiscussionStyle(
  value: string,
): "auto" | "sequential" | "independent" {
  if (value === "auto" || value === "sequential" || value === "independent") {
    return value;
  }
  throw new Error(`unsupported discussionStyle: ${value}`);
}

function normalizeTargetIds(values: readonly string[]): readonly string[] {
  if (!Array.isArray(values) || values.length === 0 || values.length > MAX_TEAM_TARGETS) {
    throw new Error(`targetParticipantIds must contain 1 to ${MAX_TEAM_TARGETS} members`);
  }
  const ids = values.map((value) => requiredId(value, "targetParticipantIds"));
  if (new Set(ids).size !== ids.length) {
    throw new Error("targetParticipantIds must not repeat a member");
  }
  return ids;
}

function optionalNullableId(value: string | null, field: string): string | null {
  return value === null ? null : requiredId(value, field);
}

function optionalBoundedText(
  value: string | undefined,
  field: string,
  maxLength: number,
): string | undefined {
  if (value === undefined) return undefined;
  const normalized = requiredId(value, field);
  if (normalized.length > maxLength) {
    throw new Error(`${field} must contain at most ${maxLength} characters`);
  }
  return normalized;
}

function boundedIdempotencyKey(value: string): string {
  const normalized = requiredId(value, "idempotencyKey");
  if (new TextEncoder().encode(normalized).byteLength > MAX_TEAM_IDEMPOTENCY_KEY_BYTES) {
    throw new Error(`idempotencyKey must contain at most ${MAX_TEAM_IDEMPOTENCY_KEY_BYTES} bytes`);
  }
  return normalized;
}

export function normalizeMember(request: {
  readonly assistantId: string;
  readonly expectedRevision: number;
}): { assistantId: string; expectedRevision: number } {
  if (
    request === null ||
    typeof request !== "object" ||
    Array.isArray(request) ||
    Object.keys(request).some((key) => key !== "assistantId" && key !== "expectedRevision")
  )
    throw new Error("Invalid assistant reference");
  if (!Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 1)
    throw new Error("Invalid assistant revision");
  return {
    assistantId: parseAssistantId(request.assistantId),
    expectedRevision: request.expectedRevision,
  };
}
export function normalizeMembers(
  members: CreateTeamConversationRequest["members"],
): CreateTeamConversationRequest["members"] {
  if (!Array.isArray(members) || members.length < 2 || members.length > 8)
    throw new Error("Choose between two and eight assistants");
  const normalized = members.map(normalizeMember);
  if (new Set(normalized.map((member) => member.assistantId)).size !== normalized.length)
    throw new Error("Duplicate assistant in group");
  return normalized;
}
