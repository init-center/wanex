import type {
  AdmitObjectiveAttemptReceipt,
  BudgetLimit,
  JsonValue,
  ObjectiveAttemptDisposition,
  ObjectiveAttemptRecord,
  ObjectiveAttemptReviewRecord,
  ObjectiveAttemptTrigger,
  ObjectiveRecord,
  ObjectiveState,
  ObjectiveStateReason,
  ObjectiveStateReasonCode,
  ObjectiveStopPolicy,
  ObjectiveSuccessCriterion,
  ObjectiveVerificationEvidence,
  ObjectiveVerificationEvidenceKind,
  ObjectiveVerificationPolicy,
  ObjectiveVerificationRecord,
  ObjectiveVerificationRequirement,
  ObjectiveVerificationResult,
  ObjectiveVerifierKind,
  RequestObjectiveCancelReceipt,
  ReviewObjectiveAttemptReceipt
} from "@wanex/protocol"

import { rpcRecord, withOptionalFields } from "./codec-helpers.js"
import { fromRpcSubmitSessionTurnReceipt } from "./codec-session-input-records.js"
import { fromRpcRequestSessionTurnCancelReceipt } from "./codec-session-turn-records.js"

const OBJECTIVE_STATES = [
  "active",
  "paused",
  "blocked",
  "limit_reached",
  "succeeded",
  "failed",
  "cancel_requested",
  "cancelled"
] as const satisfies readonly ObjectiveState[]

const OBJECTIVE_REASON_CODES = [
  "created",
  "user_paused",
  "user_resumed",
  "verification_inconclusive",
  "execution_recovery_required",
  "verification_succeeded",
  "verification_blocked",
  "max_attempts",
  "deadline",
  "budget",
  "verification_failed",
  "cancel_requested",
  "cancelled",
  "unrecoverable_failure"
] as const satisfies readonly ObjectiveStateReasonCode[]

const ATTEMPT_TRIGGERS = [
  "initial",
  "automatic_continuation",
  "user_resume"
] as const satisfies readonly ObjectiveAttemptTrigger[]

const ATTEMPT_DISPOSITIONS = [
  "continue",
  "blocked",
  "succeeded",
  "failed"
] as const satisfies readonly ObjectiveAttemptDisposition[]

const VERIFIER_KINDS = [
  "model",
  "script",
  "human",
  "runtime"
] as const satisfies readonly ObjectiveVerifierKind[]

const VERIFICATION_RESULTS = [
  "passed",
  "failed",
  "inconclusive",
  "blocked"
] as const satisfies readonly ObjectiveVerificationResult[]

const EVIDENCE_KINDS = [
  "provider_output",
  "resource",
  "tool_execution",
  "runtime_projection",
  "human_attestation"
] as const satisfies readonly ObjectiveVerificationEvidenceKind[]

