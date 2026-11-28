import type {
  AdmitTeamMessageRequest,
  FailTeamDeliveryMaterializationReceipt,
  FailTeamDeliveryMaterializationRequest,
  JsonValue,
  ListTeamConversationsRequest,
  ListTeamDeliveriesRequest,
  ListTeamMessagesRequest,
  ListTeamParticipantsRequest,
  ListTeamRoutingDecisionsRequest,
  MaterializeTeamDeliveryReceipt,
  MaterializeTeamDeliveryRequest,
  ProjectTeamDeliveryOutcomeReceipt,
  ProjectTeamDeliveryOutcomeRequest,
  PutTeamConversationRequest,
  PutTeamParticipantRequest,
  RouteTeamMessageReceipt,
  RouteTeamMessageRequest,
  SetTeamConversationLeadRequest,
  TeamConversationRecord,
  TeamDeliveryRecord,
  TeamDeliveryMaterializationContext,
  TeamMessageRecord,
  TeamParticipantRecord,
  TeamRoutingDecisionRecord,
  TeamTarget,
  UpdateTeamConversationStateRequest,
  UpdateTeamParticipantStateRequest
} from "@wanex/protocol"

import {
  messagePartsFromJson,
  messagePartsToJson,
  rpcRecord,
  toRpcJsonValue,
  toRpcJsonValueFromUnknown,
  withOptionalFields
} from "./codec-helpers.js"
import {
  expectTeamConversationMode,
  expectTeamConversationState,
  expectTeamDeliveryRole,
  expectTeamDeliveryState,
  expectTeamDeliveryTrigger,
  expectTeamMessageKind,
  expectTeamMessageState,
  expectTeamParticipantKind,
  expectTeamParticipantState,
  expectTeamRoutingOutcome
} from "./codec-team-enums.js"
import { fromRpcSchedulerJobRecord } from "./codec-scheduler.js"
import { expectSessionInputOrigin } from "./codec-session-values.js"
import { fromRpcSubmitSessionTurnReceipt } from "./codec-session-input-records.js"
import { fromRpcSessionMessageRecord } from "./codec-session-message-records.js"
import { fromRpcSessionTurnRecord } from "./codec-session-turn-records.js"
import type {
  AdmitTeamMessageWire,
  FailTeamDeliveryMaterializationWire,
  ListTeamConversationsWire,
  ListTeamDeliveriesWire,
  ListTeamMessagesWire,
  ListTeamParticipantsWire,
  ListTeamRoutingDecisionsWire,
  MaterializeTeamDeliveryWire,
  ProjectTeamDeliveryOutcomeWire,
  PutTeamConversationWire,
  PutTeamParticipantWire,
  RouteTeamMessageWire,
  SetTeamConversationLeadWire,
  TeamTargetWire,
  UpdateTeamConversationStateWire,
  UpdateTeamParticipantStateWire
} from "./generated/storage-rpc.js"
import { fromRpcTeamDiscussionRoundRecord } from "./codec-team-round.js"

export function toRpcPutTeamConversationRequest(
  request: PutTeamConversationRequest
): PutTeamConversationWire {
  return {
    id: request.id ?? null,
    principal_id: request.principalId,
    title: request.title ?? null,
    mode: request.mode ?? null,
    metadata: toRpcJsonValue(request.metadata ?? null),
    idempotency_key: request.idempotencyKey ?? null
  }
}

export function toRpcListTeamConversationsRequest(
  request: ListTeamConversationsRequest
): ListTeamConversationsWire {
  return {
    principal_id: request.principalId ?? null,
    state: request.state ?? null,
    mode: request.mode ?? null,
    limit: request.limit ?? null
  }
}

export function toRpcUpdateTeamConversationStateRequest(
  request: UpdateTeamConversationStateRequest
): UpdateTeamConversationStateWire {
  return { conversation_id: request.conversationId, state: request.state }
}

export function toRpcSetTeamConversationLeadRequest(
  request: SetTeamConversationLeadRequest
): SetTeamConversationLeadWire {
  return {
    conversation_id: request.conversationId,
    expected_lead_participant_id: request.expectedLeadParticipantId ?? null,
    lead_participant_id: request.leadParticipantId ?? null
  }
}

export function toRpcPutTeamParticipantRequest(
  request: PutTeamParticipantRequest
): PutTeamParticipantWire {
  return {
    id: request.id ?? null,
    conversation_id: request.conversationId,
    principal_id: request.principalId,
    kind: request.kind,
    display_name: request.displayName ?? null,
    role: request.role ?? null,
    agent_session_id: request.agentSessionId ?? null,
    metadata: toRpcJsonValue(request.metadata ?? null),
    idempotency_key: request.idempotencyKey ?? null
  }
}

