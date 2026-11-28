import type {
  JsonValue,
  PlanProposalContent,
  PlanProposalExecutionBinding,
  PlanProposalGenerationBinding,
  PlanProposalOperationRecord,
  PlanProposalRecord,
  PlanProposalReference,
  PlanProposalSourceBinding,
  PlanProposalStep
} from "@wanex/protocol"

import { expectOneOf, rpcRecord, toRpcJsonValue, withOptionalFields } from "./codec-helpers.js"
import { messagePartsFromJson, messagePartsToJson } from "./codec-message.js"
import type {
  PlanProposalContentWire,
  PlanProposalGenerationWire,
  PlanProposalReferenceWire,
  PlanProposalSourceWire,
  PlanProposalStepWire
} from "./generated/storage-rpc.js"

const PLAN_PROPOSAL_STATES = [
  "open",
  "approved",
  "rejected",
  "withdrawn"
] as const satisfies readonly PlanProposalRecord["state"][]
const PLAN_PROPOSAL_OPERATIONS = [
  "revise",
  "approve",
  "reject",
  "withdraw"
] as const satisfies readonly PlanProposalOperationRecord["operation"][]
const PLAN_REFERENCE_KINDS = [
  "workspace_change_proposal",
  "delegation_graph",
  "delegation_graph_node",
  "team_conversation",
  "resource",
  "context_epoch"
] as const satisfies readonly PlanProposalReference["kind"][]

export function planStepToWire(step: PlanProposalStep): PlanProposalStepWire {
  return {
    id: step.id,
    title: step.title,
    detail: step.detail ?? null,
    metadata: toRpcJsonValue(step.metadata ?? null)
  }
}

export function planReferenceToWire(reference: PlanProposalReference): PlanProposalReferenceWire {
  return {
    kind: reference.kind,
    reference_id: reference.id,
    role: reference.role ?? null,
    metadata: toRpcJsonValue(reference.metadata ?? null)
  }
}

export function planContentToWire(content: PlanProposalContent): PlanProposalContentWire {
  const [first, ...rest] = content.steps.map(planStepToWire)
  if (first === undefined) {
    throw new Error("plan proposal content requires at least one step")
  }
  return {
    title: content.title,
    summary: content.summary,
    steps: [first, ...rest],
    references: content.references.map(planReferenceToWire)
  }
}

export function planSourceToWire(source: PlanProposalSourceBinding): PlanProposalSourceWire {
  return {
    session_id: source.sessionId,
    head_sequence: source.headSequence,
    head_message_id: source.headMessageId ?? null,
    head_turn_id: source.headTurnId ?? null,
    analysis_input_digest: source.analysisInputDigest,
    planning_request: messagePartsToJson(source.planningRequest)
  }
}

export function planGenerationToWire(
  generation: PlanProposalGenerationBinding
): PlanProposalGenerationWire {
  return {
    endpoint_id: generation.endpointId,
    endpoint_digest: generation.endpointDigest,
    protocol_id: generation.protocolId,
    provider_id: generation.providerId,
    model_id: generation.modelId,
    generated_at: generation.generatedAt,
    output_digest: generation.outputDigest,
    output: messagePartsToJson(generation.output)
  }
}

export function planContentFromJson(value: JsonValue): PlanProposalContent {
  const r = rpcRecord(value, "plan_proposal_content", "plan proposal content")
  return {
    title: r.str("title"),
    summary: r.str("summary"),
    steps: r.arr("steps", planStepFromJson),
    references: r.arr("references", planReferenceFromJson)
  }
}

export function planStepFromJson(value: JsonValue): PlanProposalStep {
  const r = rpcRecord(value, "plan_proposal_step", "plan proposal step")
  return withOptionalFields(
    { id: r.str("id"), title: r.str("title") },
    { detail: r.optStr("detail"), metadata: r.optJson("metadata") }
  )
}

export function planReferenceFromJson(value: JsonValue): PlanProposalReference {
  const r = rpcRecord(value, "plan_proposal_reference", "plan proposal reference")
  return withOptionalFields(
    {
      kind: r.oneOf("kind", "plan proposal reference kind", PLAN_REFERENCE_KINDS),
      id: r.str("reference_id")
    },
    { role: r.optStr("role"), metadata: r.optJson("metadata") }
  )
}

export function planSourceFromJson(value: JsonValue): PlanProposalSourceBinding {
  const r = rpcRecord(value, "plan_proposal_source", "plan proposal source")
  return withOptionalFields(
    {
      sessionId: r.str("session_id"),
      headSequence: r.num("head_sequence"),
      analysisInputDigest: r.str("analysis_input_digest"),
      planningRequest: messagePartsFromJson(r.raw.planning_request)
    },
    { headMessageId: r.optStr("head_message_id"), headTurnId: r.optStr("head_turn_id") }
  )
}

export function planGenerationFromJson(value: JsonValue): PlanProposalGenerationBinding {
  const r = rpcRecord(value, "plan_proposal_generation", "plan proposal generation")
  return {
    endpointId: r.str("endpoint_id"),
    endpointDigest: r.str("endpoint_digest"),
    protocolId: r.str("protocol_id"),
    providerId: r.str("provider_id"),
    modelId: r.str("model_id"),
    generatedAt: r.num("generated_at"),
    outputDigest: r.str("output_digest"),
    output: messagePartsFromJson(r.raw.output)
  }
}

export function planExecutionFromJson(value: JsonValue): PlanProposalExecutionBinding {
  const r = rpcRecord(value, "plan_proposal_execution", "plan proposal execution binding")
  return {
    inputId: r.str("input_id"),
    turnId: r.str("turn_id"),
    jobId: r.str("job_id"),
    executionBindingDigest: r.str("execution_binding_digest"),
    digest: r.str("digest"),
    boundAt: r.num("bound_at")
  }
}

export function expectPlanProposalState(
  value: unknown,
  name: string
): PlanProposalRecord["state"] {
  return expectOneOf(value, name, "plan proposal state", PLAN_PROPOSAL_STATES)
}

export function expectPlanProposalOperationKind(
  value: unknown,
  name: string
): PlanProposalOperationRecord["operation"] {
  return expectOneOf(value, name, "plan proposal operation", PLAN_PROPOSAL_OPERATIONS)
}

export function optionalPlanContent(
  value: JsonValue | undefined,
  name: string
): PlanProposalContent | undefined {
  if (value === null || value === undefined) return undefined
  try {
    return planContentFromJson(value)
  } catch (error) {
    throw new Error(`${name}: ${(error as Error).message}`)
  }
}

export function optionalPlanExecution(
  value: JsonValue | undefined,
  name: string
): PlanProposalExecutionBinding | undefined {
  if (value === null || value === undefined) return undefined
  try {
    return planExecutionFromJson(value)
  } catch (error) {
    throw new Error(`${name}: ${(error as Error).message}`)
  }
}
