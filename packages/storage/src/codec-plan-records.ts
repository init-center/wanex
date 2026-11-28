import type {
  ExecuteApprovedPlanReceipt,
  JsonValue,
  PlanProposalOperationRecord,
  PlanProposalRecord
} from "@wanex/protocol"

import { rpcRecord, withOptionalFields } from "./codec-helpers.js"
import { fromRpcSubmitSessionTurnReceipt } from "./codec-session-input-records.js"
import {
  expectPlanProposalOperationKind,
  expectPlanProposalState,
  optionalPlanContent,
  optionalPlanExecution,
  planGenerationFromJson,
  planReferenceFromJson,
  planSourceFromJson,
  planStepFromJson
} from "./codec-plan-values.js"

const PLAN_ACTOR_KINDS = ["human"] as const

export function fromRpcPlanProposalRecord(value: JsonValue): PlanProposalRecord {
  const r = rpcRecord(value, "plan_proposal", "plan proposal")
  return withOptionalFields(
    {
      id: r.str("id"),
      principalId: r.str("principal_id"),
      revision: r.num("revision"),
      source: r.field("source", planSourceFromJson),
      generation: r.field("generation", planGenerationFromJson),
      title: r.str("title"),
      summary: r.str("summary"),
      steps: r.arr("steps", planStepFromJson),
      references: r.arr("references", planReferenceFromJson),
      state: expectPlanProposalState(r.raw.state, "plan_proposal.state"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      execution: optionalPlanExecution(r.raw.execution, "plan_proposal.execution"),
      decidedAt: r.optNum("decided_at")
    }
  )
}

export function fromRpcPlanProposalOperationRecord(
  value: JsonValue
): PlanProposalOperationRecord {
  const r = rpcRecord(value, "plan_proposal_operation", "plan proposal operation")
  return withOptionalFields(
    {
      id: r.str("id"),
      proposalId: r.str("proposal_id"),
      operation: expectPlanProposalOperationKind(
        r.raw.operation,
        "plan_proposal_operation.operation"
      ),
      actor: {
        kind: r.oneOf("actor_kind", "plan proposal actor kind", PLAN_ACTOR_KINDS),
        id: r.str("actor_id")
      },
      fromState: expectPlanProposalState(r.raw.from_state, "plan_proposal_operation.from_state"),
      toState: expectPlanProposalState(r.raw.to_state, "plan_proposal_operation.to_state"),
      fromRevision: r.num("from_revision"),
      toRevision: r.num("to_revision"),
      createdAt: r.num("created_at")
    },
    {
      content: optionalPlanContent(r.raw.content, "plan_proposal_operation.content"),
      reason: r.optStr("reason")
    }
  )
}

export function fromRpcExecuteApprovedPlanReceipt(value: JsonValue): ExecuteApprovedPlanReceipt {
  const r = rpcRecord(value, "execute approved plan", "execute approved plan receipt")
  return {
    proposal: r.field("proposal", fromRpcPlanProposalRecord, "execute approved plan proposal"),
    submission: r.field(
      "submission",
      fromRpcSubmitSessionTurnReceipt,
      "execute approved plan submission"
    )
  }
}