export function toRpcListTeamParticipantsRequest(
  request: ListTeamParticipantsRequest
): ListTeamParticipantsWire {
  return { conversation_id: request.conversationId, state: request.state ?? null }
}

export function toRpcUpdateTeamParticipantStateRequest(
  request: UpdateTeamParticipantStateRequest
): UpdateTeamParticipantStateWire {
  return { participant_id: request.participantId, state: request.state }
}

export function toRpcAdmitTeamMessageRequest(
  request: AdmitTeamMessageRequest
): AdmitTeamMessageWire {
  return {
    id: request.id ?? null,
    conversation_id: request.conversationId,
    author_participant_id: request.authorParticipantId,
    parent_message_id: request.parentMessageId ?? null,
    kind: request.kind ?? null,
    targets: request.targets.map(toRpcTeamTarget),
    content: messagePartsToJson(request.content),
    metadata: toRpcJsonValue(request.metadata ?? null),
    idempotency_key: request.idempotencyKey
  }
}

export function toRpcListTeamMessagesRequest(
  request: ListTeamMessagesRequest
): ListTeamMessagesWire {
  return {
    conversation_id: request.conversationId,
    state: request.state ?? null,
    after_created_at: request.afterCreatedAt ?? null,
    after_message_id: request.afterMessageId ?? null,
    limit: request.limit ?? null
  }
}

export function toRpcRouteTeamMessageRequest(
  request: RouteTeamMessageRequest
): RouteTeamMessageWire {
  return {
    id: request.id ?? null,
    message_id: request.messageId,
    expected_revision: request.expectedRevision,
    expected_lead_participant_id: request.expectedLeadParticipantId ?? null,
    mode: request.mode,
    outcome: request.outcome,
    actor_principal_id: request.actorPrincipalId,
    reason: request.reason,
    metadata: toRpcJsonValue(request.metadata ?? null),
    idempotency_key: request.idempotencyKey,
    deliveries: request.deliveries.map((delivery) => ({
      id: delivery.id ?? null,
      target_participant_id: delivery.targetParticipantId,
      role: delivery.role,
      trigger: delivery.trigger,
      budget_grant_id: delivery.budgetGrantId ?? null
    }))
  }
}

export function toRpcListTeamRoutingDecisionsRequest(
  request: ListTeamRoutingDecisionsRequest
): ListTeamRoutingDecisionsWire {
  return {
    conversation_id: request.conversationId ?? null,
    message_id: request.messageId ?? null,
    limit: request.limit ?? null
  }
}

export function toRpcListTeamDeliveriesRequest(
  request: ListTeamDeliveriesRequest
): ListTeamDeliveriesWire {
  return {
    conversation_id: request.conversationId ?? null,
    message_id: request.messageId ?? null,
    routing_decision_id: request.routingDecisionId ?? null,
    state: request.state ?? null,
    limit: request.limit ?? null
  }
}

export function toRpcMaterializeTeamDeliveryRequest(
  request: MaterializeTeamDeliveryRequest
): MaterializeTeamDeliveryWire {
  return {
    delivery_id: request.deliveryId,
    dispatch_job_id: request.dispatchJobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    execution_binding: toRpcJsonValueFromUnknown(request.executionBinding),
    max_steps: request.maxSteps ?? null,
    child_priority: request.childPriority ?? null
  }
}

export function toRpcFailTeamDeliveryMaterializationRequest(
  request: FailTeamDeliveryMaterializationRequest
): FailTeamDeliveryMaterializationWire {
  return {
    delivery_id: request.deliveryId,
    dispatch_job_id: request.dispatchJobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    error: toRpcJsonValue(request.error)
  }
}

export function toRpcProjectTeamDeliveryOutcomeRequest(
  request: ProjectTeamDeliveryOutcomeRequest
): ProjectTeamDeliveryOutcomeWire {
  return {
    delivery_id: request.deliveryId,
    outcome_job_id: request.outcomeJobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken
  }
}

export function fromRpcTeamConversationRecord(value: JsonValue): TeamConversationRecord {
  const r = rpcRecord(value, "team_conversation", "team conversation")
  return withOptionalFields(
    {
      id: r.str("id"),
      principalId: r.str("principal_id"),
      mode: expectTeamConversationMode(r.raw.mode),
      state: expectTeamConversationState(r.raw.state),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      title: r.optStr("title"),
      leadParticipantId: r.optStr("lead_participant_id"),
      metadata: r.optJson("metadata"),
      closedAt: r.optNum("closed_at")
    }
  )
}

