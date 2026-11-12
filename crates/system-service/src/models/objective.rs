use super::{
    budget::BudgetAmount,
    sessions::{RequestSessionTurnCancelReceipt, SubmitSessionTurn, SubmitSessionTurnReceipt},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveSuccessCriterion {
    pub id: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveVerificationRequirement {
    pub id: String,
    pub criterion_ids: Vec<String>,
    pub verifier_kind: String,
    pub verifier_ref: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveVerificationPolicy {
    pub requirements: Vec<ObjectiveVerificationRequirement>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveStopPolicy {
    pub max_attempts: i64,
    pub max_consecutive_blocked_attempts: i64,
    pub deadline_at: Option<i64>,
    #[serde(default, with = "objective_budget_limit_serde")]
    pub budget: Option<BudgetAmount>,
}

mod objective_budget_limit_serde {
    use super::BudgetAmount;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    #[derive(Serialize, Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct ObjectiveBudgetLimit {
        tokens: Option<i64>,
        cost_micros: Option<i64>,
        wall_time_ms: Option<i64>,
        tool_calls: Option<i64>,
    }

    pub fn serialize<S>(value: &Option<BudgetAmount>, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        value
            .as_ref()
            .map(|amount| ObjectiveBudgetLimit {
                tokens: amount.tokens,
                cost_micros: amount.cost_micros,
                wall_time_ms: amount.wall_time_ms,
                tool_calls: amount.tool_calls,
            })
            .serialize(serializer)
    }

    pub fn deserialize<'de, D>(deserializer: D) -> Result<Option<BudgetAmount>, D::Error>
    where
        D: Deserializer<'de>,
    {
        Ok(
            Option::<ObjectiveBudgetLimit>::deserialize(deserializer)?.map(|amount| BudgetAmount {
                tokens: amount.tokens,
                cost_micros: amount.cost_micros,
                wall_time_ms: amount.wall_time_ms,
                tool_calls: amount.tool_calls,
            }),
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveStateReason {
    pub code: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ObjectiveRecord {
    pub id: String,
    pub session_id: String,
    pub principal_id: String,
    pub objective: String,
    pub boundaries: Vec<String>,
    pub constraints: Vec<String>,
    pub success_criteria: Vec<ObjectiveSuccessCriterion>,
    pub verification_policy: ObjectiveVerificationPolicy,
    pub stop_policy: ObjectiveStopPolicy,
    pub revision: i64,
    pub state: String,
    pub reason: ObjectiveStateReason,
    pub active_attempt_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub closed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ObjectiveAttemptRecord {
    pub id: String,
    pub objective_id: String,
    pub attempt_number: i64,
    pub input_id: String,
    pub turn_id: String,
    pub job_id: String,
    pub execution_binding_digest: String,
    pub trigger: String,
    pub budget_grant_id: Option<String>,
    pub idempotency_key: String,
    pub bound_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveVerificationEvidence {
    pub kind: String,
    pub reference_id: String,
    pub digest: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ObjectiveVerificationRecord {
    pub id: String,
    pub objective_id: String,
    pub attempt_id: String,
    pub requirement_id: String,
    pub verifier_kind: String,
    pub verifier_ref: String,
    pub result: String,
    pub reason: Option<String>,
    pub evidence: Vec<ObjectiveVerificationEvidence>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ObjectiveAttemptReviewRecord {
    pub id: String,
    pub objective_id: String,
    pub attempt_id: String,
    pub disposition: String,
    pub reason: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CreateObjective {
    pub id: Option<String>,
    pub session_id: String,
    pub principal_id: String,
    pub objective: String,
    pub boundaries: Value,
    pub constraints: Value,
    pub success_criteria: Value,
    pub verification_policy: Value,
    pub stop_policy: Value,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListObjectives {
    pub session_id: Option<String>,
    pub principal_id: Option<String>,
    pub states: Option<Vec<String>>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChangeObjectiveState {
    pub reason_code: Option<String>,
    pub objective_id: String,
    pub expected_revision: i64,
    pub reason: Option<String>,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AdmitObjectiveAttempt {
    pub objective_id: String,
    pub expected_revision: i64,
    pub trigger: String,
    pub idempotency_key: String,
    pub turn: SubmitSessionTurn,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum AdmitObjectiveAttemptReceipt {
    Admitted {
        objective: Box<ObjectiveRecord>,
        attempt: ObjectiveAttemptRecord,
        submission: Box<SubmitSessionTurnReceipt>,
    },
    LimitReached {
        objective: ObjectiveRecord,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveVerificationSubmission {
    pub requirement_id: String,
    pub verifier_kind: String,
    pub verifier_ref: String,
    pub result: String,
    pub reason: Option<String>,
    pub evidence: Vec<ObjectiveVerificationEvidence>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReviewObjectiveAttempt {
    pub id: Option<String>,
    pub objective_id: String,
    pub attempt_id: String,
    pub expected_revision: i64,
    pub disposition: String,
    pub reason: Option<String>,
    pub verifications: Value,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReviewObjectiveAttemptReceipt {
    pub objective: ObjectiveRecord,
    pub attempt: ObjectiveAttemptRecord,
    pub review: ObjectiveAttemptReviewRecord,
    pub verifications: Vec<ObjectiveVerificationRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RequestObjectiveCancel {
    pub objective_id: String,
    pub expected_revision: i64,
    pub reason: String,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RequestObjectiveCancelReceipt {
    pub objective: ObjectiveRecord,
    pub turn_cancellation: Option<RequestSessionTurnCancelReceipt>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReconcileObjectiveCancellation {
    pub objective_id: String,
    pub attempt_id: String,
    pub expected_revision: i64,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListObjectiveAttempts {
    pub objective_id: String,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListObjectiveAttemptReviews {
    pub objective_id: String,
    pub attempt_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListObjectiveVerifications {
    pub objective_id: String,
    pub attempt_id: Option<String>,
    pub requirement_id: Option<String>,
    pub result: Option<String>,
    pub limit: Option<i64>,
}
