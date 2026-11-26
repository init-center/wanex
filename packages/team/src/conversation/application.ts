import type {
  ReadTeamConversationPageRequest,
  RouteTeamMessageReceipt,
  TeamConversationPage,
  TeamDeliveryRecord,
  TeamMessageRecord,
  TeamParticipantRecord,
  TeamRoutingDecisionRecord
} from "@wanex/protocol"
import type { TeamConversationStorage } from "./storage.js"
import type {
  SubmitOrchestratedTeamMessageRequest,
  SubmitRoutedTeamMessageRequest
} from "./types.js"

const MAX_COMMAND_IDEMPOTENCY_KEY_BYTES = 256

export async function submitRoutedMessage(
  storage: TeamConversationStorage,
  request: SubmitRoutedTeamMessageRequest
): Promise<RouteTeamMessageReceipt> {
  validateSubmitRequest(request)
  const namespace = `team-submit:${request.idempotencyKey}`
  const message = await storage.admitTeamMessage({
    ...request.message,
    idempotencyKey: `${namespace}:message`
  })
  return await storage.routeTeamMessage({
    ...request.route,
    messageId: message.id,
    expectedRevision: 1,
    idempotencyKey: `${namespace}:route`
  })
}

export async function submitOrchestratedMessage(
  storage: TeamConversationStorage,
  request: SubmitOrchestratedTeamMessageRequest
): Promise<RouteTeamMessageReceipt> {
  validateSubmitRequest(request)
  const namespace = `team-submit:${request.idempotencyKey}`
  const message = await storage.admitTeamMessage({
    ...request.message,
    idempotencyKey: `${namespace}:message`
  })
  const existing = await storage.getTeamRoutingDecisionByMessage(message.id)
  if (existing !== null) {
    if (
      existing.mode !== "orchestrated" ||
      existing.outcome !== "deliver" ||
      existing.leadParticipantId === undefined ||
      existing.idempotencyKey !== `${namespace}:route`
    ) {
      throw new Error("Existing Team route does not match orchestrated submission")
    }
    const deliveries = await storage.listTeamDeliveries({
      routingDecisionId: existing.id
    })
    return await replayOrchestratedRoute(storage, message, existing, deliveries)
  }

  const conversation = await storage.getTeamConversation(message.conversationId)
  if (
    conversation === null ||
    conversation.mode !== "orchestrated" ||
    conversation.state !== "open"
  ) {
    throw new Error("Team conversation is not an open orchestrated conversation")
  }
  const leadParticipantId = conversation.leadParticipantId
  if (leadParticipantId === undefined) {
    throw new Error("Orchestrated Team conversation requires an active lead")
  }
  if (request.expectedLeadParticipantId !== undefined &&
      request.expectedLeadParticipantId !== leadParticipantId) {
    throw new Error("Team conversation lead changed before routing")
  }
  const participants = await storage.listTeamParticipants({
    conversationId: conversation.id
  })
  const author = participants.find(
    (participant) => participant.id === message.authorParticipantId
  )
  if (author === undefined) {
    throw new Error("Orchestrated Team message author is missing")
  }
  requireRoutableAgent(participants, leadParticipantId, "lead")
  const route = resolveOrchestratedTargets(message, participants, leadParticipantId)
  return await storage.routeTeamMessage({
    messageId: message.id,
    expectedRevision: 1,
    expectedLeadParticipantId: leadParticipantId,
    mode: "orchestrated",
    outcome: "deliver",
    actorPrincipalId: author.principalId,
    reason: route.reason,
    idempotencyKey: `${namespace}:route`,
    deliveries: route.targetParticipantIds.map((targetParticipantId) => ({
      targetParticipantId,
      role: "speaker",
      trigger: route.trigger
    }))
  })
}

export async function readConversationPage(
  storage: TeamConversationStorage,
  request: ReadTeamConversationPageRequest
): Promise<TeamConversationPage | null> {
  return await storage.readTeamConversationPage(request)
}

function validateSubmitRequest(
  request: Pick<SubmitRoutedTeamMessageRequest, "idempotencyKey" | "message">
): void {
  const bytes = new TextEncoder().encode(request.idempotencyKey).byteLength
  if (
    request.idempotencyKey.trim().length === 0 ||
    bytes > MAX_COMMAND_IDEMPOTENCY_KEY_BYTES
  ) {
    throw new Error(
      `Team submit idempotency key must contain 1 to ${MAX_COMMAND_IDEMPOTENCY_KEY_BYTES} bytes`
    )
  }
  if (request.message.conversationId.length === 0) {
    throw new Error("Team submit conversationId must not be empty")
  }
}

/**
 * No target or one lead target goes to the coordinator. One or more mentioned
 * participants receive direct deliveries in the same round; a lead target
 * cannot be mixed with participant targets.
 */
function resolveOrchestratedTargets(
  message: TeamMessageRecord,
  participants: readonly TeamParticipantRecord[],
  leadParticipantId: string
): {
  readonly targetParticipantIds: readonly string[]
  readonly trigger: "lead" | "direct"
  readonly reason: string
} {
  const [first] = message.targets
  if (first === undefined || (message.targets.length === 1 && first.kind === "lead")) {
    return {
      targetParticipantIds: [leadParticipantId],
      trigger: "lead",
      reason: "Orchestrated lead route"
    }
  }
  const ids = message.targets.map((target) => {
    if (target.kind !== "participant" || target.participantId === undefined) {
      throw new Error("Orchestrated Team message targets must be one lead or participants")
    }
    requireRoutableAgent(participants, target.participantId, "target")
    return target.participantId
  })
  if (new Set(ids).size !== ids.length) {
    throw new Error("Orchestrated Team message targets must be unique")
  }
  return {
    targetParticipantIds: ids,
    trigger: "direct",
    reason: "Explicit participant targets"
  }
}

function requireRoutableAgent(
  participants: readonly TeamParticipantRecord[],
  participantId: string,
  label: "lead" | "target"
): TeamParticipantRecord {
  const participant = participants.find((candidate) => candidate.id === participantId)
  if (
    participant === undefined ||
    participant.kind !== "agent" ||
    participant.state !== "active" ||
    participant.agentSessionId === undefined
  ) {
    throw new Error(`Orchestrated Team ${label} must be an active agent`)
  }
  return participant
}

async function replayOrchestratedRoute(
  storage: TeamConversationStorage,
  message: TeamMessageRecord,
  decision: TeamRoutingDecisionRecord,
  deliveries: readonly TeamDeliveryRecord[]
): Promise<RouteTeamMessageReceipt> {
  const leadParticipantId = decision.leadParticipantId
  if (
    deliveries.length === 0 ||
    leadParticipantId === undefined
  ) {
    throw new Error("Existing orchestrated Team route must have deliveries and a lead")
  }
  return await storage.routeTeamMessage({
    id: decision.id,
    messageId: message.id,
    expectedRevision: 1,
    expectedLeadParticipantId: leadParticipantId,
    mode: decision.mode,
    outcome: decision.outcome,
    actorPrincipalId: decision.actorPrincipalId,
    reason: decision.reason,
    ...(decision.metadata === undefined ? {} : { metadata: decision.metadata }),
    idempotencyKey: decision.idempotencyKey,
    deliveries: deliveries.map(delivery => ({
      id: delivery.id,
      targetParticipantId: delivery.targetParticipantId,
      role: delivery.role,
      trigger: delivery.trigger,
      ...(delivery.budgetGrantId === undefined
        ? {}
        : { budgetGrantId: delivery.budgetGrantId })
    }))
  })
}