export function fromRpcTeamParticipantRecord(value: JsonValue): TeamParticipantRecord {
  const r = rpcRecord(value, "team_participant", "team participant")
  return withOptionalFields(
    {
      id: r.str("id"),
      conversationId: r.str("conversation_id"),
      principalId: r.str("principal_id"),
      kind: expectTeamParticipantKind(r.raw.kind),
      state: expectTeamParticipantState(r.raw.state),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      displayName: r.optStr("display_name"),
      role: r.optStr("role"),
      agentSessionId: r.optStr("agent_session_id"),
      metadata: r.optJson("metadata")
    }
  )
}

export function fromRpcTeamMessageRecord(value: JsonValue): TeamMessageRecord {
  const r = rpcRecord(value, "team_message", "team message")
  return withOptionalFields(
    {
      id: r.str("id"),
      conversationId: r.str("conversation_id"),
      authorParticipantId: r.str("author_participant_id"),
      kind: expectTeamMessageKind(r.raw.kind),
      state: expectTeamMessageState(r.raw.state),
      targets: r.arr("targets", fromRpcTeamTarget),
      content: messagePartsFromJson(r.raw.content),
      idempotencyKey: r.str("idempotency_key"),
      revision: r.num("revision"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      parentMessageId: r.optStr("parent_message_id"),
      discussionRoundId: r.optStr("discussion_round_id"),
      metadata: r.optJson("metadata"),
      visibleAt: r.optNum("visible_at")
    }
  )
}

export function fromRpcTeamRoutingDecisionRecord(value: JsonValue): TeamRoutingDecisionRecord {
  const r = rpcRecord(value, "team_routing_decision", "team routing decision")
  return withOptionalFields(
    {
      id: r.str("id"),
      conversationId: r.str("conversation_id"),
      messageId: r.str("message_id"),
      mode: expectTeamConversationMode(r.raw.mode),
      outcome: expectTeamRoutingOutcome(r.raw.outcome),
      actorPrincipalId: r.str("actor_principal_id"),
      reason: r.str("reason"),
      idempotencyKey: r.str("idempotency_key"),
      createdAt: r.num("created_at")
    },
    { leadParticipantId: r.optStr("lead_participant_id"), metadata: r.optJson("metadata") }
  )
}

export function fromRpcTeamDeliveryRecord(value: JsonValue): TeamDeliveryRecord {
  const r = rpcRecord(value, "team_delivery", "team delivery")
  return withOptionalFields(
    {
      id: r.str("id"),
      conversationId: r.str("conversation_id"),
      messageId: r.str("message_id"),
      routingDecisionId: r.str("routing_decision_id"),
      discussionRoundId: r.str("discussion_round_id"),
      targetParticipantId: r.str("target_participant_id"),
      role: expectTeamDeliveryRole(r.raw.role),
      trigger: expectTeamDeliveryTrigger(r.raw.trigger),
      state: expectTeamDeliveryState(r.raw.state),
      targetSessionId: r.str("target_session_id"),
      dispatchJobId: r.str("dispatch_job_id"),
      idempotencyKey: r.str("idempotency_key"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      childInputId: r.optStr("child_input_id"),
      childTurnId: r.optStr("child_turn_id"),
      childTurnJobId: r.optStr("child_turn_job_id"),
      outcomeJobId: r.optStr("outcome_job_id"),
      replyMessageId: r.optStr("reply_message_id"),
      participationToolExecutionId: r.optStr("participation_tool_execution_id"),
      budgetGrantId: r.optStr("budget_grant_id"),
      lastError: r.optJson("last_error"),
      materializedAt: r.optNum("materialized_at"),
      finishedAt: r.optNum("finished_at")
    }
  )
}

export function fromRpcRouteTeamMessageReceipt(value: JsonValue): RouteTeamMessageReceipt {
  const r = rpcRecord(value, "team route", "team route receipt")
  return withOptionalFields(
    {
      message: fromRpcTeamMessageRecord(r.raw.message ?? null),
      decision: fromRpcTeamRoutingDecisionRecord(r.raw.decision ?? null),
      deliveries: r.arr("deliveries", fromRpcTeamDeliveryRecord),
      dispatchJobs: r.arr("dispatch_jobs", fromRpcSchedulerJobRecord),
      created: r.bool("created")
    },
    {
      round:
        r.raw.round === null ? undefined : fromRpcTeamDiscussionRoundRecord(r.raw.round ?? null)
    }
  )
}

export function fromRpcTeamDeliveryMaterializationContext(
  value: JsonValue
): TeamDeliveryMaterializationContext {
  const r = rpcRecord(value, "team delivery context")
  return {
    conversation: fromRpcTeamConversationRecord(r.raw.conversation ?? null),
    participant: fromRpcTeamParticipantRecord(r.raw.participant ?? null),
    message: fromRpcTeamMessageRecord(r.raw.message ?? null),
    delivery: fromRpcTeamDeliveryRecord(r.raw.delivery ?? null),
    dispatchJob: fromRpcSchedulerJobRecord(r.raw.dispatch_job ?? null),
    childPlan: fromRpcTeamDeliveryChildTurnPlan(r.raw.child_plan)
  }
}

function fromRpcTeamDeliveryChildTurnPlan(
  value: JsonValue | undefined
): TeamDeliveryMaterializationContext["childPlan"] {
  const r = rpcRecord(value, "team_delivery_child_plan", "team delivery child plan")
  const inputType = r.str("input_type")
  if (inputType !== "user" && inputType !== "system") {
    throw new Error("team delivery child plan input_type is invalid")
  }
  const intent = r.str("intent")
  if (intent !== "normal") throw new Error("team delivery child plan intent is invalid")
  return {
    sessionId: r.str("session_id"),
    inputId: r.str("input_id"),
    turnId: r.str("turn_id"),
    jobId: r.str("job_id"),
    principalId: r.str("principal_id"),
    inputType,
    content: messagePartsFromJson(r.raw.content),
    origin: expectSessionInputOrigin(r.raw.origin),
    intent,
    inputIdempotencyKey: r.str("input_idempotency_key"),
    jobIdempotencyKey: r.str("job_idempotency_key")
  }
}

export function fromRpcMaterializeTeamDeliveryReceipt(
  value: JsonValue
): MaterializeTeamDeliveryReceipt {
  const r = rpcRecord(value, "team materialization", "team materialization receipt")
  return {
    delivery: fromRpcTeamDeliveryRecord(r.raw.delivery ?? null),
    dispatchJob: fromRpcSchedulerJobRecord(r.raw.dispatch_job ?? null),
    submission: fromRpcSubmitSessionTurnReceipt(r.raw.submission ?? null),
    created: r.bool("created")
  }
}

export function fromRpcFailTeamDeliveryMaterializationReceipt(
  value: JsonValue
): FailTeamDeliveryMaterializationReceipt {
  const r = rpcRecord(value, "team materialization failure receipt")
  return {
    delivery: fromRpcTeamDeliveryRecord(r.raw.delivery ?? null),
    dispatchJob: fromRpcSchedulerJobRecord(r.raw.dispatch_job ?? null)
  }
}

export function fromRpcProjectTeamDeliveryOutcomeReceipt(
  value: JsonValue
): ProjectTeamDeliveryOutcomeReceipt {
  const r = rpcRecord(value, "team outcome projection", "team outcome projection receipt")
  return withOptionalFields(
    {
      delivery: fromRpcTeamDeliveryRecord(r.raw.delivery ?? null),
      outcomeJob: fromRpcSchedulerJobRecord(r.raw.outcome_job ?? null),
      childTurn: fromRpcSessionTurnRecord(r.raw.child_turn ?? null),
      created: r.bool("created")
    },
    {
      childAssistantMessage:
        r.raw.child_assistant_message === null
          ? undefined
          : fromRpcSessionMessageRecord(r.raw.child_assistant_message ?? null),
      replyMessage:
        r.raw.reply_message === null
          ? undefined
          : fromRpcTeamMessageRecord(r.raw.reply_message ?? null)
    }
  )
}

function toRpcTeamTarget(target: TeamTarget): TeamTargetWire {
  return {
    kind: target.kind,
    participant_id: target.kind === "participant" ? target.participantId : null
  }
}

function fromRpcTeamTarget(value: JsonValue): TeamTarget {
  const r = rpcRecord(value, "team_target", "team target")
  const kind = r.str("kind")
  const participantId = r.optStr("participant_id")
  if (kind === "participant" && participantId !== undefined) {
    return { kind, participantId }
  }
  if ((kind === "lead" || kind === "all") && participantId === undefined) {
    return { kind }
  }
  throw new Error(`invalid team target: ${kind}`)
}
