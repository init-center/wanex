import {
  applyConversationEvents,
  applyConversationHistory,
  projectConversationFromResult,
} from "../conversation/projection.js";
import type {
  ReadTeamConversationResult,
  SurfaceClient,
  SurfaceClientCommandEnvelope,
  SurfaceClientEventsResult,
  TeamAvailability,
  TeamConversationListReadModel,
  TeamConversationPageReadModel,
} from "@wanex/assistant/surface";
import type { TeamViewModel } from "./model.js";

export type TeamListEnvelope = SurfaceClientCommandEnvelope<TeamConversationListReadModel>;
export type TeamReadEnvelope = SurfaceClientCommandEnvelope<ReadTeamConversationResult>;

export function projectTeamView(request: {
  readonly list: TeamListEnvelope;
  readonly read: TeamReadEnvelope;
  readonly selectedConversationId?: string;
  readonly previous?: TeamViewModel;
}): TeamViewModel {
  if (!request.list.ok) {
    return failedTeam(request.previous, request.list.error);
  }
  const conversations = request.list.value.conversations;
  const availability = request.list.value.availability;
  if (availability.state === "unavailable") {
    return {
      kind: "web.team",
      state: "unavailable",
      availability,
      conversations,
    };
  }
  if (request.selectedConversationId === undefined) {
    return {
      kind: "web.team",
      state: "no-selection",
      availability,
      conversations,
    };
  }
  if (!request.read.ok) {
    return failedTeam(
      request.previous,
      request.read.error,
      conversations,
      availability,
      request.selectedConversationId,
    );
  }
  const result = request.read.value;
  if (result.kind === "assistant.team-conversation.found") {
    if (result.page.conversation.conversationId !== request.selectedConversationId) {
      return {
        ...failedTeam(
          request.previous,
          { message: "selected group response does not match the requested conversation" },
          conversations,
          availability,
          request.selectedConversationId,
        ),
        messageCode: "responseMismatch",
      };
    }
    const expandedPage = request.previous?.historyExpanded && request.previous.conversationId === request.selectedConversationId
      ? retainEarlierTeamHistory(request.previous.page, result.page) : undefined;
    return {
      kind: "web.team",
      state: "ready",
      availability,
      conversations,
      conversationId: request.selectedConversationId,
      ...(expandedPage ? { historyExpanded: true } : {}),
      page: expandedPage ?? result.page,
      work: result.page.work.map((item) => ({
        ...(item.avatarId === undefined ? {} : { avatarId: item.avatarId }),
        participantId: item.participantId,
        ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
        sourceMessageId: item.sourceMessageId,
        turnId: item.turnId,
        ...(item.memoryCount === undefined ? {} : { memoryCount: item.memoryCount }),
        ...(item.replyMessageId === undefined ? {} : { replyMessageId: item.replyMessageId }),
        conversation: applyConversationHistory(
          projectConversationFromResult(
            item.operation,
            request.previous?.work?.find((prior) => prior.turnId === item.turnId && prior.participantId === item.participantId)
              ?.conversation,
          ),
          item.transcript,
        ),
      })),
    };
  }
  if (result.kind === "assistant.team-conversation.missing") {
    return {
      kind: "web.team",
      state: "missing",
      availability,
      conversations,
      conversationId: request.selectedConversationId,
      message: "Group conversation is no longer available",
      messageCode: "missing",
    };
  }
  if (result.kind === "assistant.team-conversation.unavailable") {
    return {
      kind: "web.team",
      state: "unavailable",
      availability: result.availability,
      conversations,
    };
  }
  return {
    kind: "web.team",
    state: "no-selection",
    availability,
    conversations,
  };
}

export async function reconcileTeamEvents(request: {
  readonly client: SurfaceClient;
  readonly list: TeamListEnvelope;
  readonly previous: TeamViewModel;
  readonly selectedConversationId?: string;
  readonly events: SurfaceClientEventsResult;
}): Promise<{ readonly list: TeamListEnvelope; readonly team: TeamViewModel }> {
  const invalidations = request.events.ok
    ? request.events.events.filter((event) => event.type === "assistant.surface.team.invalidated")
    : [];
  const memberChanged =
    request.events.ok &&
    request.events.events.some(
      (event) =>
        event.conversation?.kind === "assistant.conversation.operation-invalidated" &&
        request.previous.page?.participants.some(
          (member) => member.sessionId === event.conversation?.sessionId,
        ),
    );
  const streamed = applyTeamEvents(request.previous, request.events);
  const refreshAll = !request.events.ok || request.events.gap || request.events.hasMore;
  const refreshList = refreshAll || invalidations.length > 0;
  const refreshSelected =
    request.selectedConversationId !== undefined &&
    (refreshAll ||
      memberChanged ||
      invalidations.some(
        (event) =>
          event.team?.conversationId === undefined ||
          event.team.conversationId === request.selectedConversationId,
      ));
  if (!refreshList && !refreshSelected) {
    return { list: request.list, team: streamed };
  }
  const [list, read] = await Promise.all([
    refreshList
      ? request.client.listTeamConversations({ state: "open", limit: 100 })
      : Promise.resolve(request.list),
    refreshSelected
      ? request.client.readTeamConversation({
          conversationId: request.selectedConversationId,
          limit: 50,
        })
      : Promise.resolve(undefined),
  ]);
  if (read === undefined) {
    if (!list.ok) {
      return { list, team: failedTeam(request.previous, list.error) };
    }
    return {
      list,
      team: {
        ...request.previous,
        conversations: list.value.conversations,
        availability: list.value.availability,
      },
    };
  }
  return {
    list,
    team: applyTeamEvents(
      projectTeamView({
        list,
        read,
        ...(request.selectedConversationId === undefined
          ? {}
          : { selectedConversationId: request.selectedConversationId }),
        previous: streamed,
      }),
      request.events,
    ),
  };
}

