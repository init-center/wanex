import type {
  DeferredToolOperationRequest,
  DeferToolExecutionReceipt,
  DeferToolExecutionRequest,
  JsonValue
} from "@wanex/protocol"
import type {
  DeferToolExecutionWire,
  DeferredToolOperationWire
} from "./generated/storage-rpc.js"
import { expectString, isRecord, rpcRecord, toRpcJsonValue } from "./codec-helpers.js"
import { fromRpcMediaGenerationOperation } from "./codec-media-generation.js"
import {
  fromRpcDelegationGraphRecord,
  fromRpcDelegationGraphNodeRecord
} from "./codec-graph-records.js"
import {
  fromRpcDeferredTeamDelegationOperationReceipt,
  toRpcDeferredTeamDelegationOperation
} from "./codec-deferred-team.js"
import { fromRpcSchedulerJobRecord } from "./codec-scheduler.js"
import {
  fromRpcSessionAttemptRecord,
  fromRpcSessionTurnRecord
} from "./codec-session-turn-records.js"
import {
  fromRpcToolExecutionAttemptRecord,
  fromRpcToolExecutionRecord
} from "./codec-tools.js"

export function toRpcDeferToolExecutionRequest(
  request: DeferToolExecutionRequest
): DeferToolExecutionWire {
  return {
    session_id: request.sessionId,
    turn_id: request.turnId,
    session_attempt_id: request.sessionAttemptId,
    input_id: request.inputId,
    source_message_id: request.sourceMessageId,
    session_job_id: request.sessionJobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    tool_execution_id: request.toolExecutionId,
    tool_invocation_attempt_id: request.toolInvocationAttemptId,
    tool_call_id: request.toolCallId,
    operation: toRpcDeferredToolOperation(request.operation)
  }
}

function toRpcDeferredToolOperation(
  operation: DeferredToolOperationRequest
): DeferredToolOperationWire {
  switch (operation.kind) {
    case "user_input":
      return { kind: "user_input" }
    case "media_generation":
      return {
        kind: operation.kind,
        binding: toRpcJsonValue(operation.binding as unknown as JsonValue),
        priority: operation.priority ?? null
      }
    case "team_delegation":
      return toRpcDeferredTeamDelegationOperation(operation)
    case "agent_tasks":
      return {
        kind: operation.kind,
        graph_id: operation.graphId,
        tasks: operation.tasks.map((task) => ({
          id: task.id,
          access: task.access,
          name: task.name,
          prompt: task.prompt,
          ...(task.workspace === undefined
            ? {}
            : {
                workspace: {
                  task_id: task.workspace.taskId,
                  workspace_id: task.workspace.workspaceId,
                  root_identity: {
                    host_id: task.workspace.rootIdentity.hostId,
                    generation_key: task.workspace.rootIdentity.generationKey,
                    root_id: task.workspace.rootIdentity.rootId,
                    device: task.workspace.rootIdentity.device,
                    inode: task.workspace.rootIdentity.inode
                  }
                }
              }),
          session_id: task.sessionId,
          input_id: task.inputId,
          turn_id: task.turnId,
          job_id: task.jobId,
          execution_binding: toRpcJsonValue(task.executionBinding as unknown as JsonValue)
        })) as Extract<DeferredToolOperationWire, { kind: "agent_tasks" }>["tasks"]
      }
  }
}

export function fromRpcDeferToolExecutionReceipt(value: JsonValue): DeferToolExecutionReceipt {
  const r = rpcRecord(value, "deferred Tool handoff receipt")
  if (!isRecord(r.raw.operation)) {
    throw new Error("deferred Tool operation receipt must be an object")
  }
  const operation = r.raw.operation
  const kind = expectString(operation.kind, "deferred Tool operation kind")
  const base = {
    turn: fromRpcSessionTurnRecord(r.raw.turn ?? null),
    sessionAttempt: fromRpcSessionAttemptRecord(r.raw.session_attempt ?? null),
    sessionJob: fromRpcSchedulerJobRecord(r.raw.session_job ?? null),
    toolExecution: fromRpcToolExecutionRecord(r.raw.tool_execution ?? null),
    toolInvocationAttempt: fromRpcToolExecutionAttemptRecord(r.raw.tool_invocation_attempt ?? null)
  }
  if (kind === "user_input") return { ...base, operation: { kind } }
  if (kind === "agent_tasks") {
    if (!Array.isArray(operation.nodes) || !Array.isArray(operation.jobs)) {
      throw new Error("Invalid agent task receipt")
    }
    return {
      ...base,
      operation: {
        kind,
        graph: fromRpcDelegationGraphRecord(operation.graph ?? null),
        nodes: operation.nodes.map(fromRpcDelegationGraphNodeRecord),
        jobs: operation.jobs.map(fromRpcSchedulerJobRecord)
      }
    }
  }
  if (kind === "team_delegation") {
    return { ...base, operation: fromRpcDeferredTeamDelegationOperationReceipt(operation) }
  }
  if (kind !== "media_generation") {
    throw new Error(`unsupported deferred Tool operation kind: ${kind}`)
  }
  return {
    ...base,
    operation: {
      kind,
      record: fromRpcMediaGenerationOperation(operation.record ?? null),
      job: fromRpcSchedulerJobRecord(operation.job ?? null)
    }
  }
}
