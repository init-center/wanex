import type {
  RecentSessionRow,
  Snapshot
} from "../model.js"

type HomeEnvelope = Snapshot["home"]
type HomeValue = Extract<
  HomeEnvelope,
  { readonly ok: true }
>["value"]
type HomeSession =
  HomeValue["assistant"]["sessions"]["recent"][number]

export function projectRecentSessions(request: {
  readonly home: HomeEnvelope
  readonly conversation?: import("../model.js").ConversationViewModel
  readonly selectedSessionId: string | undefined
  readonly pinnedSessions?: readonly string[] | undefined
}): readonly RecentSessionRow[] {
  if (!request.home.ok) {
    return []
  }
  return projectSessions(
    request.home.value.assistant.sessions.recent,
    request.selectedSessionId,
    request.pinnedSessions
  ).map(row => row.sessionId !== request.conversation?.sessionId ? row : {
    ...row, ...observedConversationActivity(request.conversation)
  })
}

export function projectArchivedSessions(request: {
  readonly home: HomeEnvelope
}): readonly RecentSessionRow[] {
  if (!request.home.ok) {
    return []
  }
  return projectSessions(request.home.value.assistant.sessions.archived, undefined)
}

export function encodeSessionReference(session: {
  readonly sessionId: string
  readonly revision: number
}): string {
  return JSON.stringify([session.sessionId, session.revision])
}

function projectSessions(
  sessions: readonly HomeSession[],
  selectedSessionId: string | undefined,
  pinnedSessions: readonly string[] = []
): readonly RecentSessionRow[] {
  return sessions.map((session) => ({
    sessionId: session.sessionId,
    pinned: pinnedSessions.includes(session.sessionId),
    label: session.title ?? session.sessionId,
    kind: session.kind,
    status: session.status,
    revision: session.revision,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    selected: session.sessionId === selectedSessionId,
    archived: session.archivedAt !== undefined,
    ...(session.forkedFromSessionId === undefined
      ? {}
      : { forkedFromSessionId: session.forkedFromSessionId })
  }))
}

export function resolveSelectedSessionTitle(
  sessions: readonly RecentSessionRow[]
): string | undefined {
  return sessions.find((session) => session.selected)?.label
}

/** Only the current exact canonical conversation provides activity evidence. */
export function observedConversationActivity(conversation: import("../model.js").ConversationViewModel): { readonly activity?: "running" | "waiting" | "approval" } {
  if ((conversation.operation?.approvals?.items.length ?? 0) > 0 && ["running", "waiting"].includes(conversation.state)) return { activity: "approval" };
  if (["running", "queued", "cancel_requested"].includes(conversation.state)) return { activity: "running" };
  if (conversation.state === "waiting") return { activity: "waiting" };
  return {};
}