/** Keep explicitly paged-in history only while the refreshed window still overlaps it. */
function retainEarlierTeamHistory(previous: TeamConversationPageReadModel | undefined, latest: TeamConversationPageReadModel) {
  if (!previous || latest.nextCursor === undefined) return;
  const start = previous.messages.findIndex(message => message.messageId === latest.messages[0]?.messageId);
  if (start < 1) return;
  const earlier = previous.messages.slice(0, start);
  const ids = new Set(earlier.map(message => message.messageId));
  const { nextCursor: _latestCursor, ...rest } = latest;
  return {
    ...rest,
    ...(previous.nextCursor === undefined ? {} : { nextCursor: previous.nextCursor }),
    messages: [...earlier, ...latest.messages],
    rounds: mergeRows([previous.rounds.filter(round => ids.has(round.sourceMessageId)), latest.rounds], row => row.roundId),
    deliveries: mergeRows([previous.deliveries.filter(item => ids.has(item.sourceMessageId)), latest.deliveries], row => row.deliveryId, true),
  };
}

export function mergeEarlierTeamPage(request: {
  readonly current: TeamViewModel;
  readonly previous: TeamViewModel;
  readonly result: unknown;
  readonly requestedConversationId: string;
}): TeamViewModel {
  if (
    request.current.state !== "ready" ||
    request.previous.state !== "ready" ||
    request.current.conversationId !== request.requestedConversationId ||
    request.previous.conversationId !== request.requestedConversationId ||
    !isFoundTeamResult(request.result) ||
    request.result.page.conversation.conversationId !== request.requestedConversationId
  ) {
    return request.current;
  }
  const earlier = request.result.page;
  const previous = request.previous.page;
  const current = request.current.page;
  if (previous === undefined || current === undefined) return request.current;
  const { nextCursor: _currentCursor, ...currentWithoutCursor } = current;
  return {
    ...request.current,
    historyExpanded: true,
    page: {
      ...currentWithoutCursor,
      participants: mergeRows(
        [earlier.participants, previous.participants, current.participants],
        (row) => row.participantId,
      ),
      messages: mergeRows(
        [earlier.messages, previous.messages, current.messages],
        (row) => row.messageId,
      ),
      rounds: mergeRows([earlier.rounds, previous.rounds, current.rounds], (row) => row.roundId),
      deliveries: mergeRows(
        [earlier.deliveries, previous.deliveries, current.deliveries],
        (row) => row.deliveryId,
        true,
      ),
      observedAt: Math.max(earlier.observedAt, previous.observedAt, current.observedAt),
      ...(earlier.nextCursor === undefined ? {} : { nextCursor: earlier.nextCursor }),
    },
  };
}

function mergeRows<T extends { readonly createdAt: number }>(
  groups: readonly (readonly T[])[],
  id: (row: T) => string,
  preserveOrder = false,
): readonly T[] {
  const rows = new Map<string, T>();
  for (const group of groups) {
    for (const row of group) rows.set(id(row), row);
  }
  if (preserveOrder) return [...rows.values()];
  return [...rows.values()].sort(
    (left, right) => left.createdAt - right.createdAt || id(left).localeCompare(id(right)),
  );
}

function isFoundTeamResult(
  value: unknown,
): value is Extract<
  ReadTeamConversationResult,
  { readonly kind: "assistant.team-conversation.found" }
> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { readonly kind?: unknown }).kind === "assistant.team-conversation.found" &&
    typeof (value as { readonly page?: unknown }).page === "object"
  );
}

function failedTeam(
  previous: TeamViewModel | undefined,
  error: { readonly message: string; readonly code?: string },
  conversations = previous?.conversations ?? [],
  availability?: TeamAvailability,
  conversationId = previous?.conversationId,
): TeamViewModel {
  return {
    kind: "web.team",
    state: "failed",
    conversations,
    ...(availability === undefined ? {} : { availability }),
    ...(conversationId === undefined ? {} : { conversationId }),
    ...(previous?.page === undefined ? {} : { page: previous.page }),
    message: error.message,
    ...(error.code === "invalid_transport_response" ? { messageCode: "invalidResponse" as const } : {}),
  };
}

function applyTeamEvents(team: TeamViewModel, events: SurfaceClientEventsResult): TeamViewModel {
  if (team.work === undefined) return team;
  if (!events.ok || events.gap || events.hasMore) {
    return {
      ...team,
      work: team.work.map((item) => {
        const { transientAssistant: _stream, ...conversation } = item.conversation;
        return { ...item, conversation };
      }),
    };
  }
  let changed = false;
  const work = team.work.map((item) => {
    const conversation = applyConversationEvents(item.conversation, events.events);
    if (conversation === item.conversation) return item;
    changed = true;
    return { ...item, conversation };
  });
  return changed ? { ...team, work } : team;
}