export function fromRpcObjectiveRecord(value: JsonValue): ObjectiveRecord {
  const r = rpcRecord(value, "objective")
  return withOptionalFields(
    {
      id: r.str("id"),
      sessionId: r.str("session_id"),
      principalId: r.str("principal_id"),
      objective: r.str("objective"),
      boundaries: r.strs("boundaries"),
      constraints: r.strs("constraints"),
      successCriteria: r.arr("success_criteria", fromRpcSuccessCriterion),
      verificationPolicy: r.field("verification_policy", fromRpcVerificationPolicy),
      stopPolicy: r.field("stop_policy", fromRpcStopPolicy),
      revision: r.num("revision"),
      state: r.oneOf("state", "objective.state", OBJECTIVE_STATES),
      reason: r.field("reason", fromRpcObjectiveReason),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    { activeAttemptId: r.optStr("active_attempt_id"), closedAt: r.optNum("closed_at") }
  )
}

export function fromRpcObjectiveAttemptRecord(value: JsonValue): ObjectiveAttemptRecord {
  const r = rpcRecord(value, "objective_attempt", "objective attempt")
  return withOptionalFields(
    {
      id: r.str("id"),
      objectiveId: r.str("objective_id"),
      attemptNumber: r.num("attempt_number"),
      inputId: r.str("input_id"),
      turnId: r.str("turn_id"),
      jobId: r.str("job_id"),
      executionBindingDigest: r.str("execution_binding_digest"),
      trigger: r.oneOf("trigger", "objective_attempt.trigger", ATTEMPT_TRIGGERS),
      idempotencyKey: r.str("idempotency_key"),
      boundAt: r.num("bound_at")
    },
    { budgetGrantId: r.optStr("budget_grant_id") }
  )
}

export function fromRpcObjectiveAttemptReviewRecord(
  value: JsonValue
): ObjectiveAttemptReviewRecord {
  const r = rpcRecord(value, "objective_review", "objective attempt review")
  return withOptionalFields(
    {
      id: r.str("id"),
      objectiveId: r.str("objective_id"),
      attemptId: r.str("attempt_id"),
      disposition: r.oneOf("disposition", "objective_review.disposition", ATTEMPT_DISPOSITIONS),
      createdAt: r.num("created_at")
    },
    { reason: r.optStr("reason") }
  )
}

export function fromRpcObjectiveVerificationRecord(
  value: JsonValue
): ObjectiveVerificationRecord {
  const r = rpcRecord(value, "objective_verification", "objective verification")
  return withOptionalFields(
    {
      id: r.str("id"),
      objectiveId: r.str("objective_id"),
      attemptId: r.str("attempt_id"),
      requirementId: r.str("requirement_id"),
      verifierKind: r.oneOf("verifier_kind", "objective_verification.verifier_kind", VERIFIER_KINDS),
      verifierRef: r.str("verifier_ref"),
      result: r.oneOf("result", "objective_verification.result", VERIFICATION_RESULTS),
      evidence: r.arr("evidence", fromRpcVerificationEvidence),
      createdAt: r.num("created_at")
    },
    { reason: r.optStr("reason") }
  )
}

export function fromRpcAdmitObjectiveAttemptReceipt(
  value: JsonValue
): AdmitObjectiveAttemptReceipt {
  const r = rpcRecord(value, "objective admission", "objective attempt admission receipt")
  const status = r.oneOf("status", "objective admission status", ["limit_reached", "admitted"] as const)
  const objective = r.field("objective", fromRpcObjectiveRecord, "objective admission objective")
  if (status === "limit_reached") {
    return { status, objective }
  }
  return {
    status,
    objective,
    attempt: r.field("attempt", fromRpcObjectiveAttemptRecord, "objective admission attempt"),
    submission: r.field("submission", fromRpcSubmitSessionTurnReceipt, "objective admission submission")
  }
}

export function fromRpcReviewObjectiveAttemptReceipt(
  value: JsonValue
): ReviewObjectiveAttemptReceipt {
  const r = rpcRecord(value, "objective review", "objective review receipt")
  return {
    objective: r.field("objective", fromRpcObjectiveRecord, "objective review objective"),
    attempt: r.field("attempt", fromRpcObjectiveAttemptRecord, "objective review attempt"),
    review: r.field("review", fromRpcObjectiveAttemptReviewRecord, "objective review"),
    verifications: r.arr("verifications", fromRpcObjectiveVerificationRecord)
  }
}

export function fromRpcRequestObjectiveCancelReceipt(
  value: JsonValue
): RequestObjectiveCancelReceipt {
  const r = rpcRecord(value, "objective cancel", "objective cancel receipt")
  return withOptionalFields(
    { objective: r.field("objective", fromRpcObjectiveRecord, "objective cancel objective") },
    { turnCancellation: r.optField("turn_cancellation", fromRpcRequestSessionTurnCancelReceipt) }
  )
}

function fromRpcSuccessCriterion(value: JsonValue): ObjectiveSuccessCriterion {
  const r = rpcRecord(value, "objective criterion", "objective success criterion")
  return { id: r.str("id"), description: r.str("description") }
}

function fromRpcVerificationPolicy(value: JsonValue): ObjectiveVerificationPolicy {
  const r = rpcRecord(value, "objective verification", "objective verification policy")
  return { requirements: r.arr("requirements", fromRpcVerificationRequirement) }
}

function fromRpcVerificationRequirement(value: JsonValue): ObjectiveVerificationRequirement {
  const r = rpcRecord(value, "objective requirement", "objective verification requirement")
  return {
    id: r.str("id"),
    criterionIds: r.strs("criterionIds"),
    verifierKind: r.oneOf("verifierKind", "objective requirement.verifierKind", VERIFIER_KINDS),
    verifierRef: r.str("verifierRef")
  }
}

function fromRpcStopPolicy(value: JsonValue): ObjectiveStopPolicy {
  const r = rpcRecord(value, "objective stop", "objective stop policy")
  return withOptionalFields(
    {
      maxAttempts: r.num("maxAttempts"),
      maxConsecutiveBlockedAttempts: r.num("maxConsecutiveBlockedAttempts")
    },
    { deadlineAt: r.optNum("deadlineAt"), budget: r.optField("budget", fromRpcObjectiveBudget) }
  )
}

function fromRpcObjectiveBudget(value: JsonValue): BudgetLimit {
  const r = rpcRecord(value, "objective budget")
  return withOptionalFields(
    {},
    {
      tokens: r.optNum("tokens"),
      costMicros: r.optNum("costMicros"),
      wallTimeMs: r.optNum("wallTimeMs"),
      toolCalls: r.optNum("toolCalls")
    }
  )
}

function fromRpcObjectiveReason(value: JsonValue): ObjectiveStateReason {
  const r = rpcRecord(value, "objective reason")
  return withOptionalFields(
    { code: r.oneOf("code", "objective reason.code", OBJECTIVE_REASON_CODES) },
    { detail: r.optStr("detail") }
  )
}

function fromRpcVerificationEvidence(value: JsonValue): ObjectiveVerificationEvidence {
  const r = rpcRecord(value, "objective verification evidence")
  return {
    kind: r.oneOf("kind", "objective verification evidence.kind", EVIDENCE_KINDS),
    referenceId: r.str("referenceId"),
    digest: r.str("digest")
  }
}
