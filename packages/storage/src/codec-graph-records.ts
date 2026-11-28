import type {
  DelegationGraphDependencyRecord,
  DelegationGraphNodeRecord,
  DelegationGraphRecord,
  JsonValue,
  MaterializedDelegationGraphNode
} from "@wanex/protocol"

import { rpcRecord, withOptionalFields } from "./codec-helpers.js"
import {
  expectDelegationDependencyKind,
  expectDelegationGraphState,
  expectDelegationNodeKind,
  expectDelegationNodeState
} from "./codec-graph-enums.js"
import { fromRpcSchedulerJobRecord } from "./codec-scheduler.js"

export function fromRpcMaterializedDelegationGraphNode(
  value: JsonValue
): MaterializedDelegationGraphNode {
  const r = rpcRecord(value, "materialized_delegation_node", "materialized delegation graph node")
  return {
    node: r.field("node", fromRpcDelegationGraphNodeRecord),
    job: r.field("job", fromRpcSchedulerJobRecord)
  }
}

export function fromRpcDelegationGraphRecord(value: JsonValue): DelegationGraphRecord {
  const r = rpcRecord(value, "delegation_graph", "delegation graph")
  return withOptionalFields(
    {
      id: r.str("id"),
      principalId: r.str("principal_id"),
      state: expectDelegationGraphState(r.raw.state),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      title: r.optStr("title"),
      metadata: r.optJson("metadata"),
      closedAt: r.optNum("closed_at")
    }
  )
}

export function fromRpcDelegationGraphNodeRecord(value: JsonValue): DelegationGraphNodeRecord {
  const r = rpcRecord(value, "delegation_graph_node", "delegation graph node")
  return withOptionalFields(
    {
      id: r.str("id"),
      graphId: r.str("graph_id"),
      kind: expectDelegationNodeKind(r.raw.kind),
      principalId: r.str("principal_id"),
      state: expectDelegationNodeState(r.raw.state),
      payload: r.json("payload"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      schedulerJobId: r.optStr("scheduler_job_id"),
      metadata: r.optJson("metadata"),
      startedAt: r.optNum("started_at"),
      finishedAt: r.optNum("finished_at")
    }
  )
}

export function fromRpcDelegationGraphDependencyRecord(
  value: JsonValue
): DelegationGraphDependencyRecord {
  const r = rpcRecord(value, "delegation_graph_dependency", "delegation graph dependency")
  return {
    id: r.str("id"),
    graphId: r.str("graph_id"),
    fromNodeId: r.str("from_node_id"),
    toNodeId: r.str("to_node_id"),
    kind: expectDelegationDependencyKind(r.raw.kind),
    createdAt: r.num("created_at")
  }
}
