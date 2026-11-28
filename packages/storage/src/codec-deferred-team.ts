import type {
  DeferredTeamDelegationOperationReceipt,
  DeferredTeamDelegationOperationRequest,
  JsonValue,
  TeamDelegationOperationRecord,
  TeamDelegationTaskRecord
} from "@wanex/protocol"
import type { DeferredTeamDelegationOperationWire } from "./generated/storage-rpc.js"
import { rpcRecord, toRpcJsonValueFromUnknown, withOptionalFields } from "./codec-common.js"
import {
  fromRpcDelegationGraphDependencyRecord,
  fromRpcDelegationGraphNodeRecord,
  fromRpcDelegationGraphRecord
} from "./codec-graph-records.js"
import { fromRpcSchedulerJobRecord } from "./codec-scheduler.js"
import { readExecutionBinding } from "./codec-session-turn-records.js"

const TEAM_DELEGATION_STATES = [
  "running",
  "cancel_requested",
  "succeeded",
  "failed",
  "cancelled"
] as const satisfies readonly TeamDelegationOperationRecord["state"][]

export function toRpcDeferredTeamDelegationOperation(
  operation: DeferredTeamDelegationOperationRequest
): DeferredTeamDelegationOperationWire {
  return {
    kind: operation.kind,
    operation_id: operation.operationId,
    conversation_id: operation.conversationId,
    source_delivery_id: operation.sourceDeliveryId,
    lead_participant_id: operation.leadParticipantId,
    graph_id: operation.graphId,
    tasks: operation.tasks.map((task) => ({
      id: task.id,
      graph_node_id: task.graphNodeId,
      target_participant_id: task.targetParticipantId,
      target_session_id: task.targetSessionId,
      prompt: task.prompt,
      depends_on_task_ids: [...task.dependsOnTaskIds],
      child_input_id: task.childInputId,
      child_turn_id: task.childTurnId,
      child_job_id: task.childJobId,
      input_idempotency_key: task.inputIdempotencyKey,
      job_idempotency_key: task.jobIdempotencyKey,
      execution_binding: toRpcJsonValueFromUnknown(task.executionBinding),
      max_steps: task.maxSteps ?? null,
      priority: task.priority ?? null
    })) as DeferredTeamDelegationOperationWire["tasks"]
  }
}

export function fromRpcDeferredTeamDelegationOperationReceipt(
  value: Record<string, JsonValue>
): DeferredTeamDelegationOperationReceipt {
  const r = rpcRecord(value, "team delegation")
  return {
    kind: "team_delegation",
    record: r.field("record", fromRpcTeamDelegationOperationRecord, "team delegation operation record"),
    tasks: r.arr("tasks", fromRpcTeamDelegationTaskRecord),
    graph: r.field("graph", fromRpcDelegationGraphRecord, "team delegation graph"),
    nodes: r.arr("nodes", fromRpcDelegationGraphNodeRecord),
    dependencies: r.arr("dependencies", fromRpcDelegationGraphDependencyRecord),
    jobs: r.arr("jobs", fromRpcSchedulerJobRecord)
  }
}

export function fromRpcTeamDelegationOperationRecord(
  value: JsonValue
): TeamDelegationOperationRecord {
  const r = rpcRecord(value, "team_delegation_operation", "team delegation operation")
  return withOptionalFields(
    {
      id: r.str("id"),
      conversationId: r.str("conversation_id"),
      sourceDeliveryId: r.str("source_delivery_id"),
      sourceRoutingDecisionId: r.str("source_routing_decision_id"),
      sourceDiscussionRoundId: r.str("source_discussion_round_id"),
      leadParticipantId: r.str("lead_participant_id"),
      parentSessionId: r.str("parent_session_id"),
      parentInputId: r.str("parent_input_id"),
      parentTurnId: r.str("parent_turn_id"),
      parentSessionAttemptId: r.str("parent_session_attempt_id"),
      parentSessionJobId: r.str("parent_session_job_id"),
      parentToolExecutionId: r.str("parent_tool_execution_id"),
      parentToolInvocationAttemptId: r.str("parent_tool_invocation_attempt_id"),
      parentToolCallId: r.str("parent_tool_call_id"),
      delegationGraphId: r.str("delegation_graph_id"),
      state: r.oneOf("state", "team delegation operation state", TEAM_DELEGATION_STATES),
      idempotencyKey: r.str("idempotency_key"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    { finishedAt: r.optNum("finished_at") }
  )
}

export function fromRpcTeamDelegationTaskRecord(value: JsonValue): TeamDelegationTaskRecord {
  const r = rpcRecord(value, "team_delegation_task", "team delegation task")
  return withOptionalFields(
    {
      id: r.str("id"),
      operationId: r.str("operation_id"),
      graphNodeId: r.str("graph_node_id"),
      targetParticipantId: r.str("target_participant_id"),
      targetSessionId: r.str("target_session_id"),
      prompt: r.str("prompt"),
      childInputId: r.str("child_input_id"),
      childTurnId: r.str("child_turn_id"),
      childJobId: r.str("child_job_id"),
      inputIdempotencyKey: r.str("input_idempotency_key"),
      jobIdempotencyKey: r.str("job_idempotency_key"),
      executionBinding: readExecutionBinding(r.raw.execution_binding),
      executionBindingDigest: r.str("execution_binding_digest"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      maxSteps: r.optNum("max_steps"),
      priority: r.optNum("priority"),
      materializedAt: r.optNum("materialized_at")
    }
  )
}
